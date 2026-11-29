/** What the server is doing for this campaign right now (polled by the app while a turn runs). */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  return { progress: getProgress(id), turn: getCampaign(id).state.turn }
})
