export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  // reachable from other devices on the home network during development (http://<this PC's IP>:3000)
  devServer: { host: '0.0.0.0' },
  css: ['~/assets/main.css'],
  app: { head: { title: 'Night City Solo', meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }] } },
  // Override at runtime with NUXT_OLLAMA_URL, NUXT_OLLAMA_MODEL, NUXT_OLLAMA_NUM_CTX, NUXT_DB_PATH, NUXT_MIGRATIONS_DIR, NUXT_CONTENT_DIR
  runtimeConfig: {
    ollamaUrl: 'http://192.168.1.160:11434',
    ollamaModel: 'qwen3.5:9b',
    ollamaNumCtx: 16384,
    /** how long Ollama keeps the model in memory after a call; -1 = never unload (loading from a slow disk can take minutes) */
    ollamaKeepAlive: '-1',
    dbPath: './data/game.db',
    migrationsDir: './server/db/migrations',
    contentDir: './content',
  },
  // the reference page moved; keep old links working
  routeRules: { '/tables': { redirect: '/compendium' } },
  nitro: {
    // native module: keep it external so the real .node binary is shipped in .output
    externals: { external: ['better-sqlite3'] },
  },
})
