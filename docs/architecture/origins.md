# Origins

Loaf splits traffic across origins behind Cloudflare, which hosts DNS, terminates TLS, applies edge rules, and routes each hostname.

| Name                          | Origin                   | Examples                                                                                                | Audience                                           |
| ----------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| [`webOrigin`](#weborigin)     | `https://{domain}`       | `/`, `/api/plans`                                                                                       | Browser clients with conditional sign-in           |
| [`apiOrigin`](#apiorigin)     | `https://api.{domain}`   | `/mcp`, `/v1/plans`, `/webhooks/notion/{secret}`                                                        | External clients with credentials                  |
| [`ctrlOrigin`](#ctrlorigin)   | `https://ctrl.{domain}`  | `/`                                                                                                     | Platform operators                                 |
| [`shareOrigin`](#shareorigin) | `https://share.{domain}` | `/spaces/blade-runners/plans/2049/{token}/plan.ics`, `/spaces/blade-runners/plans/2049/{token}/plan.md` | Agents, calendar clients, and others with the link |

## `webOrigin`

Public and signed-in pages live on `webOrigin`. The progressive web app uses one manifest and one service worker scoped to `/`, with its static app shell, JS, CSS, manifest, icons, and `robots.txt` served directly via [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) so they do not invoke the worker or consume the [Workers Free request quota](./edge-protection.md#entry-points). Each [feature](../features/) decides what to store offline; client storage records the owning `userId` and wipes itself on sign-out or when a different user signs in.

The BFF is hosted on the same origin under `/api/`, which also handles interactive OAuth callbacks for external connections. The `fetch` handler of the service worker must pass `/api/` requests straight through to the network without interception or caching.

Sessions use a host-only cookie (`__Host-`, `HttpOnly`, `Path=/`, `SameSite=Lax`, `Secure`, no `Domain`). Sibling subdomains are still same-site so state-changing requests must additionally verify `Origin`, `Sec-Fetch-Site: same-origin`, or a CSRF token. Private and signed-in responses send `Cache-Control: no-store, private` and are excluded from edge caching.

Cloudflare enforces [edge protection](./edge-protection.md) ahead of the worker, applying a strict route and `__Host-` session cookie allowlist, rate limiting dynamic requests, applying Managed Challenge to suspicious dynamic traffic, and pairing interactive sign-in flows with [Turnstile](https://developers.cloudflare.com/turnstile/).

## `apiOrigin`

External clients and incoming webhooks share `apiOrigin`. Each route and method has an explicit auth policy that typically requires credentials like bearer tokens and webhook signatures, though a couple notable exceptions include one-time webhook verification requests and MCP OAuth discovery. Cookies are ignored and unmatched routes are rejected.

- `POST /webhooks/notion/{secret}` receives [Notion events](https://developers.notion.com/reference/webhooks). `{secret}` serves solely as an [edge quota gate](./edge-protection.md#waf-custom-rules); the API worker still authenticates every event via `X-Notion-Signature`. The URL paths are exposed in Cloudflare analytics and worker logs, and rotating `{secret}` requires recreation of the Notion webhook subscription.
- `/mcp` is a prospective endpoint that employs [MCP authorisation](https://modelcontextprotocol.io/specification/latest/basic/authorization) alongside feature-specific access control. Interactive sign-in or consent for MCP OAuth will stay on `webOrigin` to keep `apiOrigin` cookie-free.

Cloudflare enforces a strict [WAF allowlist](./edge-protection.md#waf-custom-rules) on method, path, and request headers alongside [rate limits](./edge-protection.md#rate-limiting), and applies a cache-bypass rule as defence in depth to exclude responses from edge caching, including upstream worker fetches. Upstreams behind Cloudflare like an AWS API Gateway must reject direct requests that do not originate from the expected Cloudflare worker by authenticating the hop with e.g. AWS SigV4, mTLS, or a rotating shared secret. IP allowlists should only exist as defence in depth, and even so, Cloudflare only provides dedicated egress IPs for enterprise workers.

## `ctrlOrigin`

`ctrlOrigin` is reserved for platform maintenance operations such as [share link rotation](../features/plans/syndication.md#share-links). Access is gated by a worker-level [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) policy which evaluates requests at the edge before the worker runs. This protects prospective preview and `workers.dev` URLs and prevents unauthorised traffic from consuming the [Workers Free request quota](./edge-protection.md). The worker verifies the Access assertion on every request and enforces the same same-origin CSRF checks as `webOrigin`. Responses are excluded from edge caching and include `Cache-Control: no-store, private` and `X-Robots-Tag: noindex`.

## `shareOrigin`

Share links use `https://share.{domain}/spaces/{space-slug}/{feature}/{slug}/{token}/{path}` for anonymous, read-only access. `shareOrigin` is backed directly by a published R2 bucket attached as a [custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/#custom-domains) behind the Cloudflare CDN, keeping anonymous link and media traffic off the Workers Free request quota.

- `{space-slug}` is the stable, globally unique [`slug`](./identifiers.md#slug) of the owning [space](./spaces.md). Prefixing with `/spaces/` lets us avoid reserving top-level space names like `api`.
- `{slug}` is a recognisable, non-sensitive [`slug`](./identifiers.md#slug) unique within its space, chosen at creation or publish time and kept stable across renames. It helps with manual verification that the right link is being shared and serves as the downloaded filename (`{slug}.{ext}`) via `Content-Disposition`.
- `{token}` is a [share token](./identifiers.md#share-token) placed in the object path so R2 can serve the object directly as a capability URL without worker-side verification. Each published format and media slot uses its own distinct token so slots can rotate independently.
- `{path}` is a generic filename (e.g. `plan.ics`, `plan.md`) for published documents, or `media/{content-digest}.{ext}` for referenced media.

When shared views reference media (e.g. re-hosted images from an upstream source), those assets are served from `shareOrigin`. This keeps anonymous assets isolated from `webOrigin` session cookies as defence in depth against content-sniffing and stored XSS.

Served assets are gated by a dedicated `media` token scoped to `/spaces/{space-slug}/{feature}/{slug}/{token}/media/` (e.g. a specific plan). Issuing a separate `media` token prevents a copied or proxied media URL from exposing the token for predictable document paths (e.g. `.ics` and `.md`) while letting multiple formats reference the same content-addressed media. The `media` token can be shared across assets under the same prefix that have unguessable paths. Because `media` is an independent token slot, rotating a document share link does not inherently rotate its referenced media; rotating `media` revokes old media URLs and requires republishing every referencing format.

Share links must be kept out of discoverable pages, sitemaps, and application logs. Because `{token}` is part of the URL path, it appears in published R2 object keys and Cloudflare zone analytics. No S3-compatible API tokens are issued against published R2, so bucket listing is limited to platform operators and worker bindings. Rotation and revocation remain necessary given anyone with a link can forward it. Document link inactivity can be reviewed on demand by a platform operator querying zone-level Cloudflare GraphQL Analytics (`httpRequestsAdaptiveGroups` filtered by `clientRequestPath` for document paths).

Cloudflare enforces [WAF path & token prefix checks](./edge-protection.md#waf-custom-rules) on `shareOrigin` ahead of R2. Cache Rules set short CDN edge TTLs (e.g. 60 seconds for documents, 300–3600 seconds for immutable content-addressed media, brief `404` caching to reduce R2 reads on invalid probes). As such, revocation is not immediate and rather takes effect once the edge TTL expires.

R2 object `httpMetadata` supplies `Content-Type`, `Content-Disposition` (`inline; filename="{slug}.{ext}"` on documents for readable downloads), and `Cache-Control`: documents use `private, no-cache` to discourage intermediate proxy caching while Cache Rules control edge caching, and immutable media uses `private, max-age=...`. Cloudflare Response Header Transform Rules add `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex` to all `shareOrigin` responses, while a separate rule adds `Content-Security-Policy: default-src 'none'; sandbox` on `/{token}/media/` paths.

Invitation links that ask a recipient to sign in or perform an action belong on `webOrigin`.

## Workers

Cloudflare routes each worker-backed origin (`webOrigin`, `apiOrigin`, and `ctrlOrigin`) to a separate worker attached as a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), while `shareOrigin` is served directly from an R2 custom domain. Keeping a separate worker per dynamic origin preserves each origin's trust boundary in its deployment:

- Each worker holds only the secrets and bindings its origin needs, i.e. `ctrlOrigin` never holds webhook signing secrets and the web worker never holds Notion sync credentials.
- Each origin can release and roll back independently, and an [end-to-end test](./releases.md#end-to-end-tests) can readily override the version of a specific origin without touching the others.

Origin workers do not call each other directly to keep secrets isolated and releases independent. Service bindings may be considered if internal, unrouted workers are introduced later (e.g. a worker with storage bindings reused across multiple origins); a target worker incurs no additional request charge but its CPU time is still metered.

## DNS & TLS

For each environment, `apexDomain` is registered on Porkbun while authoritative DNS is hosted in a corresponding Cloudflare account. [infra/zone](../../infra/zone) manages the zone, TLS settings, and DNSSEC.

Every Loaf hostname is proxied behind Cloudflare and served over HTTPS. Zones enforce strict origin TLS validation (`ssl: strict`), `X-Content-Type-Options: nosniff`, and HTTP-to-HTTPS redirects for clients that ignore HSTS. They also send HSTS (`max-age=31536000; includeSubDomains`, without `preload`) so browsers without a TLD preload entry upgrade future requests to HTTPS before sending them.

Minimum TLS is set to 1.2 for broad compatibility with calendar clients and webhook senders. TLS 1.3 with 0-RTT (`tls_1_3: zrt`) is enabled for returning clients. Dynamic worker routes reject requests carrying `Early-Data: 1` with `425 Too Early` by default so that early requests do not unintentionally replay non-idempotent work.

Cloudflare issues exact-hostname certificates for custom domains, so hostnames are publicly discoverable in public Certificate Transparency logs.
