export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const body = await readBody<{ title?: string } | null>(event)
  return startSession(id, body?.title?.slice(0, 80) ?? '')
})
