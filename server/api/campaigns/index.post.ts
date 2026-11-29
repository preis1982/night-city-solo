import { z } from 'zod'

const Body = z.object({ name: z.string().min(1).max(100), seed: z.string().max(100).optional() })

export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, Body.parse)
  return createCampaign(body.name, body.seed)
})
