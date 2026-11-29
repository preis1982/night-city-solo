/** Everything in the loaded content packs, for the /tables reference page. */
export default defineEventHandler(() => {
  const c = useContent()
  const withPack = <T>(m: Map<string, { item: T, pack: string }>) => [...m.values()].map(({ item, pack }) => ({ ...item, pack }))
  return {
    packs: [...c.packs.values()],
    tables: withPack(c.tables),
    oracles: withPack(c.oracles),
    npcs: withPack(c.npcs),
    items: withPack(c.items),
    errors: c.errors,
  }
})
