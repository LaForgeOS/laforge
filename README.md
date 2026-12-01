# La Forge

La Forge is an open-source workspace for working with AI models: **NICE**, a chat where many models work on your projects, and **Code**, a coding agent for the folders on your computer, with a browser beside it. Use La Forge's hosted models, or bring your own API keys.

- Website: [laforgeos.com](https://laforgeos.com)
- Licence: [Apache 2.0](LICENSE), © NICE SPACESHIP
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) · Security: [SECURITY.md](SECURITY.md) · Code of conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

## What's here

- `app/`: the web app, served at laforgeos.com/app. Plain JavaScript modules loaded in order by `app/index.html`, no build step.
- `desktop/`: the Electron desktop app, which adds Code (a coding agent for a folder on your computer), the shared browser, and models on your own API keys.
- `site/`: the laforgeos.com front page.
- `e2e/` and `app/js/__tests__/`: the Playwright and Vitest suites.

The app talks to La Forge's hosted backend (sign-in, the model proxy, connections and billing). Those functions are not in this repository yet; they move here later, after a review of their history.

## Running it

```bash
npm ci
npm run dev          # http://localhost:3000/app/
npm test             # unit tests
npm run test:e2e     # end-to-end tests
npm run build:site   # what laforgeos.com serves, in dist/
```

## History

The app moved here from NICE SPACESHIP's earlier repository, [nicespaceship/nice](https://github.com/nicespaceship/nice), with its history. Pull request numbers in older commits refer to that repository. Blueprints (agent and project templates, crews and missions) stayed behind there.

The names La Forge and NICE and the La Forge mark are trademarks of NICE SPACESHIP: see [TRADEMARKS.md](TRADEMARKS.md).
