export default defineEventHandler(async () => {
  useDb() // ensures migrations ran
  return { ok: true, ollama: await ollamaHealth() }
})
