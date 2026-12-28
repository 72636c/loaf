# Storage

## Selection

- R2: blobs and pre-rendered artefacts (mirrored media, `.ics`/`.md` exports) that benefit from cheap storage and direct streaming.
- Durable Object SQLite: small, strongly consistent operational state owned by a single worker (configuration, debounce timers, sync tracking).
- D1: ~~relational data queried across workers (users, groups, memberships, permissions)~~ not needed yet.
- Workers KV: ~~high-read, low-write, eventually consistent edge lookups or caches~~ not needed yet.

## R2

R2 buckets are fronted by worker bindings or a custom domain so that access controls, caching, and Cloudflare WAF apply. The buckets disable `r2.dev` and omit CORS rules.

Distinct trust boundaries use separate buckets. Workers access buckets through bindings, while tools that depend on the S3-compatible API (e.g. Pulumi) use bucket-scoped least-privilege tokens.

Lifecycle rules abort stale multipart uploads and expire time-bounded records. R2 provides no object versioning or point-in-time rollback. Bucket lock rules help to protect authoritative or hard-to-rebuild data (e.g. direct uploads, infrastructure state); Pulumi overwrites state files in place so lock rules are limited to its append-only paths (e.g. `.pulumi/backups/`, `.pulumi/history/`).
