/** Context inspector: exactly what each LLM call received on its last run, section by section. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  getCampaign(id)
  return { budgets: BUDGET, calls: lastContexts(id) }
})
