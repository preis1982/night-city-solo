# Night City Solo

A solo cyberpunk tabletop game master: a deterministic rules engine does every roll; a local LLM (Ollama) decides what to roll, narrates the results and keeps the world's notes.

- `npm run dev` — development server on port 3000 (reachable on the LAN)
- `npm test` — engine tests; `npm run balance` — play thousands of fights and print the balance tables
- Rules, tables, enemies and items live in `content/` (`core` is committed; `private` is yours and never committed)

## Deploy

Every push to `main` runs the tests and publishes `ghcr.io/preis1982/night-city-solo:latest` (workflow: `.github/workflows/docker.yml`).
Then the `deploy` job connects to the server over SSH (through Cloudflare Access) and runs `deploy-night-city-solo`, which pulls the image and recreates the OMV stack `night-city-solo` (waiting for the health check, so a broken release fails the run instead of going live).

- Repo secrets: `DEPLOY_KEY` (the `staticdeploy` private key) and `SSH_HOST` (the Cloudflare Access SSH hostname), the same values as sensory-coach.
- Server pieces: `deploy/server/deploy-night-city-solo` → `/usr/local/bin/`, `deploy/server/sudoers-staticdeploy-night-city-solo` → `/etc/sudoers.d/`.
- The stack is `deploy/omv/night-city-solo.yml` (port 3030): campaigns in `night-city-solo/data`, your private packs in `night-city-solo/content/private`, Ollama on the same host.

Oracle tables: [One Page Solo Engine](https://inflatablestudios.itch.io/one-page-solo-engine) by Karl Hendricks, CC-BY-SA 4.0 (domains renamed).
