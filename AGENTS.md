# Agents

## Communication

- Keep replies concise and scannable; lead with the answer or recommendation and omit unnecessary elaboration.
- During document or design reviews, respond to quoted feedback with brief clarifications and concrete suggested tweaks, waiting for confirmation before editing unless asked to apply changes directly.

## Writing style

- Write in natural Australian English with a measured, slightly formal engineering register. Avoid contractions, colloquialisms, corporate filler, stock phrases, repetitive contrast constructions, choppy prose, and bold-label bullet lists.
- Avoid rebutting assumptions the reader has not made. Omit caveats such as "X is not evidence of Y" when the preceding text already states what needs to be proven.
- Turn the relevant words in a sentence into a link rather than adding standalone signposting sentences such as "[X](#) explains Y" or "See [X](#) for details".
- Write for an engineering reader. Omit contrived examples and textbook definitions of obvious terms, and keep explanations of unfamiliar terms brief.
- Preserve technical terms where they add precision. Use exact identifiers directly in prose where they read naturally, as in "`devEngines.runtime` in `package.json`" or "the `fetch`ed response", rather than pairing a generic term with parenthetical qualifiers.
- Be concise, but retain context, caveats, and distinctions that affect understanding or decision making. Prefer measured claims, like "reduces the likelihood of X", over absolutes that the system does not guarantee.
- State defaults and rules directly. Omit speculative exceptions (such as "if X ever..." or "unless needed, in which case..."), filler qualifiers like "where applicable", and negative restatements of what already falls outside of a rule's scope.
- Describe the system with declarative prose; save imperatives for actual rules, warnings, or runbook steps. Use the passive voice where the action matters more than the actor, rather than personifying workflows or configuration.
- State which component does what. Mark what is proposed, optional, or undecided inline, as in "the proposed layout", rather than with disclaimers about the document's status, such as "this records the intended approach".
- Report your own work in the first person, and frame anything left undone by where it leaves things, as in "I've run the checks and left the change ready to commit", rather than leaving yourself out or only stating what you didn't do, such as "No files changed" or "I haven't committed the change". Name any gap that carries risk alongside the step that closes it, as in "I haven't tested this against a real vault, so start with a dry run".
- Use phrases like "for example" and "that is" where they read naturally; "e.g." and "i.e." are also acceptable.
- Use placeholders and fictitious data in examples, ideally obvious ones like Acme Corporation, `example` domains, and nil values.
- Follow the [diagram conventions](docs/references/diagrams.md) when authoring or updating Mermaid diagrams.

## Analysis & design

- Clarify the "why" and "what" before overfitting to an initial motivating example.
- Start small with generalised logic; suggest a setting or override only if we clearly understand what needs to vary and why.
- Explain a decision through its underlying intent or trade-offs rather than incidental examples or consequences.
- When a decision changes, revise dependent examples, schemata, and terminology.

## Tooling & verification

- Refer to [CONTRIBUTING.md](CONTRIBUTING.md) for installation and development commands.
- Before adding new kinds of code or configuration, look for ways to automate their verification, then add suitable `check`s and `test`s to `mise.toml`.
- Manage tooling with `mise.toml` and `package.json`.
- Consider mise's [safe mode](https://mise.jdx.dev/security.html#safe-mode) (`MISE_SAFE=1`), [paranoid mode](https://mise.jdx.dev/paranoid.html) (`MISE_PARANOID=1`), and limited [sandbox](https://mise.jdx.dev/sandboxing.html) when exploring a new tool and deciding whether to trust it.
- Review verification failures and surface blockers before pursuing workarounds.
- Do not bypass lockfiles, weaken verification, download disposable binaries, or execute unpinned `npx`/`pnpm dlx`/`uvx`.
- Do not install global tooling or modify global settings.

## Code

### TypeScript

- Prefer arrow function expressions.
- Target `devEngines.runtime` in `package.json`: use ESM, native type stripping, and modern `node:` and web APIs (e.g. `fs.glob`, `import.meta.dirname`, `Promise.try`, `RegExp.escape`, `Temporal`, `URLPattern`) over legacy workarounds.
