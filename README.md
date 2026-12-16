# WIRE

AI software engineering platform.

## Local development

cd site
npm install
npm run build
npx wrangler dev --port 8787

## Testing

cd site
npm run test:unit
npm run build
node ../wd-smoke.mjs
