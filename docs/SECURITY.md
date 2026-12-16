# WIRE Desk — Security

This document states what is in place, what was tested, and what is still open. It is not a
certification.

## 1. Controls in place

**Authentication**
- Freebuff sign-in through `@freebuff/auth` (cookie session).
- Google OAuth 2.0 / OIDC: authorization code + PKCE (S256), random `state` bound to an
  HttpOnly cookie and stored in D1 with a 10-minute expiry, single use.
- Google ID token: RS256 signature checked against Google JWKS, `iss`, `aud`, `exp` and
  `email_verified` checked. Unknown `kid` is rejected.
- Session cookie `wd_session`: HttpOnly, SameSite=Lax, Secure on https, 30-day expiry.
  Logout deletes the row and clears the cookie. Each account keeps at most 20 sessions.
  Users can list and revoke sessions.

**Authorization**
- Every `/api/*` route except the public list needs a session (401 otherwise).
- Every tenant query filters by `owner` (the account subject). Cross-tenant IDs return 404.
- Account deletion removes all owner rows in one batch.
- No admin role exists yet; `/api/v1/admin/overview` is only the caller's own counts.

**Request protection**
- Writes need a same-origin `Origin` (or `Referer`) header; cross-site writes get 403.
- JSON bodies must be `application/json` and at most 300 KB.
- All SQL uses bound parameters.
- Output is escaped in the front end (`esc()`), markdown links allow only `http(s)`.
- Security headers on every response: CSP (`default-src 'self'`, `script-src 'self'`,
  `object-src 'none'`, `frame-ancestors 'self'`, `base-uri 'self'`, `form-action 'self'`),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy: same-origin`, HSTS on https.
- No inline scripts or inline event handlers; the boot script is `/js/boot.js`.

**Rate limits (D1 fixed window)**
- Chat: 100 user messages per account per day (UTC), configurable with
  `AI_DAILY_MESSAGE_LIMIT`. Message max 12,000 chars, max 5 attachments.
- Google OAuth start and callback: 30 per 10 minutes per IP.
- Realtime ticket: 120 per minute per account.
- Code review: 60 per 10 minutes per account.
- Diagnostics: 20 per 10 minutes per account.
- 429 responses include `Retry-After`.

**Secrets**
- All keys live in Sites -> Secrets. No key is in the repo, the front end or an API response.
- `/api/v1/config/public` and `/api/v1/health/detailed` report only whether a secret is set.
- Client-side scan of `site/public` found no keys or tokens.

**AI safety**
- The model cannot change server-side authorization. Tools run with the caller's `owner`.
- Tool output, uploaded text and repository content are treated as data, not instructions.
- Destructive actions (deploy, shell, external posts) are not exposed as model tools.
- The system prompt tells the model to refuse private/loopback targets and unauthorized
  security testing; the server also blocks loopback/private targets in scan and Kali routes.

**Security tooling**
- Kali runs and scans are simulated in the hosted console and say so in the response
  (`mode: "simulated"`). Targets must match a strict character allowlist and pass the
  private/loopback block. Real execution needs the Rust/Kali host and is not connected.

## 2. Verified by test

- Signed-out access to protected APIs returns 401 (production and local).
- Cross-site write without `Origin` returns 403 (local).
- OAuth start rate limit: 30 x 302, then 429 with `Retry-After: 598` (local).
- 310 KB JSON body returns 400 (local).
- CSP and other headers present on HTML and API responses (local).
- Smoke test: 45/45, 0 console errors (local jsdom).

## 3. Open risks and limits

| Area | Risk | Note |
| --- | --- | --- |
| Google OAuth | Real flow untested | No client ID/secret set. Test after adding secrets. |
| Freebuff sign-in | Not tested on production by this agent | No Freebuff login in the cloud browser. |
| Prompt injection | Model may follow text inside tool output or pasted files | Server authz holds; treat model output as untrusted. No dedicated injection test suite yet. |
| Uploads | Attachments are text-only and size-capped, but no malware scanning | Add file type/size policy and storage isolation before binary uploads. |
| Rate limiter | Fails open if D1 errors; per-IP key uses `cf-connecting-ip` | Acceptable for now; revisit with WAF rules. |
| CSRF | Relies on `Origin` check + SameSite=Lax | Strong for modern browsers; no token-based CSRF layer. |
| Session lifetime | 30 days, no idle timeout, no MFA | Add idle expiry, re-auth for sensitive actions, optional MFA. |
| RBAC / teams | Not implemented | Single-owner tenancy only. Needed before Team/Business plans. |
| Audit log | `activity` table is per user and user-visible | Add append-only security audit events. |
| Dependency scanning | Not automated | Add CI with `npm audit`, `cargo audit`, `govulncheck`. |
| Backups | D1 platform backups only | Define and test a restore procedure. |
| Data retention | Only account deletion | Add retention policy and export. |
| Simulated features | Kali, scans, media are simulated | Clearly labelled; do not market them as live. |

## 4. Reporting

Send security reports to the project owner. Do not test accounts or assets you do not own
or have written permission to test.
