# Contributing

## Prerequisites

- `gh`
- `mise`
- [`op`](https://www.1password.dev/cli) with [app integration](https://developer.1password.com/docs/cli/app-integration/) for [runbooks](docs/runbooks) that create or read deployment secrets

## Installation

```console
gh extension install github/gh-actions-lock

mise install
mise run install
```

## Development

```console
mise run fix

# Verify code and configuration
mise run check
mise run test

# Manage mise tool changes
mise lock
mise lock --check

# Manage GitHub action changes
gh actions-lock
gh actions-lock --verify
```
