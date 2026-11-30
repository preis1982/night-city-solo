// Minimal Ollama client. Kept behind this interface so the model/provider can be swapped.

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  /** JSON schema to force structured output (Ollama `format`) */
  format?: Record<string, unknown>
  temperature?: number
  think?: boolean
  /** hard cap on the reply length, in tokens (Ollama num_predict) */
  maxTokens?: number
}

export async function ollamaChat(messages: ChatMessage[], opts: ChatOptions = {}) {
  const { ollamaUrl, ollamaModel, ollamaNumCtx, ollamaKeepAlive } = useRuntimeConfig()
  const res = await $fetch<{ message: { content: string }, eval_count?: number, prompt_eval_count?: number, total_duration?: number }>(
    `${ollamaUrl}/api/chat`,
    {
      method: 'POST',
      // generous: a cold model on a busy disk can take minutes to load, and giving up aborts the load
      timeout: 600_000,
      body: {
        model: ollamaModel,
        messages,
        stream: false,
        think: opts.think ?? false,
        format: opts.format,
        // Always set num_ctx explicitly: Ollama's default is small and truncates silently.
        options: { num_ctx: Number(ollamaNumCtx), temperature: opts.temperature ?? 0.8, ...(opts.maxTokens ? { num_predict: opts.maxTokens } : {}) },
        keep_alive: keepAlive(ollamaKeepAlive),
      },
    },
  )
  return {
    text: res.message.content.trim(),
    model: ollamaModel as string,
    promptTokens: res.prompt_eval_count,
    outputTokens: res.eval_count,
    ms: res.total_duration ? Math.round(res.total_duration / 1e6) : undefined,
  }
}

/** Small models sometimes echo the player's "▶ …" line or prompt labels; drop those lines. */
export function cleanNarration(text: string) {
  return text
    .split('\n')
    .filter(l => !/^\s*(▶|PLAYER (SAYS|DOES)|FINAL RULES|BINDING OUTCOMES|LATEST ENGINE EVENTS)/i.test(l))
    .join('\n')
    // map coordinates are engine bookkeeping, never prose ("creep toward grid (4,7)")
    .replace(/\s*\b(?:to(?:ward)?s?\s+)?(?:grid|cell|square|position)\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, '')
    .replace(/\s*\b(?:to|at|toward|towards)?\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    // a length cap can stop mid-sentence: end at the last complete sentence
    .replace(/([.!?…]["”’)]*)[^.!?…]*$/s, '$1')
    .trim()
}

/** Ollama takes a number (seconds, -1 = forever) or a duration string ("30m"). */
const keepAlive = (v: unknown) => (/^-?\d+$/.test(String(v)) ? Number(v) : String(v || '30m'))

export async function ollamaHealth() {
  const { ollamaUrl, ollamaModel } = useRuntimeConfig()
  try {
    const tags = await $fetch<{ models: { name: string }[] }>(`${ollamaUrl}/api/tags`, { timeout: 5000 })
    // installed is not enough: is it actually loaded in memory, ready to answer?
    const ps = await $fetch<{ models: { name: string }[] }>(`${ollamaUrl}/api/ps`, { timeout: 5000 }).catch(() => ({ models: [] }))
    return { ok: tags.models.some(m => m.name === ollamaModel), loaded: ps.models.some(m => m.name === ollamaModel), warming: warming, url: ollamaUrl, model: ollamaModel, available: tags.models.map(m => m.name) }
  }
  catch (e) {
    return { ok: false, url: ollamaUrl, model: ollamaModel, error: (e as Error).message }
  }
}

let warming = false
/**
 * Make sure the model is loaded (an empty generate request loads it without producing anything).
 * Runs in the background at startup and every few minutes; never throws.
 */
export async function warmModel() {
  if (warming) return
  const { ollamaUrl, ollamaModel, ollamaKeepAlive } = useRuntimeConfig()
  try {
    const ps = await $fetch<{ models: { name: string }[] }>(`${ollamaUrl}/api/ps`, { timeout: 5000 })
    if (ps.models.some(m => m.name === ollamaModel)) return
    warming = true
    const t0 = Date.now()
    console.info(`[ollama] ${ollamaModel} is not loaded: loading it now`)
    await $fetch(`${ollamaUrl}/api/generate`, { method: 'POST', timeout: 900_000, body: { model: ollamaModel, prompt: '', keep_alive: keepAlive(ollamaKeepAlive), options: { num_ctx: Number(useRuntimeConfig().ollamaNumCtx) } } })
    console.info(`[ollama] ${ollamaModel} loaded in ${Math.round((Date.now() - t0) / 1000)}s`)
  }
  catch (e) { console.warn(`[ollama] warm-up failed: ${(e as Error).message}`) }
  finally { warming = false }
}
