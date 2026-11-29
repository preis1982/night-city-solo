import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { story } = await readValidatedBody(event, z.object({ story: z.string().max(8000) }).parse)
  getCampaign(id)
  setStory(id, story)
  return { ok: true }
})
