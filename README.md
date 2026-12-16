# Say Less Mandarin

A static, browser-based Mandarin learning app.

Build with Node.js 24 and Python 3:

```sh
npm ci
npm run setup:models
npm run build
```

Serve `dist` at the root of an HTTPS hostname. Use `npm run dev` for local development after model setup. Translation and speech inference run in the browser. Model and dictionary provenance is recorded in `model-assets.json` and `public/licenses`.
