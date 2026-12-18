# Running WIRE Desk on Railway

WIRE Desk is a Cloudflare Worker site. The same code can run on Railway using the
Node adapter in `site/server.js` and the `site/Dockerfile`.

## Build
Railway builds the Dockerfile in `site/`. The Dockerfile runs `npm run build`
(esbuild -> `worker.js`) and starts `node server.js`.

## Required env vars
Set these in the Railway service variables:

- `PORT` (Railway sets this automatically)
- `APP_ORIGIN` — public URL of the Railway service (e.g. https://wire-desk.up.railway.app)
- `OWNER_EMAIL` — etherlancer1@gmail.com
- `OWNER_PASSWORD_HASH` — owner password hash (from .dev.vars)
- `OWNER_PASSWORD_SALT` — owner password salt (from .dev.vars)
- `OPENROUTER_API_KEY` or `OPENAI_API_KEY` — AI key (optional but needed for real AI)
- `FREEBUFF_CLIENT_ID` — Freebuff OIDC client id (optional)
- `FREEBUFF_ISSUER` — Freebuff OIDC issuer (optional)
- `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` — only if you use the browser tool

## Database
The Cloudflare build uses D1. On Railway there is no D1. The Node adapter ships with
`DB: null`. To enable data, either:

1. Provision a Railway Postgres/MySQL and add a small adapter that implements the
   `env.DB.prepare(...).bind(...).run()/first()/all()` calls used by the worker, or
2. Use a local SQLite file and point `DB_PATH` at it.

The schema is created lazily by `ensureSchema()` on first request, so any DB that
implements the subset of D1 calls used will work.

## Notes
- Secrets must never be committed. Use Railway variables.
- The realtime helper (`site/freebuff-realtime`) is separate; deploy it as its own
  service if needed.
EOF
echo written