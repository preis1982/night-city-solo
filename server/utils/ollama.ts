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
  const { ollamaUrl, ollamaModel, ollamaNumCtx } = useRuntimeConfig()
  const res = await $fetch<{ message: { content: string }, eval_count?: number, prompt_eval_count?: number, total_duration?: number }>(
    `${ollamaUrl}/api/chat`,
    {
      method: 'POST',
      timeout: 180_000,
      body: {
        model: ollamaModel,
        messages,
        stream: false,
        think: opts.think ?? false,
        format: opts.format,
        // Always set num_ctx explicitly: Ollama's default is small and truncates silently.
        options: { num_ctx: Number(ollamaNumCtx), temperature: opts.temperature ?? 0.8, ...(opts.maxTokens ? { num_predict: opts.maxTokens } : {}) },
        keep_alive: '30m',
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

export async function ollamaHealth() {
  const { ollamaUrl, ollamaModel } = useRuntimeConfig()
  try {
    const tags = await $fetch<{ models: { name: string }[] }>(`${ollamaUrl}/api/tags`, { timeout: 5000 })
    return { ok: tags.models.some(m => m.name === ollamaModel), url: ollamaUrl, model: ollamaModel, available: tags.models.map(m => m.name) }
  }
  catch (e) {
    return { ok: false, url: ollamaUrl, model: ollamaModel, error: (e as Error).message }
  }
}
