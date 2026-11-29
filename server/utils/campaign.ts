import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, gte } from 'drizzle-orm'
import { ActionError, dispatch, type Action } from '~~/engine/dispatch'
import { seedFromString } from '~~/engine/rng'
import { createInitialState, migrateState } from '~~/engine/state'
import type { GameEvent, GameState } from '~~/engine/types'

export function listCampaigns() {
  const db = useDb()
  return db.select({ id: schema.campaigns.id, name: schema.campaigns.name, updatedAt: schema.campaigns.updatedAt })
    .from(schema.campaigns).orderBy(desc(schema.campaigns.updatedAt)).all()
}

export function createCampaign(name: string, seedText?: string) {
  const db = useDb()
  const id = randomUUID()
  const seed = seedFromString(seedText || id)
  const state = createInitialState(name, seed)
  const now = new Date()
  db.transaction((tx) => {
    tx.insert(schema.campaigns).values({ id, name, seed, state, createdAt: now, updatedAt: now }).run()
    tx.insert(schema.snapshots).values({ campaignId: id, turn: 0, state }).run()
    tx.insert(schema.events).values({ campaignId: id, turn: 0, action: { type: 'campaign.create' }, events: [{ type: 'CampaignStarted', name }], createdAt: now }).run()
  })
  return { id, state }
}

export function getCampaign(id: string) {
  const row = useDb().select().from(schema.campaigns).where(eq(schema.campaigns.id, id)).get()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })
  return { ...row, state: migrateState(row.state as GameState) }
}

export function applyAction(id: string, action: Action) {
  const db = useDb()
  const { state } = getCampaign(id)
  let result
  try { result = dispatch(state, action, useContent()) }
  catch (e) {
    if (e instanceof ActionError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
  const next = result.state
  const now = new Date()
  db.transaction((tx) => {
    tx.update(schema.campaigns).set({ state: next, updatedAt: now }).where(eq(schema.campaigns.id, id)).run()
    tx.insert(schema.snapshots).values({ campaignId: id, turn: next.turn, state: next }).run()
    tx.insert(schema.events).values({
      campaignId: id, turn: next.turn, sceneNo: next.scene?.no ?? state.scene?.no ?? null,
      action, events: result.events, createdAt: now,
    }).run()
  })
  return { state: next, turn: next.turn, events: result.events }
}

/** Rewind to the previous turn. Drops that turn's events, snapshot and narration. */
export function undo(id: string) {
  const db = useDb()
  const { state } = getCampaign(id)
  if (state.turn === 0) throw createError({ statusCode: 400, statusMessage: 'Nothing to undo' })
  const target = state.turn - 1
  const snap = db.select().from(schema.snapshots)
    .where(and(eq(schema.snapshots.campaignId, id), eq(schema.snapshots.turn, target))).get()
  if (!snap) throw createError({ statusCode: 500, statusMessage: `Missing snapshot for turn ${target}` })
  db.transaction((tx) => {
    tx.update(schema.campaigns).set({ state: snap.state, updatedAt: new Date() }).where(eq(schema.campaigns.id, id)).run()
    tx.delete(schema.snapshots).where(and(eq(schema.snapshots.campaignId, id), gt(schema.snapshots.turn, target))).run()
    tx.delete(schema.events).where(and(eq(schema.events.campaignId, id), gt(schema.events.turn, target))).run()
    tx.delete(schema.narration).where(and(eq(schema.narration.campaignId, id), gt(schema.narration.turn, target))).run()
  })
  rewindSessions(id, target)
  return { state: snap.state as GameState }
}

export interface LogEntry {
  turn: number
  sceneNo: number | null
  action: Action | { type: string }
  events: GameEvent[]
  narration: string[]
}

export function getLog(id: string, sinceTurn = 0): LogEntry[] {
  const db = useDb()
  const evs = db.select().from(schema.events)
    .where(and(eq(schema.events.campaignId, id), gte(schema.events.turn, sinceTurn)))
    .orderBy(asc(schema.events.turn)).all()
  const narr = db.select().from(schema.narration)
    .where(and(eq(schema.narration.campaignId, id), gte(schema.narration.turn, sinceTurn)))
    .orderBy(asc(schema.narration.id)).all()
  return evs.map(e => ({
    turn: e.turn,
    sceneNo: e.sceneNo,
    action: e.action as Action,
    events: e.events as GameEvent[],
    narration: narr.filter(n => n.turn === e.turn).map(n => n.text),
  }))
}

export function saveNarration(id: string, turn: number, text: string, model: string) {
  useDb().insert(schema.narration).values({ campaignId: id, turn, text, model, createdAt: new Date() }).run()
}
