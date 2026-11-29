import { z } from 'zod'

const Body = z.object({ playerText: z.string().max(2000).optional() })

/** Ask the LLM to narrate the latest turn. Narration is stored but never changes game state. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { playerText } = await readValidatedBody(event, b => Body.parse(b ?? {}))
  const { state } = getCampaign(id)
  const log = getLog(id, Math.max(0, state.turn - 12))
  const built = buildNarratorContext(state, log, playerText, undefined, memoryContext(id))
  const out = await ollamaChat(built.messages)
  recordContext(id, built.report, out)
  saveNarration(id, state.turn, cleanNarration(out.text), out.model)
  return { turn: state.turn, text: cleanNarration(out.text), stats: { promptTokens: out.promptTokens, outputTokens: out.outputTokens, ms: out.ms } }
})
