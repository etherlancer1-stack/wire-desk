# Changelog

## 2026-12-16 — Audit pass (site 3.0.0)

### Security
- Add security headers to every response: CSP, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS on https.
- Move the inline theme boot script to `/js/boot.js` so CSP can use `script-src 'self'`.
- Add D1 fixed-window rate limits: Google OAuth start/callback (30 / 10 min / IP), realtime
  ticket (120 / min), code review (60 / 10 min), diagnostics (20 / 10 min). 429 includes
  `Retry-After`.
- Ensure the database schema before Google OAuth routes run.
- Reject Google ID tokens with an unknown key id instead of falling back to the first key.
- Cap JSON request bodies at 300 KB.
- Remove cross-tenant active-user counts from `/api/v1/me` and `/api/v1/admin/overview`.
- Update session `last_seen` at most once per 5 minutes to cut D1 writes.

### Honesty and API
- `/api/hermes/status`: `native: false`, `mode: "builtin"`, note that the Rust runtime is not connected.
- `/api/v1/artex/status`: `reachable: false`, `mode: "catalog"`.
- `/api/v1/config/public`: add `modes` map (hermes builtin, artex catalog, kali/scans simulated,
  media placeholder, terminal configuration_required).
- `/api/v1/openapi.json`: real OpenAPI 3.0.3 document (73 paths, 93 operations).
- Add SVG favicon.

### Earlier the same day
- Daily chat limit (100 messages/day/account, `AI_DAILY_MESSAGE_LIMIT`, 12,000-char message cap,
  429 `CHAT_LIMIT_REACHED`, usage in status and replies, UI lock and usage badge).
- Stricter feedback scoring (+0.06 / -0.30, off under 0.25, merge +0.02, cap 0.95, idempotent,
  `lesson_feedback` table).
- Code Review expanded to 18 rules with rule id, snippet, fix, counts, risk and score.
- Docs added: AUDIT, ARCHITECTURE, SECURITY, FEATURE_STATUS, API_DOCUMENTATION, DEPLOYMENT, ROADMAP.
