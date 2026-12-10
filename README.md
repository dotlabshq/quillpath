# quillpath

quillpath answers one question for every piece of client work: **whose turn is it?**

A CRM for small service businesses. Each deal sits in one of three piles: Mine (we act),
Theirs (the client acts) or Done. It has an owner on the team, a next step and a timeline. The
same records are open to your own AI through a REST API, webhooks and an MCP server: Claude, or
any MCP client, can read the desk, log contact, move the ball and schedule meetings. quillpath
runs no AI on your data itself.

- **Hosted:** [quillpath.app](https://quillpath.app), with a free plan.
- **Self-hosted:** this repository, free and unlimited (Apache-2.0).

## Run it yourself

You need Docker with Compose.

```
git clone https://github.com/dotlabshq/quillpath
cd quillpath/selfhost
./secrets.sh                  # writes .env with fresh secrets (once)
docker compose up -d --wait
open http://localhost:8080    # the website; the app is at /app
```

Sign in as `admin` with `AUTH_DEV_PASSWORD` from `.env`, then create your organization. Before
you put it on a public address, read [selfhost/README.md](selfhost/README.md) (HTTPS, sign-in
for a team, backups). The full guide is also at
[quillpath.app/docs/self-hosting](https://quillpath.app/docs/self-hosting).

## Connect Claude

quillpath is a Claude plugin, and this repository is its marketplace:

```
/plugin marketplace add dotlabshq/quillpath
/plugin install quillpath@dotlabs-quillpath
```

Or add the MCP server by hand: `claude mcp add --transport http quillpath https://<host>/v1/mcp`.
Sign-in is OAuth, so no key is copied. See [plugins/quillpath](plugins/quillpath/README.md).

## Develop

Node 24 and pnpm 10.

```
pnpm install
pnpm dev          # the app on :4871 with sample data in the browser, nothing else needed
pnpm dev:live     # the api on :4872 and the app, with a local dev identity (no sign-in)
pnpm test         # vitest, every package
pnpm typecheck
```

`pnpm dev:live` runs with `AUTH_MODE=dev`: one built-in team, no realm needed, loopback only.
Against a real realm, see the `justfile` and [apps/api/README.md](apps/api/README.md).

| Path                | What it is                                                                  |
| ------------------- | --------------------------------------------------------------------------- |
| `apps/api`          | REST v1, MCP and webhooks (Hono) over `packages/core`                       |
| `apps/app`          | the app at `/app` (Next)                                                    |
| `apps/web`          | the public website at `/` (Next, static)                                    |
| `apps/cli`          | the `quillpath` CLI, a mail connector for an organization's mailbox         |
| `packages/core`     | the domain: deals, the ball, owners, undo, events                           |
| `packages/db`       | SQLite (libSQL) schema, migrations and tenant-scoped queries                |
| `selfhost/`         | Docker Compose for the whole stack                                          |
| `plugins/quillpath` | the Claude plugin: MCP server and skill                                     |
| `prototype/`        | the original clickable mock (Turkish UI), kept as the interaction reference |

Identity (sign-in, organizations, roles, API keys, the contact directory) comes from the
baseworks realm services (published images, run by `selfhost/`); quillpath keeps no copy of it.

Read [AGENTS.md](AGENTS.md) before changing code (it is for people too).
[docs/](docs) holds the product, architecture, data model, API and the decisions log.

## Open core

This repository is the whole product you can run. The hosted service adds billing and plan
limits through the extension points in `apps/api/src/extensions.ts`, kept in a private
repository. Self-hosted installs have no limits and no billing.

## Contributing and security

- Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).
- Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Security issues: report them privately as [SECURITY.md](SECURITY.md) describes. Never open a
  public issue for one.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
