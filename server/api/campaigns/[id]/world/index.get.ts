/** World overview for the World tab (spoilers are filtered in the UI, not here: it's your own game). */
export default defineEventHandler((event) => {
  const { state } = getCampaign(getRouterParam(event, 'id')!)
  return { world: state.world, factions: state.factions, locations: state.locations, npcs: state.npcs, threads: state.threads, locationId: state.locationId, pc: state.pc.name }
})
