// Keep the GM model loaded: load it when the app starts, and check again every 10 minutes
// (Ollama restarts, someone else's model pushed it out of VRAM...). A cold load on a busy disk can take minutes.
export default defineNitroPlugin(() => {
  if (import.meta.prerender) return
  setTimeout(() => void warmModel(), 5_000)
  setInterval(() => void warmModel(), 10 * 60_000)
})
