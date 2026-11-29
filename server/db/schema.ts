import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const campaigns = sqliteTable('campaigns', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  seed: integer('seed').notNull(),
  /** current canonical GameState as JSON */
  state: text('state', { mode: 'json' }).notNull(),
  /** "Story so far": rolling campaign summary, rewritten at each session end (editable) */
  story: text('story').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** A sitting at the table. Turns in (startedTurn, endedTurn] belong to it. */
export const sessions = sqliteTable('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  no: integer('no').notNull(),
  title: text('title').notNull().default(''),
  /** turn number when the session began (exclusive lower bound) */
  startedTurn: integer('started_turn').notNull(),
  endedTurn: integer('ended_turn'),
  recap: text('recap').notNull().default(''),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
  endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
}, t => [index('sessions_campaign_no').on(t.campaignId, t.no)])

/** State AFTER each turn. Undo = load turn N-1 and truncate. */
export const snapshots = sqliteTable('snapshots', {
  campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  turn: integer('turn').notNull(),
  state: text('state', { mode: 'json' }).notNull(),
}, t => [primaryKey({ columns: [t.campaignId, t.turn] })])

/** Append-only log: the action that produced each turn and the events it emitted. */
export const events = sqliteTable('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  turn: integer('turn').notNull(),
  sceneNo: integer('scene_no'),
  action: text('action', { mode: 'json' }).notNull(),
  events: text('events', { mode: 'json' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('events_campaign_turn').on(t.campaignId, t.turn)])

/** LLM prose attached to a turn (for the journal). Not canon. */
export const narration = sqliteTable('narration', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  turn: integer('turn').notNull(),
  text: text('text').notNull(),
  model: text('model').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, t => [index('narration_campaign_turn').on(t.campaignId, t.turn)])
