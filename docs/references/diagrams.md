# Diagrams

## Layout

- Use Mermaid code blocks rendered by GitHub and VS Code Markdown preview.
- Use `flowchart`s for architecture diagrams.
- Prefer `flowchart TB` and the default `dagre` layout engine when working with nested subgraphs. In `flowchart LR`, `dagre` packs nested subgraphs flush against the parent subgraph's top border and clips the parent heading, while `layout: elk` stretches layouts too wide (`LR`) or too tall (`TB`) and ignores `direction` overrides inside nested subgraphs.
- Prefer attaching external edges to a subgraph boundary rather than its inner nodes. Mixing subgraph-level and inner-node edges causes `dagre` to stack the subgraph vertically and can cramp edge labels on the subgraph border.

## Nodes

- Use Mermaid's named shape syntax (`id@{ shape: ..., label: "..." }`) with semantic shape names to visually differentiate components without relying on custom CSS or colour palettes:

  | Kind               | `shape`    | Examples                                |
  | ------------------ | ---------- | --------------------------------------- |
  | Compute            | `process`  | Durable Object, Worker                  |
  | Structured storage | `database` | SQLite, Workers KV                      |
  | Object storage     | `bucket`   | R2                                      |
  | Managed service    | `cloud`    | Google Calendar, Notion, Workers Issues |
  | Event              | `event`    | Cron Triggers                           |
  | Human actor        | `person`   | Member, operator                        |
  | Web client         | `browser`  | PWA                                     |
  | Generic client     | `terminal` | Calendar client                         |

- Declare sibling nodes in left-to-right order to minimise edge crossings.

## Edges

- Use solid directed edges (`-->`) for events, mutations, triggers, and writes.
- Use undirected dashed edges (`-.-`) for read-only paths.

  This avoids cycles in `dagre` and the accompanying layout headers when a component has both read & write interactions.
  Place a hollow triangle (`△▽◁▷`) on its own line in the label to manually indicate direction:

  ```mermaid
  flowchart TB
  Target -.- |"△<br>read up"| Caller
  Caller -.- |"read down<br>▽"| Target
  ```

- Lengthen individual edges (`--->`, `-..-`) when aligning related components onto the same rank.

## Labels

- Keep labels concise and wrap longer labels explicitly with `<br>` so `dagre` does not unnecessarily widen the graph.
- When an entity has both a role and an underlying technology, put the role on the first line and the technology on a second line in `<small>` (e.g. `@{ shape: bucket, label: "blobby<br><small>R2</small>" }`).
- Quote labels containing `<br>`, directional glyphs, or punctuation.
