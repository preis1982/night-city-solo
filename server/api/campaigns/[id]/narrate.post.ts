import { z } from 'zod'

const Body = z.object({ playerText: z.string().max(2000).optional() })

/** Ask the LLM to narrate the latest turn. Narration is stored but never changes game state. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { playerText } = await readValidatedBody(event, b => Body.parse(b ?? {}))
  const { state } = getCampaign(id)
  const log = getLog(id, Math.max(0, state.turn - 12))
  startProgress(id, state.turn, 'the narrator is writing the scene again')
  setProgress(id, 'narrating', 'the narrator is writing the scene again')
  const built = buildNarratorContext(state, log, playerText, undefined, memoryContext(id))
  let out
  try { out = await ollamaChat(built.messages, { temperature: 0.7, maxTokens: built.detail ? 700 : 260 }) }
  catch (e: any) { finishProgress(id, e?.message ?? 'error'); throw e }
  finishProgress(id)
  recordContext(id, built.report, out)
  saveNarration(id, state.turn, cleanNarration(out.text), out.model)
  return { turn: state.turn, text: cleanNarration(out.text), stats: { promptTokens: out.promptTokens, outputTokens: out.outputTokens, ms: out.ms } }
})
