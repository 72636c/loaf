# Model

## `Plan`

A `Plan` comprises `PlanItem`s alongside `defaults`, `display`, and `sections` metadata. Views select specific `PlanItem` fields and resolve them against `defaults` on demand.

```yaml
name: string

defaults:
  timezone:
    - value: Australia/Melbourne
    - span: [2000-01-01, 2000-01-03]
      value: Asia/Singapore
  attendees:
    - value: [user.loaf.v1.alice, user.loaf.v1.bob]
    - span: [2000-01-02, 2000-01-03]
      value: [user.loaf.v1.charlie]

display:
  cost:
    default: tier | amount
  sections:
    label: string

sections:
  - id: string
    name: string
    order: 0

items: [] # PlanItem[]
```
