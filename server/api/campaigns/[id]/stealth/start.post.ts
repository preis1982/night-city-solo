import { z } from 'zod'

/** The GM plans an infiltration of the current place (~10 s) and it begins. */
export default defineEventHandler(async (event) => {
  const { objective } = await readValidatedBody(event, b => z.object({ objective: z.string().max(300).optional() }).parse(b ?? {}))
  return startInfiltration(getRouterParam(event, 'id')!, objective?.trim() || undefined)
})
