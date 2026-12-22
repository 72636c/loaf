# Agents

## Writing style

- Write in direct, natural Australian English. Avoid corporate filler, stock phrases, repetitive contrast constructions, choppy prose, and bold-label bullet lists.
- Write for an engineering reader. Omit contrived examples and textbook definitions of obvious terms, and keep explanations of unfamiliar terms brief.
- Preserve technical terms where they add precision, as with API names and identifiers.
- Be concise, but retain context, caveats, and distinctions that affect understanding or decision making.
- Describe the system with declarative prose and active voice; save imperatives for actual rules, warnings, or runbook steps.
- State which component does what. Mark what is proposed, optional, or undecided inline, as in "the proposed layout", rather than with disclaimers about the document's status, such as "this records the intended approach".
- Use phrases like "for example" and "that is" where they read naturally; "e.g." and "i.e." are also acceptable.
- Use placeholders and fictitious data in examples.

## Analysis & design

- Clarify the "why" and "what" before overfitting to an initial motivating example.
- Start small with generalised logic; suggest a setting or override only if we clearly understand what needs to vary and why.
- When a decision changes, revise dependent examples, schemata, and terminology.

## Tooling & verification

- Refer to [CONTRIBUTING.md](CONTRIBUTING.md) for installation and development commands.
- Before adding new kinds of code or configuration, look for ways to automate their verification, then add suitable `check`s and `test`s to `mise.toml`.
- Manage tooling with `mise.toml` and `package.json`.
- Review verification failures and surface blockers before pursuing workarounds.
- Do not bypass lockfiles, weaken verification, download disposable binaries, or execute unpinned `npx`/`pnpm dlx`/`uvx`.
- Do not install global tooling or modify global settings.
