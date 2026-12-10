# Contributing to quillpath

Thank you for helping. Bug reports, fixes, docs and small focused features are all welcome.

## Before you start

- **Security issues:** never in a public issue. Follow [SECURITY.md](SECURITY.md).
- **Bigger changes:** open an issue first and say what you want to change and why. Check
  [docs/DECISIONS.md](docs/DECISIONS.md): a decision recorded there is not reopened silently.
- **Out of scope here:**
  - billing and plan limits (the hosted service adds those through extensions; self-hosted
    stays unlimited);
  - code that belongs to the baseworks realm services: sign-in, organizations, API keys, the
    contact directory.

## Set up

Node 24 and pnpm 10:

```
pnpm install
pnpm dev:live     # api on :4872 and app on :4871, local dev identity, no sign-in
```

See [README.md](README.md) and [AGENTS.md](AGENTS.md) for the layout and the house rules.
AGENTS.md is written for people and coding agents alike.

## Making a change

1. Branch from `main`. Keep one change per pull request.
2. Add or update tests next to the code you change. Every query must stay scoped to one
   organization: `packages/db/src/leak.test.ts` checks it.
3. Before you push, all three must pass:
   ```
   pnpm typecheck
   pnpm lint
   pnpm test
   ```
4. Update the docs that describe what you changed: the API reference, the self-host guide, the
   decisions log for a new decision.
5. Open the pull request with what changed, why, and how you checked it.

Commits and docs are written in plain English. Short sentences, no marketing words.

## License

By contributing you agree that your contribution is licensed under the
[Apache License 2.0](LICENSE), the license of this repository.
