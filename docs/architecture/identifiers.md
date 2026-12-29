# Identifiers

## Entity identifier

An internal component should generate a primary identifier (`eid`) for each entity it stores, as a UUID or comparable format. It may project an `eid` into [entity reference](#entity-reference) form at boundaries where a self-describing reference is appropriate.

## Entity reference

Entity references (`eref`s) provide stable addressing for mirrored and native entities. They are rendered in a period-delimited 5-ary format (e.g. `prod.plan.loaf.v1.0000000`):

| `environment`      | `entity`      | `source`             | `format`       | `key`             |
| ------------------ | ------------- | -------------------- | -------------- | ----------------- |
| `prod`             | `plan`        | `loaf`               | `v1`           | `0000000`         |
| isolation boundary | domain entity | addressing authority | packing format | packed identifier |

- `environment` is drawn from a small, closed set (e.g. `prod`, `test`), allowing a future breaking change to the outer grammar to introduce a distinct leading prefix like `v2.` without collisions.
- `format` is scoped to `source` and defines what `key` represents and how it is packed (e.g. `plan.notion.v1` may pack a workspace UUID and data source UUID together). Formats may coexist in parallel during migrations or when a source supports multiple addressing methods.
- `key` is encoded in lowercase RFC 4648 `base32hex` (`[0-9a-v]`) with elided padding. This standardised power-of-two encoding preserves leading zero bytes and maintains lexicographic sort order. A checksum is omitted because entity references are produced and consumed primarily by software. Key matter must not contain enumerable or sensitive data given the current specification does not feature encryption.

Currently, entity references must be generated in lowercase with Base36 (`[0-9a-z]`) components. Viewers should not depend on this exact character set as more printable ASCII characters may be added later.

Multiple references may end up routing to the same underlying entity; they are unique but they are not guaranteed to be canonical. For example, a plan may shift from being Notion-owned to Loaf-owned over its lifetime.

## Share token

Share links provide anonymous access on [`shareOrigin`](./origins.md#shareorigin). Each link carries a random `token` encoded with [Bech32m](https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki) to produce a lowercase, human-typable, URL-safe 64-character string (e.g. `v01sh1qq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qqqqqqqq-qq0sf834`):

| `hrp`            | `separator` | `data`                                                 | `checksum`           |
| ---------------- | ----------- | ------------------------------------------------------ | -------------------- |
| `v01sh`          | `1`         | `qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq` | `0sf834`             |
| versioned prefix | fixed `1`   | 256-bit payload (52 5-bit characters)                  | 6-character checksum |

- `hrp` includes a zero-padded two-digit version number (`v01`–`v99`), keeping tokens self-describing and allowing future versions to coexist on the same route.
- `data` is 256 bits of entropy (e.g. generated from `node:crypto.randomBytes`).
- `checksum` catches transcription errors before hitting storage.

A distinct token is issued for each `(resource, format)` pair. Tokens are isolated per format so that rotating a leaked `.md` link does not force calendar clients to resubscribe to the corresponding `.ics`, and vice versa.

Share tokens should be treated as bearer secrets and should never be logged.

## Slug

Slugs are human-readable, stable identifiers used in URLs (such as [`shareOrigin`](./origins.md#shareorigin) paths) and downloaded filenames to provide continuity through changes to the name or title of an entity.

A slug uses lowercase Base36 (`[0-9a-z]`) segments separated by single hyphens (`^[0-9a-z]+(?:-[0-9a-z]+)*$`), with no leading, trailing, or consecutive hyphens.
