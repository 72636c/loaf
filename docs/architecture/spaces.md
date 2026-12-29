# Spaces

A `Space` is a tenancy and collaboration boundary in Loaf. Features such as [Plans](../features/plans/index.md) scope their resources to a space.

```mermaid
erDiagram
  User |o--o{ Member : "claims"
  Space ||--|{ Member : "includes"
```

## Model

`id` and [`slug`](./identifiers.md#slug) are stable identifiers. `slug` is globally unique and is used to namespace resources in places like [share links](./origins.md#shareorigin).

```yaml
id: 00000000-0000-0000-0000-000000000000
slug: string
title: string
version: 1

members:
  - # claimed member
    id: 00000000-0000-0000-0000-000000000001
    userId: 00000000-0000-0000-0000-000000000002
    name: null | string # optional space-specific display name
    role: member | organiser

  - # unclaimed member
    id: 00000000-0000-0000-0000-000000000005
    userId: null
    name: string # mandatory space-specific display name
    role: null

identities: # space-scoped external identity mapping
  notion:
    00000000-0000-0000-0000-000000000003: # notionWorkspaceId
      00000000-0000-0000-0000-000000000004: 00000000-0000-0000-0000-000000000001 # notionUserId: memberId
      00000000-0000-0000-0000-000000000007: 00000000-0000-0000-0000-000000000005
```

## Members

Features reference `memberId` rather than `userId` for space-scoped participation (such as [plan item attendees](../features/plans/model.md#planitem)). Separating `Member` from `User` lets a space include unregistered participants without having to rewrite scattered references if they later join the space.

- Roles are scoped to the space: `organiser` manages space membership, feature configuration, and external identities and connections, while `member` has signed-in access to space features.
- An unclaimed `Member` requires a `name` and has no `role` or `userId`.
- A claimed `Member` may have a space-specific display `name`, e.g. to disambiguate two _Johns_ in the space..
- An organiser can invite an unclaimed `Member` to join the space by generating a single-use, expiring claim link bound to a `memberId`. When the invitee registers or signs in, their verified `userId` is bound to the existing `memberId`.

## External identities

Organiser-managed `identities` map external service identifiers (e.g. Notion user IDs keyed by Notion workspace ID) to a `memberId` within a space.

- Mapping is space-scoped so an organiser in one space cannot affect external identity links for another space.
- External identity mapping never grants space membership, roles, or feature access by itself.
