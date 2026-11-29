/** (Re)write a scene's summary with the GM, then store it through the engine so undo still works. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const no = Number(getRouterParam(event, 'no'))
  const summary = await writeSceneSummary(id, no)
  return applyAction(id, { type: 'scene.summarize', no, summary })
})
