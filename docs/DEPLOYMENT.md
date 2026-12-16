# WIRE Desk — Deployment

## 1. Hosted site (production)

- URL: `https://wire-desk-3ejd9b.freebuff.site` (preview: `https://wire-desk-3ejd9b-preview.freebuff.site`)
- Site ID: `b6591e12-492f-4924-9560-444256d86536`
- Runtime: Cloudflare Worker + D1 + Freebuff realtime + Freebuff auth
- Manifest: `site/manifest.json` (`entrypoint: worker.js`, `assetsDirectory: public`, `spa: true`, `realtime: true`)

### Build and deploy

```bash
cd site
npm run build --silent        # esbuild src/worker.js -> worker.js
node --check worker.js
# deploy preview, then production, then publish (Freebuff Sites tool)
```

Do not edit `site/worker.js` by hand. Edit `site/src/*.js` and rebuild.

### Secrets (Sites -> Secrets)

| Name | Needed for |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Redirect URI: `https://wire-desk-3ejd9b.freebuff.site/auth/google/callback` |
| `BAZAARLINK_API_KEY` or `OPENROUTER_API_KEY` or `OPENAI_API_KEY` | Live model. Optional `AI_MODEL`, `OPENAI_BASE_URL` |
| `AI_DAILY_MESSAGE_LIMIT` | Daily chat limit per account (default 100) |
| `GITHUB_TOKEN` | Repository browser and pull requests |
| `SANDBOX_URL` | Cloud terminal (not connected yet) |

Never put secret values in the repo, a command line or chat.

### Rollback

Freebuff Sites keeps deployment history. Redeploy the previous build, or revert the commit
and deploy again. Database changes are additive (`CREATE TABLE IF NOT EXISTS`), so a code
rollback does not need a schema rollback.

## 2. Local development

```bash
cd site
npx wrangler dev --local -c wrangler.jsonc --inspector-port 9229 --port 8787 --ip 127.0.0.1
```

`wrangler.jsonc` sets `APP_ORIGIN=http://localhost:8787` and `WD_LOCAL_TEST_USER=user-b`.
The local test hook only works on a loopback http origin and never in production.
Writes need `Origin: http://localhost:8787`. Local D1 state is in `site/.wrangler`.

Smoke test (workspace root, needs local Wrangler running):

```bash
node wd-smoke.mjs
```

## 3. Rust / Go stack (`repo/`)

`repo/` has `Dockerfile`, `docker-compose.yml`, `Makefile`, `render.yaml`, `railway.json`,
`deployment/` and `migrations/`. It is not deployed to the hosted site. Build and test with
the Makefile; the branch `upgrade/spectral-fixes` is not pushed.

## 4. Monitoring today

- `GET /healthz` — liveness + D1 check (used by the topbar status pill every 60 s).
- `GET /api/v1/health/detailed` — per-service checks for the signed-in user.
- `GET /api/v1/activity` — per-user activity feed.
- Worker logs via `console.error` / `console.warn` (platform log stream).

## 5. Missing for production operations

- Structured logs, metrics, traces and alerts.
- CI pipeline that builds, lints and runs tests before deploy.
- Versioned database migrations and a tested backup/restore procedure.
- Staging environment with separate secrets.
