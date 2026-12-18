# WIRE Desk — Roadmap

## Done
- Owner login + 2FA + role OTP; guest 10 messages/IP.
- Subscriptions, cancel, refunds; treasury 156 currencies.
- Monochrome UI; daily crew.
- Universal AI model system: 42 providers, 103 seeded models, one-box key add, custom models.
- Kali and Artex: owner-only (403 for others), audit logged, honest "needs URL" message.
- Owner-only settings page (provider keys, platform config).
- Freebuff + site: Freebuff OIDC wired; owner email auto-owner. Realtime helper present.
- Agent task system: Tasks page (reuses assistant thread, persisted).
- Smarter AI + full internet: web_search, web_fetch, web_extract (text/links/images/videos), citations.
- Global key status endpoint: lists features wired to the global key.
- Railway-ready: Dockerfile, railway.json, server.js, docs/RAILWAY.md.
- GitHub push (branch kilo/spectral-dew-ohy); Cloudflare worker wire-desk-prod live.

## Next
- Real Freebuff OIDC secret (FREEBUFF_CLIENT_SECRET) for production sign-in.
- Railway deploy by owner (needs DB adapter for D1 -> Postgres/SQLite).
- Per-message token column for usage page.
- Full browser/E2E test pass (Playwright system libs unavailable locally).
- Cloudflare Browser Rendering token for real screenshots/clicks.
- Normalize the 2,894 "other" catalog entries.
- Second non-owner account verification.

## Keys still needed
- OPENROUTER_API_KEY or OPENAI_API_KEY (or any provider key) for real AI replies.
- CLOUDFLARE_API_TOKEN (already saved) for browser rendering.
- FREEBUFF_CLIENT_SECRET for Freebuff sign-in.
- Railway token (owner deploys from connected account; not needed here).
EOF
echo written