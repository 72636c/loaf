# Syndication

Syndication sources a plan from Notion, normalises it to a JSON snapshot in R2, then publishes Google Calendar events, an `.ics` feed, and a Markdown file. In this document, _syndication_ refers to the read-only publication capability overall, while _sync_ refers to the runs and state that keep published views up to date.

- A connection represents an organiser's authorisation to an external workspace. Multiple plans can use the same connection.
- A plan encapsulates an ETL process: `sources`, transformation configuration, and publication destinations. Each source identifies what to read, which connection to use, and how to map `fields`.

## Architecture

```mermaid
flowchart TB
  Notion@{ shape: cloud, label: "Notion" } -->|webhooks| Api
  Google@{ shape: cloud, label: "Google Calendar" }
  LinkHolder@{ shape: terminal, label: "link holder" } -.-|"fetch share link<br>▽"| PubR2

  subgraph CF["Cloudflare"]
    Api@{ shape: process, label: "api.<br><small>Worker</small>" } -->|"incremental sync<br>or full read"| PlanSync
    Cron@{ shape: event, label: "hourly run<br><small>Cron Trigger</small>" } -->|periodic reconciliation| PlanSync

    subgraph PlanSync["PlanSync<br><small>Durable Object</small>"]
      PlanSyncLogic@{ shape: process, label: "application logic" } -->|"config, debounce,<br>deletions, sync state"| SQLite@{ shape: database, label: "SQLite" }
    end

    PlanSync -->|plan snapshots,<br>media caches| PrivR2@{ shape: bucket, label: "private<br><small>R2</small>" }
    PlanSync -->|stale syncs,<br>redaction alerts| Issues@{ shape: cloud, label: "Workers Issues" }
    PlanSync -->|".ics, .md,<br>media"| PubR2@{ shape: bucket, label: "share.<br><small>Published R2</small>" }
  end

  Notion -.-|"△<br>query data sources,<br>media, pages"| PlanSync
  PlanSync -->|events| Google
```

### Storage

Syndication currently [selects](../../architecture/storage.md#selection) Durable Object SQLite & R2 for its storage needs.

The `PlanSync` SQLite database holds operational sync state (debouncing, progress, pending deletions for incremental destinations), plan & connection configuration, and encrypted raw [share tokens](../../architecture/identifiers.md#share-token) per `(plan, slot)` (with slots for `ics`, `md`, `media`).

R2 holds plan data and published artefacts, split across separate buckets so the public [`shareOrigin`](../../architecture/origins.md#shareorigin) custom domain never exposes private snapshots:

- A `Private` R2 bucket holds `/spaces/{space-id}/plans/{plan-id}/snapshot.json` (overwritten in place [conditionally](#integrity) with [no versioning](#retention)) and mirrored [page covers](#page-covers).
- A `Published` R2 bucket is served directly on `shareOrigin` via an R2 custom domain behind the Cloudflare CDN, hosting shareable artefacts such as:
  - `/spaces/blade-runners/plans/2049/{token}/plan.md`
  - `/spaces/blade-runners/plans/2049/{token}/plan.ics`
  - `/spaces/blade-runners/plans/2049/{token}/media/v01cd1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqk664gy.jpg`

  Scoping each plan under `/spaces/{space-slug}/plans/{plan-slug}/` and each token slot under `/{token}/` maps URL paths directly to R2 object keys, isolates the rotation and edge rules of each slot, and lets [periodic reconciliation](#periodic-reconciliation) cheaply list and prune unreferenced objects without cross-space or cross-plan collisions.

  Pre-rendering these assets keeps snapshot processing off the HTTP request path. `PlanSync` sets `Content-Type`, `Content-Disposition` (`{plan-slug}.{ext}` for document downloads), and `Cache-Control` in R2 `httpMetadata`, while Cloudflare rules apply edge TTLs and security response headers per [`shareOrigin`](../../architecture/origins.md#shareorigin).

### Secrets

Credentials live in worker secrets scoped to [per-origin trust boundaries](../../architecture/origins.md#workers).

- The API worker holds the Notion webhook `verification_token`.
- `PlanSync` holds the Notion OAuth client credentials for code exchange and token refresh, the token encryption key, the Google OAuth 2.0 client credentials and user refresh token.

`shareOrigin` is served directly from `Published` R2 without a worker and holds no worker secrets.

### Retention

A plan mirrors Notion rather than acting as the system of record, retaining only the current state needed by sync workers and views. A removal in Notion is propagated on the next successful sync.

| Data            | Policy                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Snapshots       | One current state snapshot per plan in private storage, overwritten in place with no versioning.                                 |
| Published files | Overwritten in place. Turning off sharing revokes the link and deletes unused files.                                             |
| Media caches    | Limited to what views need, evicted when the source changes or is deleted.                                                       |
| Sync state      | Event types, IDs, timestamps, and counters only. Deletion markers are dropped once incremental destinations have processed them. |
| Redaction logs  | Item ID, field, rule, and timestamp only, expiring after 7 days.                                                                 |

Turning off sharing is an independent control that can forcibly contain exposure of stale data in the event of sync failures. Pausing sync retains plan data indefinitely, while removing a plan halts publishing, revokes links, and deletes snapshots and caches.

Workers Logs retain events for up to 7 days on Workers Free.

### Recovery

A full Notion reconciliation run can rebuild snapshots and published exports that are corrupted, missing, or invalidated by a renderer change.

### Alerts

Structured `console.error` events surface operational and data issues in [Workers Issues](https://developers.cloudflare.com/workers/observability/issues/):

- Stale syncs, emitted by the hourly trigger when an active plan has gone more than 48 hours without a successful sync.
- [Redaction](#redaction) flags, recording the item ID, field, rule, timestamp, and Notion page link without the flagged content.
- [Integrity](#integrity) and [normalisation](#normalisation) issues, including date-time values that lack time zone information and anomalous mass deletions.

Notifications can be forwarded via [automations](https://developers.cloudflare.com/workers/observability/issues/automations/).

### Limits

Two Workers Free limits apply to each invocation and shape `PlanSync`:

- 10 ms CPU time. This is comfortable for webhook signature verification, though less so for long reconciliation runs.
- 50 external subrequests (and 1,000 internal service subrequests). To stay within that budget, `PlanSync` uses Notion list/query endpoints, batches Google Calendar writes, and schedules an alarm when approaching the subrequest limit to resume processing/publishing in a subsequent invocation.

Processing may shift to AWS Lambda if these limits prove too tedious.

## Connections

### Setup

1. As a platform operator, register an unlisted [Notion public integration](https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview) with `Any workspace` as the installation scope and `GET {webOrigin}/api/connections/notion/callback` as the centralised, static [redirect URI](https://www.oauth.com/oauth2-servers/redirect-uris/). Request `Read content` and `User information with email addresses` for [attendee matching](#attendees), and verify a [webhook subscription](https://developers.notion.com/reference/webhooks#step-1-creating-a-webhook-subscription) on `POST {apiOrigin}/webhooks/notion/{secret}`, substituting in the [edge routing `{secret}`](../../architecture/edge-protection.md#ruleset-management) of the environment.

   Hosting the callback under the `/api/` BFF keeps `state` verification and `code` forwarding on the server side, away from client-side routing, service worker interception, and caching.

2. As a space [organiser](../../architecture/spaces.md#members), visit Loaf (`webOrigin`) and kick off the [OAuth authorisation flow](https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview#how-users-authorize-a-public-integration) to connect a Notion workspace:

   1. The BFF generates a single-use, short-lived CSRF `state` bound to session and intent (create, re-authorise, or replace), and redirects to the Notion `/v1/oauth/authorize` endpoint with `client_id`, `owner=user`, the registered `redirect_uri`, `response_type=code`, and `state`.
   2. In Notion, the organiser approves the requested capabilities and selects the databases/pages to share (only resources where they hold full access appear). Notion redirects to the BFF callback with either a temporary `code` or an OAuth `error` such as `access_denied`.
   3. The BFF verifies the active session and `state`, consumes `state`, handles any `error` without altering existing connections, and forwards `code` and the exact `redirect_uri` to `PlanSync`. `PlanSync` exchanges `code` at `/v1/oauth/token` using HTTP Basic authentication and stores the `workspaceId`, `workspaceName`, `botId` (Notion's [authorisation identifier](https://developers.notion.com/guides/authorization/overview)), encrypted access and refresh tokens, and owning Loaf `userId` against a Loaf `connectionId`, updating in place when re-authorising an existing `botId`.

3. As a space organiser, [list or search accessible data sources](https://developers.notion.com/reference/post-search) back in Loaf, select one, then configure the initial [field mapping](#mapping).

   Loaf inspects the source schema to assist with mapping, validates the configured mapping against that schema, and runs a [full-read](#sync) sync before enabling publication. Syndication is scoped to the selected `dataSourceId`, ignoring view filters and other sources in a database. A future picker could also list [views](https://developers.notion.com/reference/view) to help locate a data source.

### Lifecycle

When a [token is refreshed](https://developers.notion.com/reference/refresh-a-token) or a connection is re-authorised, its encrypted access and refresh tokens are replaced together under its existing `connectionId`.

If Notion authorisation is revoked or the organiser leaves the Notion workspace, `PlanSync` marks the connection invalid, clears its stored tokens, and halts sync for connected plans. If the organiser leaves a Loaf [space](../../architecture/spaces.md), `PlanSync` keeps the connection for any other spaces they belong to, but halts sync for the connected plans in the departed space. In either case, Loaf notifies current organisers and preserves existing snapshots.

An organiser can replace a connection before or after access lapses. Loaf verifies that the replacement can read each selected plan's `dataSourceId` in the same workspace, updates `connectionId`, and deletes the old connection record and its tokens. Replacement or re-authorisation triggers [reconciliation](#periodic-reconciliation) for the working connection.

## Sources

At baseline, a source only needs to specify a few attributes:

```yaml
type: notion
connectionId: 00000000-0000-0000-0000-000000000000
dataSourceId: 00000000-0000-0000-0000-000000000000

fields:
  title:
    property: Name
  schedule:
    property: Date
```

A fully-configured source looks more like this:

```yaml
type: notion
connectionId: 00000000-0000-0000-0000-000000000000
dataSourceId: 00000000-0000-0000-0000-000000000000

indexPageId: 00000000-0000-0000-0000-000000000000

fields:
  # Item-centric information

  title:
    property: Name
  summary:
    property: Summary
  details:
    property: Notes

  localisations:
    en-SG:
      title:
        property: Singlish name

  availability:
    hours:
      - property: Open between
        # daily: apply hours to each open day of the week
        # weekly: apply hours to matching open days of the week
        # exact: apply hours to open days within the exact range
        scope: daily | weekly | exact
    days:
      property: Closed on
      represents: open | closed
    dates:
      - property: Open dates
        represents: open | closed
  # images: mapped from the page cover image
  links:
    - property: Links
  locations:
    - property: Place
    - property: Destination
      role: destination
  price:
    tier:
      property: Price tier

  # Plan-centric information

  attendees:
    property: Participants
  categories:
    property: Category
  schedule:
    property: Date
  sections:
    property: Leg
    prefix: keep | strip
    sort: asc | desc | source
  status:
    property: Status
    values:
      triage: [Triage]
      must: [Must]
      should: [Should]
      could: [Could]
      wont: [Won't]

  reservation:
    paid:
      property: Paid
    window:
      property: Reserve from
    confirmed:
      property: Reserved
    links:
      - property: Reserve via
    instructions:
      property: How to book
    details:
      property: Booking details
```

Source configuration intentionally omits downstream and operational concerns so each can change independently:

- External destination identifiers (e.g. Google calendar IDs, Drive file IDs) live in destination configuration rather than source configuration, so replacing a source does not disturb downstream destinations.
- Credentials live in worker [secrets](#secrets) and sync state (e.g. `checkpoint`, `started`, debounce timers, and error status) lives in `PlanSync` SQLite rather than plan configuration. Whether sync is `enabled` or `paused` is tracked separately from sync errors and share link availability, so pausing sync does not mask failures or revoke share links.

Keeping these concerns separate also scopes the work triggered by configuration changes: edits to `Plan.title`, [`defaults`](./model.md#defaults), or `display` can trigger a [republish](#sync) without even reading Notion, whereas edits to source [field mapping](#mapping) triggers revalidation of the Notion schema and a full read.

## Transformation

### Mapping

Each Notion source defines an explicit `fields` mapping from Notion properties to [`PlanItem`](./model.md#planitem) fields that conforms to the supported Notion property types below. During initial setup, Loaf may inspect the source properties with a rough classifier and propose a compliant initial mapping, and an interactive configuration UI would equally present only the supported properties to select from for each field. Unmapped properties are ignored and left in Notion.

| `PlanItem` field               | Supported Notion types     | Multiple | Notes                                                                    |
| ------------------------------ | -------------------------- | :------: | ------------------------------------------------------------------------ |
| `title`\*                      | `rich_text`, `title`       |          |                                                                          |
| `schedule`\*                   | `date`                     |          | May be a date, date-time, date range, or date-time range                 |
| `attendees`                    | `people`                   |          | Drives [attendee matching](#attendees)                                   |
| `availability.dates`           | `date`                     |    ✓     | `represents` open or closed date ranges                                  |
| `availability.days`            | `multi_select`             |          | `represents` open or closed weekdays                                     |
| `availability.hours`           | `date`                     |    ✓     | Represents opening hours, interprets time ranges according to `scope`    |
| `categories`                   | `multi_select`, `select`   |          |                                                                          |
| `details`                      | `rich_text`                |          |                                                                          |
| `links`                        | `files`, `url`             |    ✓     |                                                                          |
| `localisations.<locale>.title` | `rich_text`                |          |                                                                          |
| `locations`                    | `place`, `rich_text`       |    ✓     | `place` supplies address & coordinates, `rich_text` supplies `name` only |
| `price.tier`                   | `select`                   |          | e.g. `$` `$$` `$$$`                                                      |
| `reservation.confirmed`        | `checkbox`, `date`         |          | `checkbox` sets a boolean, non-empty `date` stores the confirmation date |
| `reservation.details`          | `rich_text`                |          | `Member`-only visibility, exempt from booking/contact redaction          |
| `reservation.instructions`     | `rich_text`                |          | How to make a reservation                                                |
| `reservation.links`            | `files`, `rich_text`,`url` |    ✓     |                                                                          |
| `reservation.paid`             | `checkbox`                 |          |                                                                          |
| `reservation.window`           | `date`                     |          | When reservations open ahead of the `schedule`                           |
| `sections`                     | `multi_select`, `select`   |          | Populates [plan sections](#sections)                                     |
| `status`                       | `select`,`status`          |          | Maps to `triage` + MoSCoW statuses                                       |
| `summary`                      | `rich_text`                |          |                                                                          |

<small>\*Required</small>

Some `PlanItem` fields are not directly driven by database property mapping:

- `images` is sourced from the [page cover](#page-covers)
- `timezone` is derived from `schedule`, `locations`, and/or `availability`

### Attendees

A Notion [people property](https://developers.notion.com/reference/page-property-values#people) can be mapped to `attendees` without requiring each member to link their Notion account. `PlanSync` resolves a Loaf member for each Notion user ID with the first matching step below:

1. Look up the existing `identities.notion.{workspace}.{user}` mapping for the space.
2. [Retrieve the Notion user by ID](https://developers.notion.com/reference/get-user) (includes workspace guests) and if their [verified Notion email](https://developers.notion.com/reference/user#people) matches the verified Loaf email of exactly one claimed space member, record the mapping.
3. Create an [unclaimed](../../architecture/spaces.md#members) `Member` with the Notion display name and record the mapping.

[Identity matches](../../architecture/spaces.md#external-identities) are stored against Notion workspace and user IDs so they can survive connection replacement. Organisers can later invite an unclaimed member to join the space via a claim link.

### Sections

A mapped Notion `select` or `multi_select` property populates the plan-level [`Plan.sections`](./model.md#plan) list from its values. `PlanSync` orders `Plan.sections` per `sort` (`asc`, `desc`, or `source`) using the raw Notion labels, then removes leading ordering prefixes (e.g. `A. `, `1. `) from section `title`s when `prefix: strip` is set. Each `PlanItem.sections` stores the resulting section IDs.

### Normalisation

Field-level rules:

- `title` and `localisations.<locale>.title` are normalised to plain text with whitespace trimmed.
- `availability.dates` discards any time component and normalises to RFC 9557 `full-date` bounds. If a Notion `date` property captures opening dates and hours together, it can be mapped to both `availability.dates` and `availability.hours`.
- `availability.days` maps an empty value to `null`, which views treat as having no known day-of-week closures.
- `availability.hours` drops entries without an `end` time, extracts local RFC 9557 `partial-time` values, records the raw RFC 9557 `date-time` range (including any `[IANA]` annotation) in `provenance`, and applies `scope`:
  - `scope: exact` sets the `effective` date period
  - `scope: weekly` sets the applicable `days` of the week
  - `scope: daily` sets neither
- `locations` defaults `locations[0]` to `role: origin` when a `role: destination` entry is populated and no other entry declares `role: origin`.
- `links` and `reservation.links` store `{ uri }` entries, preserving `http(s):` URLs, normalising bare email addresses to `mailto:` and phone numbers to `tel:`, and flagging and dropping unparseable text.

Time zones and defaults:

- Date-time values without an explicit time zone (apart from `availability.hours` which intentionally extracts a local `partial-time`) are dropped during sync and reported via `console.error`.
- `attendees` and `timezone` capture only explicit values, with empty values resolved on demand (e.g. with [defaults](./model.md#defaults)) when building views.
- `timezone` can be first resolved from `schedule`, `locations`, and `availability`. An [alert](#alerts) is emitted when an item contains inconsistent time zone information.

Snapshot and view boundaries:

- `status: "wont"` is retained in the snapshot but omitted from shareable views.
- Derived values are computed in views rather than copied verbatim from Notion formulas.
- Notion views (e.g. `Overdue reservations`, `Missing locations`, `Triage`) are implemented as filter predicates over the snapshot rather than separate tables.
- Notion property names are matched verbatim, including any trailing spaces.

Normalisation rule changes backfill across existing plans on the next [periodic reconciliation](#periodic-reconciliation).

### Redaction

Mapped fields may contain private information so they are scanned before writing the snapshot or generating exports. Two redaction tiers apply to mapped text:

1. High-sensitivity patterns, redacted across all text fields:
   1. Card numbers (based on IIN prefix and Luhn check)
   2. Keyword-anchored passport numbers, driver's licences, and passwords
2. Booking and contact patterns, redacted on `Link-holder` field but retained on authenticated `Member` fields like `reservation.details`:
   1. Email addresses and formatted phone numbers
   2. Keyword-anchored tokens for e.g. a `code`, `confirmation`, `lockbox`, `pin`

Flagged text is replaced with `[Redacted]`, and a structured [alert](#alerts) is emitted with the item ID, field, rule, timestamp, and Notion page link.

If private data makes it past redaction, the standard remediation process is to edit or remove it in Notion and let syndication overwrite the snapshot and published exports. Sharing can be turned off where more immediate cut-off is required. Note that [Notion](https://www.notion.com/help/duplicate-delete-and-restore-content) retains page history and trash under its own rules.

## Sync

Each `PlanSync` run executes a two-stage pipeline (update snapshot from Notion, publish views to destinations) in one of three modes:

1. Republish: skips the Notion read and publishes views based on the existing snapshot

   This short-circuits the sync when changes are limited to internal plan configuration, such as `Plan.title`, [`defaults`](./model.md#defaults), and `display`.

2. Incremental sync: queries Notion for changes since `checkpoint` (`last_edited_time`), merges changes into the snapshot, then publishes

   This is suitable for source changes that can be cheaply and reliably queried as deltas.

3. Full read: pages through the Notion data source to refresh all active items and detect removals, updates the snapshot, then publishes

   This is the blunt hammer option, though note that it doesn't run the extra R2 housekeeping of [periodic reconciliation](#periodic-reconciliation).

If a broader trigger arrives while a run is already queued for a plan, `PlanSync` upgrades the pending mode monotonically (`republish` -> `incremental` -> `full`).

### Webhook triggers

The API worker receives Notion webhooks on `POST /webhooks/notion/{secret}` and verifies `X-Notion-Signature` as a `sha256=<hex>` HMAC-SHA256 over the raw request bytes using `verification_token`. It passes through only the event type and routing identifiers to `PlanSync` via its Durable Object binding (which schedules an alarm to rerun itself with a fresh subrequest budget off the request path) then returns either `200 OK` or an error to Notion. Limiting the webhook handler to signature verification and alarm scheduling should keep it well inside 10 ms of CPU time, and leaves the Durable Object to work in the background with alarm chaining to stay within per-invocation limits.

Webhook events are used as invalidation hints that a data source may have changed; each sync reads authoritative state from Notion to confirm. `PlanSync` finds every active plan targeting the incoming [`workspace_id`](https://developers.notion.com/reference/webhooks-events-delivery) and data source, and syncs each plan using its configured connection according to the event type:

| Event                                                               | Mode             | Rationale                                                                                                              |
| ------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `page.properties_updated`                                           | Incremental sync | Fires on page property edits (first edit is immediate while follow-ups aggregate over ~1 minute).                      |
| `data_source.content_updated`                                       | Full read        | Reports the affected/source `data_source` directly in `entity.id` when pages are added, removed, trashed, or restored. |
| `data_source.schema_updated`                                        | Full read        | Catches property renames, type changes, and `select` option modifications.                                             |
| `data_source.deleted`, `data_source.undeleted`, `data_source.moved` | Full read        | Signals that the configured data source itself was trashed, restored, or moved between databases.                      |
| `page.created`, `page.deleted`, `page.undeleted`, `page.moved`      | -                | Overlaps with `data_source.content_updated`. Revisit if that event proves unreliable in practice.                      |
| `page.content_updated`                                              | -                | Page bodies are currently out of scope.                                                                                |

For each matched plan, `PlanSync` records the webhook receipt timestamp in SQLite, sets a minimum debounce of `now + 60s` so multi-row editing bursts collapse into one snapshot write and publish pass, and schedules the Durable Object alarm for the next due plan. Syncs are serialised across plans, which helps to work within Notion rate limits. When a run is about to conclude, `PlanSync` checks whether a newer webhook receipt timestamp was recorded since the run `started`; if so, it leaves the plan queued and schedules a follow-up alarm rather than marking it idle.

Synchronisation has some edge cases that require deliberate handling:

- When a Durable Object alarm fails on an uncaught exception, it retries up to 6 times, and alarm scheduling includes backoff for transient failures. Alarm chaining logic must cap consecutive retries and abort if pagination or batch progress stalls (i.e. a cursor fails to advance), halting the run and emitting an [alert](#alerts) rather than looping indefinitely.
- When the integration is revoked or disconnected as a whole, API calls return `401` or token refresh returns `invalid_grant`. `PlanSync` marks the connection invalid, clears tokens, halts connected plans, and emits an [alert](#alerts) per [lifecycle](#lifecycle).
- When a database or data source is unshared or deleted, webhooks stop arriving and the next [periodic reconciliation](#periodic-reconciliation) query returns `404` (`object_not_found`). `PlanSync` pauses sync for the plan, preserves the last snapshot, and emits an alert.
- Public OAuth integrations are granted access to specific resources, and this grant may change over time. If an individual page is unshared, Notion omits it from data source queries. The next full read treats it as removed, subject to the [mass-deletion guard](#integrity).
- Notion aims for [at-most-once webhook delivery](https://developers.notion.com/reference/webhooks-events-delivery#delivery-retries). If webhook events are dropped or delivered out of order, [periodic reconciliation](#periodic-reconciliation) recovers the missed state.

The Notion `/v1/data_sources/{id}/query` endpoint returns up to `page_size: 100` children per request, so a full read of a plan (typically no more than hundreds of items) may be rather cheap and well within Cloudflare/Notion limits. If maintaining separate incremental and full-read paths proves unnecessarily complex in practice, webhook-triggered syncs could be simplified to full reads across the board.

### Periodic reconciliation

An hourly Cron Trigger syncs each active plan on a 24-hour target interval and logs an [alert](#alerts) if reconciliation is overdue. This forces a full read even if no webhooks have arrived. The usual [integrity checks](#integrity) combine with additional housekeeping in order to:

- Detect unshared or deleted data sources that stop emitting webhooks
- Recover from missed, dropped, or unroutable webhook events
- Backfill [normalisation](#normalisation) rule changes across plans that have not been edited recently
- Sweep private (`/spaces/{space-id}/plans/{plan-id}/media/`) and published (`/spaces/{space-slug}/plans/{plan-slug}/`) R2 prefixes to prune unreferenced objects that are no longer in use

  (R2 [`list()`](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) returns up to 1,000 keys per page, and `delete()` removes up to 1,000 keys per call.)

A connection-scoped reconciliation run uses the same logic but only refreshes active plans using a given connection.

### Integrity

`PlanSync` enforces safeguards before committing snapshots or propagating removals:

- [Full-read](#sync) diffing: `PlanSync` pages through the entire Notion data source to collect all active page IDs and diffs them against `Plan.items` in the saved snapshot. Items are only deleted based on a full read to minimise timing issues.
- Overlapping checkpoints: `PlanSync` records `started` before paging through Notion and advances the saved `checkpoint` to `started - 5 min` only after the private snapshot and all published views succeed, including across multi-alarm continuations. This provides leeway for edits made mid-sync or under clock skew to be re-fetched on the next run.
- Mass-deletion guard: if a full read would remove an unusually large portion of a plan (e.g. >10 items and >50% of saved items), `PlanSync` aborts the snapshot write, leaves existing snapshots and published views intact, pauses sync for the plan, and emits an [alert](#alerts).
- Schema validation: before overwriting the snapshot, `PlanSync` also checks that the required properties (`title` and `schedule`) are still present, so a broken Notion schema does not corrupt the snapshot.
- Deletion propagation: once accepted, deleted items are dropped from the snapshot and any covers no longer referenced by the snapshot are evicted from private R2. Full-file exports (`.ics` and `.md`) omit them on the next overwrite, while unreferenced cover copies in published R2 are deleted during the publish pass, with [periodic reconciliation](#periodic-reconciliation) sweeping any unreferenced objects from failed or interrupted runs. Stateful, incremental destinations (e.g. Google Calendar) keep deleted item IDs in a pending-deletion list in SQLite until they can confirm removal.

`PlanSync` serialises syncs per plan, preventing concurrent writes across both private and published R2. Conditional writes (`If-Match` / ETag) on the private R2 snapshot add a defensive guard on the read-modify-write step so a stale run fails and re-reads current state before publishing. Mirrored media assets are immutable per `content-digest`, and periodic reconciliation catches and overwrites any stale published exports.

### Notion API

`Notion-Version` is explicitly pinned so breaking changes can be reviewed and accounted for before upgrading to the latest version. Sync requests only list mapped properties as `filter_properties` to keep payloads smaller and avoid overfetching.

Free plans have a per-connection [rate limit](https://developers.notion.com/reference/request-limits) of 180 requests per minute along with a shared per-workspace budget. On `429` or `529` responses, `PlanSync` reschedules the Durable Object alarm to a floor of `Retry-After` with additive jitter.

Single-member Free plan workspaces created before 23 November 2026 are currently exempt from [workspace block limits](https://developers.notion.com/reference/workspace-block-limits.md). Because views render from Loaf's own `PlanItem` snapshot rather than Notion's schema, a plan can migrate off Notion (for example to `sync.manager: loaf`) without disrupting published views if those limits change.

### Page covers

[Notion page covers](https://developers.notion.com/reference/page#page-object-properties) are mirrored to private R2 at `/spaces/{space-id}/plans/{plan-id}/media/{content-digest}.{ext}` and recorded in `PlanItem.images` with `mime`, `role: cover`, and the upstream `source` key. The `.{ext}` in R2 keys and `shareOrigin` URLs is derived from `mime` via a safe-format allowlist and accommodates clients that rely on URL extensions over `Content-Type` or `Content-Disposition`. Views omit pending images without delaying publication. Changing or removing a cover invalidates the old reference and evicts the cached image once nothing in the snapshot continues to reference its `content-digest`.

Storing media flat under `/media/{content-digest}.{ext}` rather than against an item avoids exposing internal item IDs on `shareOrigin` URLs, accommodates plan-level media (e.g. for an index page or section overview), and enables plan-level deduplication. Because `PlanSync` already reads and writes `snapshot.json` in full, eviction can readily gather referenced `content-digest`s across the entire `Plan` snapshot (plan-level, section-level, and item-level fields) in memory without any additional complexity around reference counting.

Each `{content-digest}` follows the [`v01cd` content digest](../../architecture/identifiers.md#content-digest) format:

- Content hashing deduplicates identical images across a plan regardless of the original source.
- Keying the digest with `plan-id` (which remains private because `shareOrigin` addresses plans by `{plan-slug}`) keeps flat media paths unguessable so they can safely share the dedicated `media` token. Unlike an unkeyed hash, this format prevents an observer from correlating identical images across plans, or calculating a digest for an image locally and probing plans to see if they have the image.

To avoid re-downloading unchanged covers on every sync, `PlanSync` records a namespaced [source key](https://developers.notion.com/reference/file-object) in `PlanItem.images[].source` with visibility restricted to the `platform operator` [audience](./model.md#audiences):

- Notion-hosted file (uploaded via UI): `file.url` without its pre-signed query string
- File uploaded via the Notion API: `file_upload.id`
- External file: `external.url`

`PlanSync` compares the incoming source key against `PlanItem.images[].source` and enqueues new or changed covers in SQLite. Each [alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) invocation processes a batch of covers, hashing their contents and writing to R2. R2 writes count against the [internal service allowance](https://developers.cloudflare.com/workers/platform/limits/#subrequests), so a full batch of 40 cover images with 1 external `GET` per cover still leaves headroom below the 50 external subrequest limit. The batch ends early if URL redirects or retries would exhaust that budget. Progress is saved and remaining work scheduled for a subsequent invocation; due incremental syncs and periodic reconciliations take priority over image mirroring.

Image references in [share links](../../architecture/origins.md#shareorigin) require separate mirroring to published R2 and are served at `https://share.{domain}/spaces/{space-slug}/plans/{plan-slug}/{token}/media/{content-digest}.{ext}` using the dedicated `media` token for the plan.

## Publishing

### Share links

Each published format is served on [`shareOrigin`](../../architecture/origins.md#shareorigin) under its own token, alongside a separate per-plan `media` token for referenced assets:

- `https://share.{domain}/spaces/{space-slug}/plans/{plan-slug}/{token}/plan.ics`
- `https://share.{domain}/spaces/{space-slug}/plans/{plan-slug}/{token}/plan.md`
- `https://share.{domain}/spaces/{space-slug}/plans/{plan-slug}/{token}/media/{content-digest}.{ext}`

Links may be shared privately or through the [web app](web.md). Because calendar clients fetch `.ics` feeds without signing in, anyone who saved the URL can continue reading it even if they are removed from the space.

Share links can be rotated on demand via [`ctrlOrigin`](../../architecture/origins.md#ctrlorigin) for a single slot (`ics`, `md`, or `media`), a set of slots, a plan, or all plans. Rotation replaces the encrypted token in SQLite, writes the slot's objects under the new `/{token}/` prefix by re-rendering documents from `snapshot.json` or copying mirrored covers from `Private` R2, then deletes the old keys. Old URLs return `404` with no redirect once the short edge cache TTL expires. Calendar event UIDs are left intact so subscribers can simply resubscribe to the new `.ics` URL. Rotating `.md` does not inherently rotate `media`, as other outputs like a Google Doc mirror may reference the same content-addressed media, though operators may choose to rotate `media` at the same time and republish all referencing formats.

Revoking a slot deletes the corresponding R2 objects; access ceases once the edge cache TTL expires.

### Markdown

Each plan publishes one `.md` file sorted by date and time, with a `Last synced` timestamp.

### Gemini

Gemini can be supplied an external URL, but it defaults to taking a one-off snapshot rather than periodically refreshing the source. A mirror in Google Drive should support direct, up-to-date querying from the Gemini app or Google Search (AI Mode) without requiring use of [Notebooks](https://support.google.com/gemininotebook/answer/16215270?hl=en) or custom skills.

The mirrored `.md` file is updated in place via `files.update` using a fixed Drive file ID to preserve permissions and references; uploads are skipped if only the sync timestamp has changed. In-place updates retain [Drive file revisions](https://developers.google.com/workspace/drive/api/guides/manage-revisions); old revisions should be pruned to match our [data retention approach](#retention). If Gemini / Personal Intelligence does not reliably pick up the `.md` file, the output could be changed to a Google Doc.

For a personal `@gmail.com` account, either store an OAuth 2.0 user refresh token as a worker secret on `PlanSync` or create the file manually and grant [Editor](https://developers.google.com/workspace/drive/api/guides/ref-roles#role-correlation) access to a service account.

### Siri

Siri AI does not subscribe to external URLs (e.g. the `.md` share link) or index Google Drive files directly. Plan data could be surfaced via:

- Apple Calendar events from the `.ics` feed
- A shared Apple Note (analogous to the Google Drive mirror and compatible with `View and Download Only` permissions)
- Client-side Shortcuts automation (e.g. periodically sync `.md` to iCloud Drive)

### Calendars

Each plan has a standard `.ics` feed of events with RFC 5545-compliant:

- `UID`s, stably derived from `PlanItem.id`
- `SEQUENCE`s, auto-incrementing on material edits
- `TZID`s, backed by calendar-level `VTIMEZONE` definitions, including separate `DTSTART` and `DTEND` `TZID`s when an item has distinct `origin` and `destination` time zones

Updates can be reflected on the `.ics` feed within minutes (accounting for sync scheduling and edge caching) but are often held back in practice by client scheduling:

- Apple Calendar has a configurable fetch schedule on iOS/iPadOS and supports manual refresh, making the `.ics` feed practical on its own.
- Google Calendar offers no refresh interval guarantees nor manual refresh for subscribed URLs, so updates can take more than 24 hours to propagate.
- Outlook.com refreshes subscribed feeds automatically, but with a caveat that it [can sometimes take more than 24 hours](https://support.microsoft.com/en-us/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web).

Each plan can also push changes via API to work around the `.ics` limitations in Google Calendar. Deltas are calculated then published via [batch requests](https://developers.google.com/workspace/calendar/api/guides/batch). Event IDs are stably derived from `PlanItem.id` and encoded in lowercase `base32hex`. The calendar is [shared](https://support.google.com/calendar/answer/37082) as read only (`See event details`).

Calendar views prefix `triage` and `could` item titles with `[TBD] ` and `[Optional] ` respectively, and always exclude items with a `wont` status.

### Maps

Google My Maps and lists in Google Maps have no write API as of writing. A future extension could generate `.kml`/`.kmz` files grouped by section, category, and/or status for manually import into My Maps.

Map views may also be built in to the [web app](web.md).
