# Identifiers

## Content digest

Content digests provide immutable, content-addressed handles for external-facing blobs, such as media served on [`shareOrigin`](./origins.md#shareorigin). Each digest reuses the same 64-character [Bech32m](https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki) framing as [share tokens](#share-token) (e.g. `v01cd1qq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqk664gy`):

| `hrp`            | `separator` | `data`                                                 | `checksum`           |
| ---------------- | ----------- | ------------------------------------------------------ | -------------------- |
| `v01cd`          | `1`         | `qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq` | `k664gy`             |
| versioned prefix | fixed `1`   | 256-bit truncated digest (52 5-bit characters)         | 6-character checksum |

- `hrp` uses a zero-padded two-digit version number (`v01`–`v99`) so future hashing schemes can coexist in storage and migrate lazily.
- `data` is the first 256 bits of `HMAC-SHA-512` over `'v01cd:' + assetBytes`, keyed by the [`eid`](#entity-identifier) of the owning resource (e.g. `plan-id`). Prepending `'v01cd:'` provides cryptographic domain separation if the entity identifier is reused as an HMAC key for another derivation. Truncating to 256 bits (implementing `HMAC-SHA-512-256`, not `HMAC-SHA-512/256`) fits within the Bech32m 90-character limit while retaining 128-bit collision resistance and 256-bit preimage resistance. (Internal-only digests that are not exposed in URLs need not follow this pattern and can retain the full 512-bit `HMAC-SHA-512`.)
- `checksum` catches corrupted paths when validated by workers or tools (such as private media routes on [`webOrigin`](./origins.md#weborigin)); direct R2 serving on `shareOrigin` does not verify it at the edge.

Content digests do not strict require features such as a checksum given they are generated and consumed by software, but they reuse the share token format for symmetry and shared encoding tooling.

## Entity identifier

An internal component should generate a primary identifier (`eid`) for each entity it stores, as a UUID or comparable format. It may project an `eid` into [entity reference](#entity-reference) form at boundaries where a self-describing reference is appropriate.

Entities that require a human-readable identifier should additionally have a [slug](#slug).

## Entity reference

Entity references (`eref`s) provide stable addressing for mirrored and native entities. They are rendered in a period-delimited 5-ary format (e.g. `prd.plan.loaf.v1.0000000`):

| `env`              | `entity`      | `source`             | `format`       | `key`             |
| ------------------ | ------------- | -------------------- | -------------- | ----------------- |
| `prd`              | `plan`        | `loaf`               | `v1`           | `0000000`         |
| isolation boundary | domain entity | addressing authority | packing format | packed identifier |

- `env` is drawn from a small, closed set (`prd` for production, `stg` for staging), allowing a future breaking change to the outer grammar to introduce a distinct leading prefix like `v2.` without collisions.
- `format` is scoped to `source` and defines what `key` represents and how it is packed (e.g. `plan.notion.v1` may pack a workspace UUID and data source UUID together). Formats may coexist in parallel during migrations or when a source supports multiple addressing methods.
- `key` is encoded in lowercase RFC 4648 `base32hex` (`[0-9a-v]`) with elided padding. This standardised power-of-two encoding preserves leading zero bytes and maintains lexicographic sort order. A checksum is omitted because entity references are produced and consumed primarily by software. Key matter must not contain enumerable or sensitive data given the current specification does not feature encryption.

Currently, entity references must be generated in lowercase with Base36 (`[0-9a-z]`) components. Viewers should not depend on this exact character set as more printable ASCII characters may be added later.

Multiple references may end up routing to the same underlying entity; they are unique but they are not guaranteed to be canonical. For example, a plan may shift from being Notion-owned to Loaf-owned over its lifetime.

## Share token

Share links provide anonymous access on [`shareOrigin`](./origins.md#shareorigin). Each link carries a random `token` encoded with [Bech32m](https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki) to produce a lowercase, human-typable, URL-safe 64-character string (e.g. `v01st1qq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qq6tvs4u`):

| `hrp`            | `separator` | `data`                                                 | `checksum`           |
| ---------------- | ----------- | ------------------------------------------------------ | -------------------- |
| `v01st`          | `1`         | `qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq` | `6tvs4u`             |
| versioned prefix | fixed `1`   | 256-bit payload (52 5-bit characters)                  | 6-character checksum |

- `hrp` includes a zero-padded two-digit version number (`v01`–`v99`), keeping tokens self-describing and allowing future versions to coexist on the same route.
- `data` is 256 bits of entropy (e.g. generated from `crypto.getRandomValues`).
- `checksum` catches transcription errors when tokens are entered or verified by tools and workers; direct R2 serving on `shareOrigin` does not verify it at the edge.

A distinct token is issued for each published format under `/spaces/{space-slug}/{feature}/{slug}/{token}/` (e.g. a plan `ics` or `md` slot) so that rotating a leaked `.md` link does not force calendar clients to resubscribe to the corresponding `.ics` and vice versa.

Referenced media assets use a separate `media` token scoped to `/spaces/{space-slug}/{feature}/{slug}/{token}/media/` instead of reusing a document's token, allowing multiple formats (e.g. `.md` and a Google Doc mirror) to reference the same content-addressed media. The `media` token can be shared across assets under the same prefix that have unguessable paths (i.e. opaque identifiers or keyed [content digests](#content-digest)).

Rotating a document token does not inherently rotate its referenced `media`, but if full revocation is required, operators or workflows can opt to rotate the `media` token at the same time and republish all referencing formats.

Share tokens should be treated as bearer secrets and excluded from application logs.

## Slug

Slugs are human-readable, stable identifiers used in URLs (such as [`shareOrigin`](./origins.md#shareorigin) paths) and downloaded filenames to provide continuity through changes to the name or title of an entity.

Slugs are 4–32 characters long and comprise lowercase Base36 (`[0-9a-z]`) segments separated by single hyphens (`^[0-9a-z]+(?:-[0-9a-z]+)*$`), with no leading, trailing, or consecutive hyphens. The upper bound may be raised to at most 63 characters in future, in accordance with the [RFC 1035](https://datatracker.ietf.org/doc/html/rfc1035#section-2.3.4) DNS label limit, to guarantee forward compatibility with prospective subdomain use.
