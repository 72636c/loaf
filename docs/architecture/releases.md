# Releases

Loaf has production and staging environments. Each environment has its own Cloudflare account, zone, and `apexDomain`, from which its [origins](./origins.md) are derived. Separate accounts keep staging credentials isolated from production credentials: account API tokens belong to a single account, and each account holds its own infrastructure state in R2.

## Change verification

| Change                                                              | Verification options                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app and BFF code (`webOrigin`)                                  | Run [end-to-end tests](#end-to-end-tests) against the new version before it takes traffic.                                                                                                                                                                                                           |
| Stateless workers (`apiOrigin`, `ctrlOrigin`)                       | Deploy the new version at 0% traffic and target it with `Cloudflare-Workers-Version-Overrides` before promoting.                                                                                                                                                                                     |
| `PlanSync` Durable Object                                           | Only one version of a given Durable Object instance can run at a time, so version overrides cannot run a second version of the single production `PlanSync` instance in parallel. Maintain backward compatiblity with worker bindings, verify changes in [staging], monitor behaviour after cutover. |
| `Notion-Version` bumps, internal data and schema version migrations | Verify changes in [staging], execute dry runs and review diffs.                                                                                                                                                                                                                                      |
| Cloudflare rules scoped to a hostname or path                       | Trial on a specific path before widening, verify changes in [staging].                                                                                                                                                                                                                               |
| Cloudflare zone-wide settings, DNS, TLS, and cross-hostname routing | Review the infra diff, verify changes in [staging], keep [rollback](#rollback) ready.                                                                                                                                                                                                                |

[staging]: #staging-environment

## End-to-end tests

End-to-end tests drive the web app in a browser and gate releases to production. Playwright runs them in the deployment job, signed in as a test user and limited to test plans.

To reach an unreleased worker version, the deployment job deploys it at 0% traffic and sets `Cloudflare-Workers-Version-Overrides` on all test requests (including service worker fetches) before promoting or dropping the version. This exercises the real origin, zone rules, `__Host-` cookies, passkey RP ID, and service worker scope. Overrides are silently ignored while a deployment propagates, so the tests double check the version ID that they actually reached via a response header. To prevent unwanted access to unreleased versions, a Cloudflare [Request Header Transform Rule](./edge-protection.md#entry-points) managed by `infra/app` runs before version selection to:

- Strip `Cloudflare-Workers-Version-Overrides` unless a dedicated request header matches a shared secret (sourced from 1Password via `fnox`)
- Strip the shared secret header before the request reaches the worker

Version overrides only apply to stateless workers; a Durable Object instance runs a single assigned version per deployment. Interfaces between workers and the `PlanSync` Durable Object must remain compatible across adjacent versions.

The sign-in method must let a headless browser sign in without a test backdoor, e.g. by accepting a passkey from Chromium's virtual authenticator.

## Staging environment

The staging environment deploys the same infrastructure and code to a separate Cloudflare account. The environment deployments differ solely in configuration, such as account IDs, `apexDomain`, and credentials.

## Rollback

- Worker deployments are pointed back to the previous version. Durable Object storage migrations are not reversed automatically, so SQLite schema changes must stay backward compatible with the previous version.
- Cloudflare configuration can be reverted in code.
- The service worker scoped to `/` reaches every installed device and persists there, so it needs a kill switch that replaces it with one that unregisters itself.
