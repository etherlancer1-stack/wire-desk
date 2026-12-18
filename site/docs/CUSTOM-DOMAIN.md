# Custom domain setup (e.g. wiredeskai.com)

This app already supports a custom domain with no code change.

## How it works
- The worker uses the request host for the base URL and OAuth redirect URLs when `APP_ORIGIN` is not set.
- To pin a custom domain, set the `APP_ORIGIN` secret/variable to `https://wiredeskai.com`.

## Cloudflare steps
1. In Cloudflare, add the domain `wiredeskai.com` to your account.
2. Create a DNS record (CNAME or A) pointing to the worker, or add a Custom Domain in the worker settings.
3. In the worker settings, add `wiredeskai.com` as a custom domain.
4. Set `APP_ORIGIN=https://wiredeskai.com` in the worker environment variables.
5. Update your Freebuff/OAuth provider redirect URLs to `https://wiredeskai.com/auth/freebuff/callback` (and Google/GitHub equivalents) if needed.
6. Redeploy the worker.

Do not buy or attach a domain until you are ready; these steps are preparation only.
