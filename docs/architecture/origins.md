# Origins

Loaf splits traffic across origins behind Cloudflare, which hosts DNS, terminates TLS, applies edge rules, and routes each hostname.

| Name                          | Origin                   | Examples                                                                                                  | Audience                                           |
| ----------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| [`webOrigin`](#weborigin)     | `https://{domain}`       | `/`, `/api/plans`                                                                                         | Browser clients with conditional sign-in           |
| [`apiOrigin`](#apiorigin)     | `https://api.{domain}`   | `/mcp`, `/v1/plans`, `/webhooks/notion`                                                                   | External clients with credentials                  |
| [`ctrlOrigin`](#ctrlorigin)   | `https://ctrl.{domain}`  | `/`                                                                                                       | Platform operators                                 |
| [`shareOrigin`](#shareorigin) | `https://share.{domain}` | `/spaces/blade-runners/plans/2049.ics?token={token}`, `/spaces/blade-runners/plans/2049.md?token={token}` | Agents, calendar clients, and others with the link |

## `webOrigin`

Public and signed-in pages live on `webOrigin`. The progressive web app uses one manifest and one service worker scoped to `/`. Each [feature](../features/) decides what to store offline; client storage records the owning `userId` and wipes itself on sign-out or when a different user signs in.

The BFF is hosted on the same origin under `/api/`, which also handles interactive OAuth callbacks for external connections. The `fetch` handler of the service worker must pass `/api/` requests straight through to the network without interception or caching.

Sessions use a host-only cookie (`__Host-`, `HttpOnly`, `Path=/`, `SameSite=Lax`, `Secure`, no `Domain`). Sibling subdomains are still same-site so state-changing requests must additionally verify `Origin`, `Sec-Fetch-Site: same-origin`, or a CSRF token. Private and signed-in responses send `Cache-Control: no-store, private` and are excluded from edge caching.

## `apiOrigin`

External clients and incoming webhooks share `apiOrigin`. Each route and method has an explicit auth policy that typically requires credentials like bearer tokens and webhook signatures, though a couple notable exceptions include one-time webhook verification requests and MCP OAuth discovery. Cookies are ignored and unmatched routes are rejected.

- `POST /webhooks/notion` receives [Notion events](https://developers.notion.com/reference/webhooks).
- `/mcp` is a prospective endpoint that employs [MCP authorisation](https://modelcontextprotocol.io/specification/latest/basic/authorization) alongside feature-specific access control. Interactive sign-in or consent for MCP OAuth will stay on `webOrigin` to keep `apiOrigin` cookie-free.

Cloudflare skips browser challenges on `apiOrigin` and applies a cache-bypass rule as defence in depth to exclude responses from edge caching, including upstream worker fetches. Upstreams behind Cloudflare like an AWS API Gateway must reject direct requests that do not originate from the expected Cloudflare worker by authenticating the hop with e.g. AWS SigV4, mTLS, or a rotating shared secret. IP allowlists should only exist as defence in depth, and even so, Cloudflare only provides dedicated egress IPs for enterprise workers.

## `ctrlOrigin`

`ctrlOrigin` is reserved for platform maintenance operations such as [share link rotation](../features/plans/syndication.md#share-links). Access is gated by a worker-level [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) policy which evaluates requests at the edge before the worker runs. This protects prospective preview and `workers.dev` URLs and preventing unauthorised traffic from consuming the Workers Free request quota. The worker verifies the Access assertion on every request and enforces the same same-origin CSRF checks as `webOrigin`. Responses are excluded from edge caching and include `Cache-Control: no-store, private` and `X-Robots-Tag: noindex`.

## `shareOrigin`

Share links use `https://share.{domain}/spaces/{space-slug}/{feature}/{slug}.{ext}?token={token}` for anonymous, read-only access.

- `{space-slug}` is the stable, globally unique [`slug`](./identifiers.md#slug) of the owning [space](./spaces.md). Prefixing with `/spaces/` lets us avoid reserving top-level space names like `api`.
- `{slug}` is a recognisable, non-sensitive [`slug`](./identifiers.md#slug) unique within its space, chosen at creation or publish time and kept stable across renames. It helps with manual verification that the right link is being shared and serves as a readable filename (`{slug}.{ext}`) for downloads.
- `{token}` is a [share token](./identifiers.md#share-token), passed as a query parameter so Workers Observability can strip it automatically via `observability.redactQueryString` without having to disable invocation logs or traces.

When shared views reference media (e.g. re-hosted images from an upstream source), those assets are served from `shareOrigin`. This keeps anonymous assets isolated from `webOrigin` session cookies as defence in depth against content-sniffing and stored XSS.

Served assets are gated by a dedicated `media` token scoped to `/spaces/{space-slug}/{feature}/{slug}/` (e.g. a specific plan). Issuing a separate `media` token prevents a copied or proxied media URL from exposing the token for predictable document paths (e.g. `.ics` and `.md`) while letting multiple formats reference the same content-addressed media. The `media` token can be shared across assets under the same prefix that have unguessable paths. Because `media` is an independent token slot, rotating a document share link does not inherently rotate its referenced media; rotating `media` revokes old media URLs and requires republishing every referencing format.

Share links should be kept out of discoverable pages, sitemaps, and request logs (`observability.redactQueryString`), beyond internal tracking of a coarse last-accessed timestamp to drive inactive link detection. Rotation and revocation are still necessary given anyone with a link can forward it.

Cloudflare skips browser challenges, rate-limits requests, and applies a cache bypass rule on `shareOrigin` as defence in depth against edge and upstream-fetch caching. Responses include `Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex`. The share worker must not apply long-lived caching to share links and must account for the `token` search param in any short-lived caching.

Invitation links that ask a recipient to sign in or perform an action belong on `webOrigin`.

## Workers

Cloudflare routes to a separate worker per origin, attached as a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). This keeps each origin's trust boundary in its deployment:

- Each worker holds only the secrets and bindings its origin needs, i.e. the share worker never holds session keys and the web worker never holds webhook signing secrets.
- Each origin can release and roll back independently, and an [end-to-end test](./releases.md#end-to-end-tests) can readily override the version of a specific origin without touching the others.

Origin workers do not call each other directly to keep secrets isolated and releases independent. Service bindings may be considered if internal, unrouted workers are introduced later (e.g. a worker with storage bindings reused across multiple origins); a target worker incurs no additional request charge but its CPU time is still metered.
