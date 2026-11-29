import { ActionSchema } from '~~/engine/dispatch'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const action = await readValidatedBody(event, ActionSchema.parse)
  startSession(id) // playing anything opens a session (no-op if one is open)
  return applyAction(id, action)
})
