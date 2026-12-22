# Contributing

## Prerequisites

- `gh`
- `mise`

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
