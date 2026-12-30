# Model

Plans belong to a [`Space`](../../architecture/spaces.md) and reference space [`Member`](../../architecture/spaces.md#members)s.

```mermaid
erDiagram
  User |o--o{ Member : "claims"
  User ||--o{ Connection : "owns"
  Space ||--|{ Member : "includes"
  Space ||--o{ Plan : "owns"
  Connection |o--o{ Plan : "syncs"
  Plan ||--o{ PlanItem : "contains"
  PlanItem }o--o{ Member : "attended by"
```

## `Plan`

A `Plan` comprises `PlanItem`s alongside `defaults`, `display`, `sections`, `source`, and `sync` metadata. Views select specific `PlanItem` fields and resolve them against `defaults` on demand.

`id` and [`slug`](../../architecture/identifiers.md#slug) are stable identifiers. `slug` is unique within its [`Space`](../../architecture/spaces.md) and is used to namespace resources in places like [share links](../../architecture/origins.md#shareorigin).

```yaml
id: 00000000-0000-0000-0000-000000000010
slug: string
title: string
version: 1

spaceId: 00000000-0000-0000-0000-000000000000

defaults:
  attendees:
    base:
      - 00000000-0000-0000-0000-000000000011
      - 00000000-0000-0000-0000-000000000012
    overrides:
      - value:
          - 00000000-0000-0000-0000-000000000013
        start: 2000-01-02
        end: 2000-01-03
  timezone:
    base: Australia/Melbourne # IANA
    overrides:
      - value: Asia/Singapore
        start: 2000-01-01
        end: 2000-01-03

display:
  sections:
    label: string

sections:
  - id: string
    title: string
    description: null | string

source:
  ref: prod.plan.notion.v1.0000000
  url: null | string

sync:
  completed: null | RFC 9557 date-time
  manager: loaf | notion

items: [] # PlanItem[]
```

### Defaults

`PlanItem` stores only explicit `attendees` and `timezone` values. Views resolve `defaults` on the fly, which allows them to be regenerated for changed `defaults` without a full resync from source.

Each entry specifies a `base` default that applies across the board, along with optional `overrides` for inclusive date-time ranges. When multiple overrides match, the last matching override wins.

- An item without explicit `attendees` inherits `defaults.attendees`.
- An item without a probable time zone (e.g. date-only schedule, no canonical location coordinates) inherits `defaults.timezone`.

## `PlanItem`

A `PlanItem` has some fields that support differing data depths depending on what the source provides:

- `images` records each asset's `id` (a [content digest](../../architecture/identifiers.md#content-digest)), IANA `mime` type, optional `role` (e.g. `cover`), and optional upstream `source` key (used by sync to detect unchanged remote assets and avoid redundant fetches). `mime` is stored as the source of truth from which canonical `.{ext}`s can be derived. R2 keys and URLs retain extensions for clients that rely on them over `Content-Type` or `Content-Disposition`.
- `locations` can hold plain-text labels, or structured data with coordinates.
- `reservation.confirmed` can hold a boolean, or an RFC 9557 date or timestamp if the source denotes _when_ the reservation was confirmed.

`availability.hours` stores local opening hours without a time zone; views interpret them in the item's resolved time zone. Each entry's `provenance` records the date range those hours were confirmed for, so views can tell whether they cover `schedule` or are extrapolated from other dates.

```yaml
id: item-uuid

# Item-centric information

title: string
summary: null | string
details: null | string

localisations:
  en-SG:
    title: string

availability:
  hours:
    - days: null | [mon | tue | wed | thu | fri | sat | sun]
      effective: # for opening hours over specific date periods
        start: RFC 9557 full-date
        end: RFC 9557 full-date
      start: RFC 9557 partial-time # normalised to seconds
      end: RFC 9557 partial-time # normalised to seconds
      provenance:
        start: RFC 9557 date-time
        end: RFC 9557 date-time
  days: null | [mon | tue | wed | thu | fri | sat | sun]
  dates:
    - start: RFC 9557 full-date
      end: null | RFC 9557 full-date
      state: open | closed
images:
  - id: string
    mime: string
    role: null | cover
    source: null | string
links:
  - uri: string
locations: # locations[0] is the assumed main location
  - name: string
    address: null | string
    coordinates:
      latitude: number
      longitude: number
    timezone: null | IANA time zone
    role: null | origin | destination
price:
  tier: null | string
timezone: null | IANA time zone

# Plan-centric information

attendees: null | [member-uuid]
categories: [string]
schedule:
  start: RFC 9557 full-date | date-time
  end: null | RFC 9557 full-date | date-time
sections: [section-id]
status: null | triage | must | should | could | wont

reservation:
  instructions: null | string
  links:
    - uri: string
  window:
    start: RFC 9557 full-date | date-time
    end: null | RFC 9557 full-date | date-time
  confirmed: boolean | RFC 9557 full-date | date-time
  details: null | string
  paid: boolean

# Metadata

source:
  ref: prod.item.notion.v1.0000000
  updated: null | RFC 9557 date-time
  url: null | string

sync:
  manager: notion | loaf
```

## Audiences

Each `PlanItem` property is mapped to a fixed visibility tier:

| Audience          | Auth                                                           | Examples                           |
| ----------------- | -------------------------------------------------------------- | ---------------------------------- |
| Platform operator | [`ctrlOrigin`](../../architecture/origins.md#ctrlorigin)       | `images[].source`                  |
| Organiser         | [`webOrigin`](../../architecture/origins.md#weborigin) sign-in |                                    |
| Member            | `webOrigin` sign-in                                            | `attendees`, `reservation.details` |
| Link-holder       | Share link URL                                                 | `schedule`, `summary`, `title`     |

Each view selects only the fields it needs from those permitted for its target audience.
