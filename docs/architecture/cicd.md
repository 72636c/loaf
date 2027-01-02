# CI/CD

Workflows are split by lifecycle into three entry points:

- [Integrate](../../.github/workflows/integrate.yml)
- [Deploy](../../.github/workflows/deploy.yml)
- [Stage](../../.github/workflows/stage.yml)

They stitch together reusable workflows via `workflow_call`:

- [`integrate.verify.yml`](../../.github/workflows/integrate.verify.yml)
- [`deploy.pulumi.yml`](../../.github/workflows/deploy.pulumi.yml)

## Integration

The reusable [verification workflow](../../.github/workflows/integrate.verify.yml) contains an unprivileged job that runs the same `install`, `check`, and `test` tasks as [local development](../../CONTRIBUTING.md#development). This alignment allows for rapid local iteration and reduces the likelihood of drift in CI.

Deterministic verification is cheap to run. The full suite is currently executed on each run to avoid complexity around calculating change deltas and inferring applicable checks.

On every trigger, the verification job has read-only access to repository contents and no access to deployment secrets, environments, or OIDC permissions. Pull request workflows use `pull_request` instead of `pull_request_target` or `workflow_run` triggers, which can expose the base repository's privileges to untrusted code.

[Integrate](../../.github/workflows/integrate.yml) runs on pull requests targeting `main` and on manual `workflow_dispatch`es for read-only verification of other branches. The `main` branch ruleset requires its `Integrate / Verify` job to pass.

Only the latest revision of a pull request needs to pass verification, so `Integrate` shares a concurrency group across each PR (`integrate-<pr>`) with `cancel-in-progress: true`. Each run checks out the triggering commit on a fresh runner and reports its result against that commit.

## Deployment

[Deploy](../../.github/workflows/deploy.yml) and [Stage](../../.github/workflows/stage.yml) run [verification](../../.github/workflows/integrate.verify.yml) on an unprivileged runner, then call reusable deployment workflows (e.g. [`deploy.pulumi.yml`](../../.github/workflows/deploy.pulumi.yml)) on fresh runners:

- [Deploy](../../.github/workflows/deploy.yml) runs on every push to `main` and on manual `workflow_dispatch`es. On `main`, it promotes changes through staging to production; dispatched on a non-`main` branch, it runs staging jobs only.
- [Stage](../../.github/workflows/stage.yml) runs on `pull_request` (`labeled` and `synchronize`) for same-repository pull requests carrying the `deploy-stg` label, allowing maintainers to iterate on risky changes in [staging](./releases.md#staging-environment) before merging and releasing to production.

Deployment jobs build artifacts from the verified commit without reusing caches or artifacts from an originating pull request.

### Pull request staging

`Stage` is separated from `Integrate` with a distinct check name (`Stage / Verify`) so it can independently filter out and skip irrelevant `labeled` events. This avoids the possibility of skipped runs incorrectly reporting the `Integrate / Verify` check as passing and allowing an unverified pull request to merge.

The trade-offs of this setup are that pushes to a labelled pull request double up on verification across the `Integrate` and `Stage` workflows, and auto-merge does not wait for `Stage`. Pull requests should be sparingly labelled, and kept in draft while trialling changes in staging.

### Infrastructure

Infrastructure is organised into three layers under `infra/`:

1. [`infra/state`](../../infra/state) is a manual bootstrap layer that creates each environment's R2 state bucket and access token during [one-off environment setup](../runbooks/environments.md#one-off-setup), since IaC cannot create its own state backend and Cloudflare displays token secrets only once.
2. [`infra/zone`](../../infra/zone) manages the Cloudflare zone, zone-wide settings, and DNSSEC. This layer rarely changes but has high impact when it does, so it is split out from routine `infra/app` changes, and zone credentials are only provided to [zone jobs](#job-layout).
3. `infra/app` manages the remaining infrastructure that services depend on, such as [edge rules](./edge-protection.md#ruleset-management) and shared account resources.

`infra/zone` and `infra/app` state is separated by layer and environment in R2. Workers configure their own custom domains and bindings with the `cf` CLI rather than in `infra/`.

### Job layout

Deployments separate [`infra/zone`, `infra/app`](#infrastructure), and individual services into distinct jobs and GitHub environments, promoting changes through [staging](./releases.md#staging-environment) before production. Each stage depends on the previous one (independent services within stage 3 and stage 6 can deploy in parallel) and references the matching `<env>-<layer>-<component>` GitHub environment:

| #   | Job/environment          | Steps                                                                                                                                                                                         |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `stg-infra-zone`         | <ol><li>Apply <code>infra/zone</code></li></ol>                                                                                                                                               |
| 2   | `stg-infra-app`          | <ol><li>Apply <code>infra/app</code></li></ol>                                                                                                                                                |
| 3   | `stg-services-<service>` | <ol><li>Deploy the service at 0% traffic</li><li>Run <a href="./releases.md#end-to-end-tests">end-to-end tests</a> against the new version</li><li>Route traffic to the new version</li></ol> |
| 4   | `prd-infra-zone`         | <ol><li>Apply <code>infra/zone</code></li></ol>                                                                                                                                               |
| 5   | `prd-infra-app`          | <ol><li>Apply <code>infra/app</code></li></ol>                                                                                                                                                |
| 6   | `prd-services-<service>` | <ol><li>Deploy the service at 0% traffic</li><li>Run <a href="./releases.md#end-to-end-tests">end-to-end tests</a> against the new version</li><li>Route traffic to the new version</li></ol> |

The Cloudflare zone API token is only held by the `stg-infra-zone` and `prd-infra-zone` GitHub environments, and Pulumi R2 state credentials are only held by `<env>-infra-*` environments, so a compromised service toolchain cannot directly alter DNS records, TLS settings, DNSSEC, edge rules, or Pulumi state. However, `infra/zone` and `infra/app` share one R2 state bucket, and R2 tokens cannot be scoped to key prefixes, so an `infra/app` job still has write access to the `infra/zone` state file. This means `infra/app` could delete the state file, corrupt it, or craft a misleading diff on the next run, but not modify the Cloudflare zone itself.

### Serialisation

Workflow-level and job-level concurrency work together to reduce wasted runs and prevent out-of-order applies:

- [Deploy](../../.github/workflows/deploy.yml) sets workflow-level concurrency per ref (`deploy-<ref>`, `cancel-in-progress: false`, `queue: single`). This concurrency lock spans all `workflow_call` jobs, so at most one `main` pipeline runs from verification through production at a time, and at most one newer run waits in `pending`. Intermediate commits pushed while a run is in progress are cancelled while `pending` before any runner starts, and serialising before verification removes the risk of an older commit's slow verification overtaking or displacing a newer commit. Manual `workflow_dispatch` runs on `main` share `deploy-refs/heads/main` and serialise with pushes in the same queue.
- [Stage](../../.github/workflows/stage.yml) sets workflow-level concurrency per pull request (`stage-<pr>`, `cancel-in-progress: false`, `queue: max`) so in-flight staging applies are never cancelled mid-run and skipped runs triggered by unrelated labels cannot displace a pending staging deployment.
- Every deployment job inside a reusable deployment workflow acquires a per-component job-level concurrency group (`deploy-<env>-<layer>-<component>`, `cancel-in-progress: false`, `queue: max`), guaranteeing that at most one job holds a given Pulumi stack lock or deploys a given worker at a time, while allowing independent services to deploy in parallel.

To redeploy the workspace, dispatch a fresh `Deploy` run on `main` from the GitHub Actions UI. Avoid re-running historical runs where possible: the `Deploy` workflow does not check if it is running on the head commit before it applies, so deploying an older commit may be destructive to or otherwise incompatible with the current production state. If a revert lands on `main` while an earlier run is already in progress, the in-flight run continues to completion unless cancelled manually, after which the queued revert reconciles both environments.

Pull requests and `main` are divergent refs and cannot share a strict commit order. When a pull request build (`Stage`, or a manual `Deploy` on a feature branch) and a `main` build contend for staging, `deploy-stg-*` groups guarantee mutual exclusion and FIFO queueing per component without cancelling either run; whichever finishes last leaves its state in staging, and jobs for independent components can run concurrently or interleave across layers. Staging is therefore eventually consistent with `main`: once the pull request is merged (or the `deploy-stg` label is removed), the next `main` deployment reconciles staging back to `main`. Production jobs are restricted to `main` by both workflow condition and GitHub environment branch policy, and workflow-level `queue: single` on `deploy-refs/heads/main` prevents two production runs from overlapping.

A failure, manual cancellation, or concurrent staging deployments can leave one layer ahead of the other, so changes spanning layers should be backward compatible, as with [changes across workers](./origins.md#workers).

### Secrets

Each environment has its own Cloudflare account and 1Password vault (e.g. `Loaf Production`, `Loaf Staging`). 1Password holds the source copies of the following secrets:

- Cloudflare account ID: identifies the account and derives the R2 state backend URL in [fnox.toml](../../fnox.toml).
- Cloudflare R2 API token: reads and writes Pulumi infrastructure state in the R2 state bucket.
- Cloudflare zone API token: applies DNS, TLS, and zone-wide settings in `infra/zone`.
- State encryption passphrase: encrypts secrets stored in [Pulumi infrastructure state](https://www.pulumi.com/docs/iac/concepts/secrets/).

[fnox](../../fnox.toml) maintains a 1Password vault-based (profile) mapping of secrets, obviating the need to copy or export by hand. `fnox exec` injects secrets for local runs while `fnox push` syncs the same set into the matching GitHub environment.

Deployment jobs obtain secrets from their GitHub environment, passed explicitly via `workflow_call` and scoped strictly to the apply step so package installation does not have access to deployment credentials.

Workers and `infra/app` use their own Cloudflare API tokens.

## Caching

CI caches mise's [content-addressed downloads](https://mise.jdx.dev/continuous-integration.html#cache-downloads-not-installs) rather than installed tools. During installation, mise verifies the downloads against [mise.lock](../../mise.lock), so tampered entries fail verification before they have a chance to execute.

Both pnpm caches and `mise-action`'s built-in cache are currently disabled because their contents are not verified in the same way; they may allow a cache written by an untrusted pull request run to be restored into a future privileged job.

## Tool pinning

[arbitre](../../.github/arbitre.yaml) (GitHub Actions), [mise](../../mise.toml), and [pnpm](../../pnpm-workspace.yaml) enforce a minimum release age of 3 days.

The `check` task runs [arbitre](https://arbitre.jdx.dev/) with explicit `--ruff` and `--shellcheck` options to fail fast if either tool is missing. CI enables online checks against GitHub and respects the [actions.lock](../../.github/workflows/actions.lock) generated by `gh actions-lock`.

Pulumi downloads resource provider plugins on demand, outside both `mise.lock` and `pnpm-lock.yaml`, and its Node.js SDK packages do not supply a checksum for integrity verification. [pulumi/pulumi#12394](https://github.com/pulumi/pulumi/issues/12394) may address this in future via a plugin lockfile.

## Runner hardening

GitHub-hosted runners do not provide a per-workflow egress allowlist, so [Bullfrog](https://github.com/bullfrogsec/bullfrog) runs as the first step to block unapproved network and DNS traffic and disable `sudo`. The verification job allows the hosts needed to install its tools and packages and to run online checks, while Pulumi deployment jobs additionally allow the Cloudflare API, R2 state endpoints (`*.r2.cloudflarestorage.com`), and `get.pulumi.com` for provider plugin downloads. Connection summaries are published to the GitHub job summary.

The allowlist provides defence in depth. Approved hosts and shared IPs can still be abused, a pull request can modify the workflow definition itself, and Bullfrog installs OS packages and its agent before the firewall becomes active.

A dependency on a new external host requires a change to the allowlist in the workflow, which keeps it visible in review alongside changes to Bullfrog itself.

## Repository controls

The following controls are configured in GitHub outside the workflow:

- A ruleset on `main` requires the `Integrate / Verify` check and signed commits, enforces linear history, and blocks deletion and force pushes. Repository administrators can bypass it.
- The default `GITHUB_TOKEN` is read-only and cannot create or approve pull requests, so a job receives write access only where its workflow grants it.
- Workflow runs from forks require approval for all external contributors.
- Actions secrets are defined on deployment environments provisioned during [one-off environment setup](../runbooks/environments.md#one-off-setup). `prd-*` environments are restricted to `main`, while `stg-*` environments allow branches in this repository so pull requests carrying the `deploy-stg` label (or manual `Deploy` runs on feature branches) can verify changes before merging.
- Actions logs and artifacts, including Bullfrog summaries, are retained for 90 days.
