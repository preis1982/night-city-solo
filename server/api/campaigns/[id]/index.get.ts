export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const c = getCampaign(id)
  const session = openSession(id) ?? null
  return { id: c.id, name: c.name, state: c.state, log: getLog(id), session, memory: memoryContext(id) }
})
