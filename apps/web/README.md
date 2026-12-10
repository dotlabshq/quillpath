# apps/web

quillpath's public website at `/` on quillpath.app: the product, self-hosting docs, the
Claude setup and pricing (placeholders). Next 15, rendered at build time, no data and no
sign-in. The copy is in `lib/site/en.ts`.

The app is `apps/app`, served under `/app` by its own Next server; the realm's pages
(`/auth`, `/org`, `/account`) and the APIs (`/v1`) are other services on the same host.

```
pnpm --filter @quillpath/web dev     # http://localhost:4874, or behind the gateway at :4871
```
