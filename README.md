# Say Less Mandarin

A static, browser-based Mandarin learning app.

Build with Node.js 24 and Python 3:

```sh
npm ci
npm run setup:models
npm run build
```

Serve `dist` at the root of an HTTPS hostname. Use `npm run dev` for local development after model setup. Translation and speech inference run in the browser. Model and dictionary provenance is recorded in `model-assets.json` and `public/licenses`.

The app saves its shell for offline use. When online, it checks for new releases and verifies and saves changed shell files in the background. The update opens on the next normal reload or reopen; it never interrupts your current session. An older installed copy can use **Check, download & apply updates** once to switch to this behavior. Voice and translation files still download on demand, and the same cached versions are reused.
