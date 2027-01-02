# Edge protection

Workers Free has a 100,000 daily request allowance shared across every worker in an account. Separate [production & staging accounts](./releases.md#staging-environment) isolate their respective budgets, while static offloading serves cacheable assets without invoking workers and edge controls filter unwanted traffic before they run.

Cloudflare evaluates automatic L7 DDoS mitigation, [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [WAF custom rules](https://developers.cloudflare.com/waf/custom-rules/), and [rate limits](https://developers.cloudflare.com/waf/rate-limiting-rules/) ahead of workers. Requests blocked or stopped by a challenge at the edge consume zero worker quota.

## Entry points

Origins avoid invoking workers where per-request compute is unnecessary:

- [`shareOrigin`](./origins.md#shareorigin) serves direct from a published R2 custom domain behind the Cloudflare CDN.
- [`webOrigin`](./origins.md#weborigin) serves its PWA app shell, JS, CSS, manifest, icons, and `robots.txt` through [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) without `run_worker_first`, so matched static requests do not invoke the worker or count toward the Workers Free request quota. Dynamic `/api/` BFF routes and future server-rendered views are still handled by the worker.
- [`ctrlOrigin`](./origins.md#ctrlorigin) is gated by a Cloudflare Access policy evaluated before the worker executes.

Every worker service disables `workersDev` and `previewUrls` in its `cloudflare.config.ts` so side-door hostnames cannot bypass zone rules. Workers bind only their exact hostnames via [custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) rather than wildcard DNS records or routes, so unknown subdomains fail at DNS resolution (`NXDOMAIN`).

A Cloudflare Request Header Transform Rule strips `Cloudflare-Workers-Version-Overrides` from requests that do not contain the shared credential of the [end-to-end test runner](./releases.md#end-to-end-tests).

## WAF custom rules

Cloudflare Free provides 5 custom WAF rules per zone, each accepting a compound expression up to 4 KB built from comparison operators (`eq`, `in`, `contains`, `wildcard`, and `strict wildcard`) and functions (`starts_with()`, `ends_with()`, and `len()`). Each rule is scoped to a single action, hence why `webOrigin` has separate rules to block and challenge.

| #   | Scope         | Action            | Match criteria                                                                                                                                                                                                                                                                                  |
| --- | ------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `apiOrigin`   | Block             | <p>Anything other than:</p><ul><li><code>POST /webhooks/notion/{secret}</code> with <code>Content-Type: application/json</code></li></ul>                                                                                                                                                       |
| 2   | `shareOrigin` | Block             | <p>Anything other than <code>GET</code> or <code>HEAD</code> matching a <code>strict wildcard</code> template under <code>/spaces/</code>:</p><ul><li><code>.../v01st1*/plan.ics</code></li><li><code>.../v01st1*/plan.md</code></li><li><code>.../v01st1*/media/v01cd1*</code></li></ul>       |
| 3   | `webOrigin`   | Block             | <p>Anything other than:</p><ul><li><code>GET</code> or <code>HEAD</code> on allowlisted root files, <code>/assets/</code>, and app routes</li><li>Public <code>/api/</code> auth endpoints</li><li>Private <code>/api/</code> routes carrying the <code>__Host-</code> session cookie</li></ul> |
| 4   | `webOrigin`   | Managed Challenge | <p>Suspicious dynamic traffic based on:</p><ul><li>Non-browser <code>http.user_agent</code>s</li><li>Legacy <code>http.request.version</code>s</li><li>Cloud <code>ip.src.asnum</code>s</li><li>Optional <code>ip.src.country</code> heuristics</li></ul>                                       |
| 5   | Unallocated   | -                 | Reserved for emergency blocks or challenges of a hostname or path.                                                                                                                                                                                                                              |

Managed Challenge is scoped to `webOrigin` because the other origins serve clients that may not be able to complete interactive browser challenges:

- `apiOrigin` serves webhooks and MCP clients
- `shareOrigin` serves calendar clients and agents

Using Managed Challenge rather than Block for country & ASN heuristics lets legitimate travellers or VPN users pass while stopping automated foreign botnets from invoking a worker. Interactive sign-in forms on `webOrigin` pair this with [Turnstile](https://developers.cloudflare.com/turnstile/) to deter automated abuse.

Cloudflare's free Bot Fight Mode is not enabled because it runs outside the Ruleset Engine across the whole zone, meaning WAF Skip rules cannot exempt legitimate bot traffic (e.g. Notion webhooks on `apiOrigin`, calendar clients and agents on `shareOrigin`).

## Rate limiting

Cloudflare Free provides one per-IP rate-limiting rule per zone with a 10-second window and 10-second mitigation timeout, with an expression that can filter only on path (`http.request.uri.path`) and Verified Bot.

The rule targets worker-backed dynamic path prefixes with a tight per-IP threshold (e.g. 50 requests per 10 seconds) to protect the Workers Free budget:

- `/api/` (for `webOrigin`)
- `/webhooks/` (for `apiOrigin`)

This excludes:

- `webOrigin` static assets, to avoid throttling of cold PWA loads.

- `shareOrigin`, to avoid throttling of mirrored cover bursts and shared calendar server IPs.

  `shareOrigin` (`/spaces/`) relies instead on CDN caching, [WAF Rule 2](#waf-custom-rules), and automatic L7 DDoS mitigation.

- `ctrlOrigin`, which is already gated by Cloudflare Access.

## Ruleset management

Cloudflare permits [one entry point ruleset per phase](https://developers.cloudflare.com/ruleset-engine/about/rulesets/#entry-point-ruleset) in a zone. All zone-scoped edge rules (WAF custom rules, rate limiting, Cache Rules, and Transform Rules) live together in `infra/app`.

Edge-enforced route invariants live in a shared, runtime-neutral TypeScript `constants` module imported by both `infra/app` and the worker services:

- Origin hostnames and subdomain prefixes
- `apiOrigin` path prefixes (e.g. `/webhooks/notion/`)
- `webOrigin` allowlisted root files, `/assets/`, app routes, and `/api/` prefixes
- `shareOrigin` path prefixes, allowed document filenames, and media extensions
- [Share token](./identifiers.md#share-token) (`v01st1`) and [content digest](./identifiers.md#content-digest) (`v01cd1`) prefixes

Per-environment routing secrets such as the Notion webhook `{secret}` are excluded from the repository and injected via `infra/app` secret configuration.

When an environment is deployed, `infra/app` applies ahead of workers. Strict WAF allowlists therefore deploy in lockstep with worker routes: adding a route opens the WAF before the worker takes traffic, while removing a route requires change sequencing to avoid transient `403`s (first retiring the worker route, then tightening the WAF allowlist).

## Incident response

Cloudflare's unmetered L7 DDoS protection absorbs large volumetric floods automatically. The residual risk on Workers Free is a distributed flood that stays beneath automatic DDoS and per-IP rate limiting thresholds while satisfying the WAF allowlist (e.g. by replaying a leaked `shareOrigin` path or sending a fabricated `__Host-` cookie header on `webOrigin`).

The reserved fifth [WAF rule slot](#waf-custom-rules) can be used to contain targeted attacks.
