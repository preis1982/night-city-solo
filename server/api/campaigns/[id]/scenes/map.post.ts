import { z } from 'zod'

/** Draw the current scene's map. mode: auto (reuse the place's saved map) | reseed (new layout, instant) | resketch (ask the GM again). */
export default defineEventHandler(async (event) => {
  const { mode } = await readValidatedBody(event, b => z.object({ mode: z.enum(['auto', 'reseed', 'resketch']).default('auto') }).parse(b ?? {}))
  return drawSceneMap(getRouterParam(event, 'id')!, mode)
})
