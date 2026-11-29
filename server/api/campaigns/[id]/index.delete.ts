import { eq } from 'drizzle-orm'

export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  getCampaign(id)
  useDb().delete(schema.campaigns).where(eq(schema.campaigns.id, id)).run() // cascades to events, snapshots, narration, sessions
  return { ok: true }
})
