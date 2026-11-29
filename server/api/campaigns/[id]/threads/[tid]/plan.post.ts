/** Ask the GM to (re)work out the steps and paths for one thread. ~20-40 s. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const tid = getRouterParam(event, 'tid')!
  const { state, events } = await planThread(id, tid)
  return { state, events }
})
