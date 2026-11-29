/**
 * Build the campaign's world (plot, threads, people, factions, places), open the first scene
 * at the chosen location and narrate the hook. ~1–2 min on a 9B model.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { pitch } = await readValidatedBody(event, b => PitchSchema.parse(b ?? {}))
  const { state } = getCampaign(id)
  if (state.world) throw createError({ statusCode: 400, statusMessage: 'This campaign already has a world' })

  const { world, warnings, dead } = await generateWorld(state.pc, pitch)
  startSession(id)
  const before = getCampaign(id).state.turn
  applyAction(id, { type: 'world.create', world })
  // people the model described as already dead become backstory
  for (const key of dead) applyAction(id, { type: 'npc.update', id: `n-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)}`, status: 'dead' })
  const opening = getCampaign(id).state.locations.find(l => l.name === world.locations.find(x => x.key === world.opening.location)?.name)
  const after = applyAction(id, { type: 'scene.open', title: world.opening.title, intent: world.opening.intent, locationId: opening?.id }).state

  const log = getLog(id, before)
  const out = await ollamaChat(buildNarratorMessages(after, log, undefined, before, memoryContext(id)))
  saveNarration(id, after.turn, cleanNarration(out.text), out.model)
  // steps and paths for the plot and the side threads, in the background
  void planOpenThreads(id)
  return { state: after, warnings, narration: cleanNarration(out.text) }
})
