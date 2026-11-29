# Night City Solo

A solo cyberpunk tabletop game master: a deterministic rules engine does every roll; a local LLM (Ollama) decides what to roll, narrates the results and keeps the world's notes.

- `npm run dev` — development server on port 3000 (reachable on the LAN)
- `npm test` — engine tests; `npm run balance` — play thousands of fights and print the balance tables
- Rules, tables, enemies and items live in `content/` (`core` is committed; `private` is yours and never committed)

## Deploy

Every push to `main` runs the tests and publishes `ghcr.io/preis1982/night-city-solo:latest` (workflow: `.github/workflows/docker.yml`).
On the server, use `deploy/omv/night-city-solo.yml` as the stack: it pulls that image, keeps campaigns in `data/` and your private packs in `content/private/`, and talks to Ollama on the same host.

Oracle tables: [One Page Solo Engine](https://inflatablestudios.itch.io/one-page-solo-engine) by Karl Hendricks, CC-BY-SA 4.0 (domains renamed).
