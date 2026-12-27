# Syndication

Syndication sources a plan from Notion, normalises it to a JSON snapshot in R2, then publishes Google Calendar events, an `.ics` feed, and a Markdown file. In this document, _syndication_ refers to the read-only publication capability overall, while _sync_ refers to the runs and state that keep published views up to date.

- A connection represents an organiser's authorisation to an external workspace. Multiple plans can use the same connection.
- A plan encapsulates an ETL process: `sources`, transformation configuration, and publication destinations. Each source identifies what to read, which connection to use, and an explicit field `mapping`.

## Architecture

```mermaid
flowchart TB
  Notion@{ shape: cloud, label: "Notion" } -->|webhooks| Api
  Google@{ shape: cloud, label: "Google Calendar" }
  LinkHolder@{ shape: terminal, label: "link holder" } -.-|"provide share link with token<br>▽"| Share

  subgraph CF["Cloudflare"]
    Api@{ shape: process, label: "api.<br><small>Worker</small>" } -->|incremental sync| PlanSync
    Cron@{ shape: event, label: "hourly run<br><small>Cron Trigger</small>" } -->|periodic reconciliation| PlanSync

    subgraph PlanSync["plan sync<br><small>Durable Object</small>"]
      PlanSyncLogic@{ shape: process, label: "application logic" } -->|"config, debounce,<br>deletions, sync state"| SQLite@{ shape: database, label: "SQLite" }
    end

    PlanSync -->|".md, .ics<br>+ token metadata"| PubR2@{ shape: bucket, label: "published<br><small>R2</small>" }
    PlanSync -->|plan snapshots,<br>media caches| PrivR2@{ shape: bucket, label: "private<br><small>R2</small>" }
    PlanSync -->|stale syncs,<br>redaction alerts| Issues@{ shape: cloud, label: "Workers Issues" }
    Share@{ shape: process, label: "share.<br><small>Worker</small>" } -..-|"validate & stream resource<br>▽"| PubR2
  end

  Notion -.-|"△<br>query data sources,<br>media, pages"| PlanSync
  PlanSync -->|events| Google
```

## Share links
