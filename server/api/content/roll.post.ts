import { z } from 'zod'
import { rollTable } from '~~/engine/content/roller'
import { createRng } from '~~/engine/rng'
import { newShuffledDeck, SUIT_DOMAIN } from '~~/engine/solo/deck'

/** An example roll on a table, outside any campaign (nothing is saved, nothing is spawned or paid). */
export default defineEventHandler(async (event) => {
  const { tableId } = await readValidatedBody(event, z.object({ tableId: z.string().max(80) }).parse)
  const content = useContent()
  if (!content.table(tableId)) throw createError({ statusCode: 404, statusMessage: `No table ${tableId}` })
  const rng = createRng(Math.floor(Math.random() * 2 ** 31))
  let deck = newShuffledDeck(rng)
  const r = rollTable({
    rng, content,
    drawCard: () => {
      for (;;) {
        if (!deck.length) deck = newShuffledDeck(rng)
        const c = deck.pop()!
        if (!c.joker) return c
      }
    },
    suitDomain: c => SUIT_DOMAIN[c.suit],
  }, tableId)
  return { text: r.text, trace: r.trace, domain: r.domain, spawns: r.spawns, eddies: r.eddies, items: r.items }
})
