# WIRE

AI software engineering platform.

## Local development

```bash
cd site
npm install
npm run build
npx wrangler dev --port 8787
```

## Testing

```bash
cd site
npm run test:unit    # unit tests
npm run build        # build check
node ../wd-smoke.mjs # smoke test (requires wrangler dev on 8787)
```
