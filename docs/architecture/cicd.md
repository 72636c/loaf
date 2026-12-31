# CI/CD

## Integration

The [CI workflow](../../.github/workflows/ci.yml) contains an unprivileged job that runs the same `install`, `check`, and `test` tasks as [local development](../../CONTRIBUTING.md#development). This alignment allows for rapid local iteration and reduces the likelihood of drift in CI.

Deterministic verification is cheap to run. The full suite is currently executed on each run to avoid complexity around calculating change deltas and inferring applicable checks.

On every trigger, the CI job has read-only access to repository contents and no access to deployment secrets, environments, or OIDC permissions. The workflow uses `pull_request` for pull request verification and calls [CD](#deployment) directly rather than relying on `pull_request_target` or `workflow_run` triggers, which can expose the base repository's privileges to untrusted code.

### Concurrency

Only the latest revision of a pull request needs to pass CI before merging. Runs for the same pull request therefore share a concurrency group and cancel superseded runs.

By default, [GitHub replaces a pending run](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) when another run joins the same group, even with `cancel-in-progress` disabled. Each push to `main` and each manual `workflow_dispatch` has its own concurrency group to allow verification to run to completion.

Each CI job checks out the commit that triggered it on a fresh runner and reports its result against that commit. Runs can finish in any order without affecting one another's results.

[CD](#deployment) modifies shared environments and carries separate concurrency requirements.

## Deployment

After successful verification of a push to `main`, the CI workflow calls the [CD workflow](../../.github/workflows/cd.yml) on a fresh runner.

Only one deployment should modify an environment at a time. Deployment jobs share environment-wide concurrency groups and are not configured to cancel if a newer job lands partway through. With `queue: max`, [up to 100 jobs can wait](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) without a late CI result displacing a pending deployment for a newer commit.

Serialising deployments does not guarantee commit order. If a newer commit passes CI and is deployed before an older commit finishes verification, deploying the older commit would roll back the newer change. Once a deployment job acquires its concurrency group, and immediately before applying changes, it [lists the branches pointing to the verified commit](https://docs.github.com/en/rest/commits/commits#list-branches-for-head-commit). If `main` is in the list, the job deploys that exact commit, else the job skips it.

Deployment jobs build artifacts from the verified commit without reusing caches or artifacts from an originating pull request.

### Infrastructure

Infrastructure is organised into three layers under `infra/`:

1. [`infra/state`](../../infra/state) is a manual bootstrap layer that creates each environment's R2 state bucket and access token during [one-off environment setup](../runbooks/environments.md#one-off-setup), since IaC cannot create its own state backend and Cloudflare displays token secrets only once.
2. [`infra/zone`](../../infra/zone) manages the Cloudflare zone, zone-wide settings, and DNSSEC. This layer rarely changes but has high impact when it does, so it is split out from routine `infra/app` changes, and zone credentials are only provided to [zone jobs](#job-layout).
3. `infra/app` manages the remaining infrastructure that services depend on, such as [edge rules](./edge-protection.md#ruleset-management) and shared account resources.

`infra/zone` and `infra/app` state is separated by layer and environment in R2. Workers configure their own custom domains and bindings with the `cf` CLI rather than in `infra/`.

### Job layout

Deployments apply [`infra/zone` and `infra/app`](#infrastructure) in separate jobs, promoting changes through [test](./releases.md#test-environment) before prod. Each job depends on the previous one and references the GitHub environment of the same name:

| #   | Job/environment | Concurrency group | Steps                                                                                                                                                                                                                             |
| --- | --------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `test-zone`     | `test`            | <ol><li>Apply <code>infra/zone</code></li></ol>                                                                                                                                                                                   |
| 2   | `test`          | `test`            | <ol><li>Apply <code>infra/app</code></li><li>Deploy services at 0% traffic</li><li>Run <a href="./releases.md#end-to-end-tests">end-to-end tests</a> against the new versions</li><li>Route traffic to the new versions</li></ol> |
| 3   | `prod-zone`     | `prod`            | <ol><li>Apply <code>infra/zone</code></li></ol>                                                                                                                                                                                   |
| 4   | `prod`          | `prod`            | <ol><li>Apply <code>infra/app</code></li><li>Deploy services at 0% traffic</li><li>Run <a href="./releases.md#end-to-end-tests">end-to-end tests</a> against the new versions</li><li>Route traffic to the new versions</li></ol> |

The Cloudflare zone API token is only held by the `test-zone` and `prod-zone` GitHub environments, so a compromised service toolchain cannot directly alter DNS records, TLS settings, or DNSSEC. However, `infra/zone` and `infra/app` share one R2 state bucket, and R2 tokens cannot be scoped to key prefixes, so an application job still has write access to the `infra/zone` state file. This means the job could delete the state file, corrupt it, or craft a misleading diff on the next run, but not modify the Cloudflare zone itself.

Each job repeats the freshness check on acquisition. A failure or newer commit between the two jobs can leave one layer ahead of the other, so changes spanning layers should be backward compatible, as with [changes across workers](./origins.md#workers).

### Secrets

Each environment has its own Cloudflare account and 1Password vault (e.g. `Loaf Prod`). 1Password holds the source copies of the following secrets:

- Cloudflare R2 API token: reads and writes Pulumi infrastructure state in the R2 state bucket.
- Cloudflare zone API token: applies DNS, TLS, and zone-wide settings in `infra/zone`.
- State encryption passphrase: encrypts secrets stored in [Pulumi infrastructure state](https://www.pulumi.com/docs/iac/concepts/secrets/).

[fnox](../../fnox.toml) maintains a 1Password vault-based (profile) mapping of secrets, obviating the need to copy or export by hand. `fnox exec` injects secrets for local runs while `fnox push` syncs the same set into the matching GitHub environment.

Deployment jobs on `main` obtain secrets from their GitHub environment.

Workers and `infra/app` use their own Cloudflare API tokens.

## Caching

CI caches mise's [content-addressed downloads](https://mise.jdx.dev/continuous-integration.html#cache-downloads-not-installs) rather than installed tools. During installation, mise verifies the downloads against [mise.lock](../../mise.lock), so tampered entries fail verification before they have a chance to execute.

Both pnpm caches and `mise-action`'s built-in cache are currently disabled because their contents are not verified in the same way; they may allow a cache written by an untrusted pull request run to be restored into a future privileged job.

## Tool pinning

[arbitre](../../.github/arbitre.yaml) (GitHub Actions), [mise](../../mise.toml), and [pnpm](../../pnpm-workspace.yaml) enforce a minimum release age of 3 days.

The `check` task runs [arbitre](https://arbitre.jdx.dev/) with explicit `--ruff` and `--shellcheck` options to fail fast if either tool is missing. CI enables online checks against GitHub and respects the [actions.lock](../../.github/workflows/actions.lock) generated by `gh actions-lock`.

Pulumi downloads resource provider plugins on demand, outside both `mise.lock` and `pnpm-lock.yaml`, and its Node.js SDK packages do not supply a checksum for integrity verification. [pulumi/pulumi#12394](https://github.com/pulumi/pulumi/issues/12394) may address this in future via a plugin lockfile.

## Runner hardening

GitHub-hosted runners do not provide a per-workflow egress allowlist, so [Bullfrog](https://github.com/bullfrogsec/bullfrog) runs as the first step to block unapproved network and DNS traffic and disable `sudo`. The CI job allows the hosts needed to install its tools and packages and to run online checks, while the CD job only allows the GitHub API at this time. Connection summaries are published to the GitHub job summary.

The allowlist provides defence in depth. Approved hosts and shared IPs can still be abused, a pull request can modify the workflow definition itself, and Bullfrog installs OS packages and its agent before the firewall becomes active.

A dependency on a new external host requires a change to the allowlist in the workflow, which keeps it visible in review alongside changes to Bullfrog itself.

## Repository controls

The following controls are configured in GitHub outside the workflow:

- A ruleset on `main` requires the CI check and signed commits, enforces linear history, and blocks deletion and force pushes. Repository administrators can bypass it.
- The default `GITHUB_TOKEN` is read-only and cannot create or approve pull requests, so a job receives write access only where its workflow grants it.
- Workflow runs from forks require approval for all external contributors.
- Actions secrets are defined on deployment environments such as `prod` and `prod-zone` rather than the repository, and are only available to jobs on `main` that reference the environment.
- Actions logs and artifacts, including Bullfrog summaries, are retained for 90 days.
