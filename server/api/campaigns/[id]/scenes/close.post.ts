import { z } from 'zod'

const Body = z.object({ chaosDelta: z.union([z.literal(-1), z.literal(0), z.literal(1)]), summary: z.string().max(4000).optional() })

/** Close the current scene; if you didn't write a summary, the GM writes one from what happened. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { chaosDelta, summary } = await readValidatedBody(event, Body.parse)
  startSession(id)
  const { state } = getCampaign(id)
  if (!state.scene) throw createError({ statusCode: 400, statusMessage: 'No open scene' })
  const text = summary?.trim() || await writeSceneSummary(id, state.scene.no)
  return applyAction(id, { type: 'scene.close', summary: text, chaosDelta })
})
