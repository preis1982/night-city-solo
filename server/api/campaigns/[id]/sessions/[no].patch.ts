import { z } from 'zod'

const Body = z.object({ title: z.string().max(80).optional(), recap: z.string().max(8000).optional() })

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const no = Number(getRouterParam(event, 'no'))
  updateSession(id, no, await readValidatedBody(event, Body.parse))
  return { ok: true }
})
