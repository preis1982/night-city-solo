import { z } from 'zod'
import { roll } from './dice'
import type { ContentRegistry } from './content/registry'
import { askOracle, rollTable, type TableResult } from './content/roller'
import { createRng, type Rng } from './rng'
import { statForSkill } from './skills'
import { CONE_HALF_ANGLE, withinAngle, bodiesSpotted, clampAlert, CONVINCED_TURNS, DISTRACT_TURNS, guardsAct, initGuards, investigate, noticers, radio, sees, stealthMoves, watchers } from './stealthgrid'
import { alertDv, alertEvent, APPROACH_IDS, APPROACHES, BRIBE_COST, creepForward, InfiltrationInputSchema, objectivePoint, SECURITY_DV, stageDv, type Approach } from './stealth'
import { CyberError, install, removeImplant, therapy, THERAPY_COST_PER_DAY, type CyberCtx } from './cyber'
import { awardIp, IP, luckMax, MAX_RANK, MAX_SKILL, rankCost, ROLES, skillCost } from './roles'
import { sceneChangedForBuffs, buy, chargeRent, changeMoney, clinicCost, EconomyError, equipArmor, gainItem, loseItem, MAX_GIG_PAYMENT, repairCost, sell, useItem, type EconCtx } from './economy'
import { addDays } from './healing'
import { HealError, patchUp, pcCheck, rest, stabilize, treatInjury, type HealCtx } from './healing'
import { createWorld, enterLocation, findLocation, WorldInputSchema } from './world'
import { buildCharacter, CharacterInputSchema } from './chargen'
import { netAct, NetError, startNetrun } from './netrun'
import { heatFromEvents, heatTrouble } from './heat'
import { scaleEncounter } from './encounter'
import { setRules } from './rules'
import { advancePhase, callContact, ContactError, isNight, phaseOf, travelCost } from './city'
import { clocksFromEvents } from './clocks'
import { acceptGig, changeRep, GigError, postBoard, settleGig } from './gigs'
import { deadEnd, applyPlan, arrivedAt, attemptPath, checkDeadlines, improvise, markStepDone, resolvePendingFights, ThreadError, ThreadPlanSchema, type ThreadDeps } from './threads'
import { buildMap, distance, MapInputSchema, stepTo, stepToward, type SceneMap } from './grid'
import { buildLayout, LayoutSpecSchema, mapFromLayout } from './mapbuild'
import { autofire, reload, suppress, throwGrenade } from './combat2'
import { requirePcTurn as requirePcTurnExported, advance, CombatError, ensureOnMap, pcMoveTo, syncFromMap, endCombat, pcAttack, pcCover, pcMove, startCombat, type CombatCtx } from './combat'
import { newShuffledDeck, SUIT_DOMAIN } from './solo/deck'
import { clampChaos, migrateState } from './state'
import { VENDOR_TYPES, type VendorType, ATTITUDES, DIFFICULTY_DV, STATS, type Attitude, type Card, type Difficulty, type GameEvent, type GameState, type Npc, type Thread } from './types'

// ---- Actions: the only way anything changes. Validated with zod at the API edge. ----

const TableId = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/)
const StatSchema = z.enum(STATS)
const Reason = z.string().max(300).optional()

export const PcSchema = z.object({
  name: z.string().min(1).max(60),
  role: z.string().max(40).default(''),
  stats: z.object(Object.fromEntries(STATS.map(k => [k, z.number().int().min(0).max(20)])) as Record<typeof STATS[number], z.ZodNumber>),
  skills: z.array(z.object({ name: z.string().min(1).max(40), stat: StatSchema, level: z.number().int().min(0).max(10) })).max(80),
  weapons: z.array(z.object({
    name: z.string().min(1).max(60), skill: z.string().min(1).max(40), damage: z.string().regex(/^\d*d\d+([+-]\d+)?$/),
    rof: z.number().int().min(1).max(5).default(1), class: z.enum(['handgun', 'smg', 'shotgun', 'rifle', 'melee', 'brawl']).optional(), notes: z.string().max(200).optional(),
  })).max(20).default([]),
  deathSaves: z.number().int().optional(),
  hp: z.number().int().min(-50).max(200),
  maxHp: z.number().int().min(1).max(200),
  armor: z.object({ head: z.number().int().min(0).max(30), body: z.number().int().min(0).max(30) }),
  armorMax: z.object({ head: z.number().int().min(0).max(30), body: z.number().int().min(0).max(30) }).optional(),
  injuries: z.array(z.object({ id: z.string().max(20), name: z.string().min(1).max(80), treated: z.boolean(), sinceDate: z.string().max(20) })).max(30).default([]),
  patchedScene: z.number().int().optional(),
  eddies: z.number().int().min(-1_000_000).max(10_000_000).optional(),
  inventory: z.array(z.object({
    id: z.string().max(30), itemId: z.string().max(60).optional(), name: z.string().min(1).max(80),
    kind: z.enum(['weapon', 'armor', 'ammo', 'gear', 'consumable', 'loot', 'explosive']), qty: z.number().int().min(0).max(999), equipped: z.boolean(),
  })).max(200).optional(),
  lifestyle: z.object({ name: z.string().max(60), rent: z.number().int().min(0).max(100_000) }).optional(),
  roleId: z.string().max(30).optional(),
  roleRank: z.number().int().min(1).max(10).optional(),
  luck: z.number().int().min(0).max(20).optional(),
  luckPrepared: z.number().int().min(0).max(20).optional(),
  ip: z.number().int().min(0).max(100_000).optional(),
  humanity: z.number().int().min(-50).max(200).optional(),
  cyberware: z.array(z.object({ id: z.string().max(30), itemId: z.string().max(60).optional(), name: z.string().min(1).max(80) })).max(40).optional(),
  rep: z.number().int().min(0).max(10).optional(),
  lastChanceDate: z.string().max(20).optional(),
  lifepath: z.array(z.object({ label: z.string().max(40), text: z.string().max(300) })).max(12).optional(),
  buffs: z.array(z.object({ name: z.string().max(80), skills: z.array(z.string().max(40)).max(10), value: z.number().int().min(-5).max(5), scene: z.number().int(), crash: z.number().int().min(0).max(5) })).max(10).optional(),
  confiscated: z.array(z.object({ name: z.string().max(60), skill: z.string().max(40), damage: z.string().max(12), rof: z.number().int(), class: z.enum(['handgun', 'smg', 'shotgun', 'rifle', 'melee', 'brawl']).optional(), notes: z.string().max(200).optional() })).max(20).optional(),
  notes: z.string().max(4000).default(''),
})

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('oracle.ask'), question: z.string().max(500).default(''), likelihood: z.string().max(40), oracleId: TableId.optional() }),
  z.object({ type: z.literal('table.roll'), tableId: TableId, reason: Reason, by: z.enum(['gm', 'cue', 'you']).optional() }),
  z.object({ type: z.literal('player.act'), text: z.string().min(1).max(2000) }),
  z.object({
    type: z.literal('check'),
    skill: z.string().min(1).max(40),
    /** only used when the PC lacks the skill (unskilled: STAT + 0) */
    stat: StatSchema.optional(),
    difficulty: z.enum(Object.keys(DIFFICULTY_DV) as [Difficulty, ...Difficulty[]]).optional(),
    dv: z.number().int().min(1).max(40).optional(),
    reason: Reason,
  }).refine(a => a.difficulty || a.dv, 'difficulty or dv required'),
  z.object({ type: z.literal('pc.set'), pc: PcSchema }),
  z.object({ type: z.literal('combat.start'), npcIds: z.array(z.string()).max(30).optional(), reason: Reason }),
  z.object({ type: z.literal('combat.attack'), target: z.string().optional(), weapon: z.string().max(60).optional(), aim: z.enum(['body', 'head']).default('body') }),
  z.object({ type: z.literal('combat.move'), direction: z.enum(['closer', 'away']), target: z.string().optional() }),
  z.object({ type: z.literal('combat.cover') }),
  z.object({ type: z.literal('combat.reload'), weapon: z.string().max(60).optional(), ap: z.boolean().optional() }),
  z.object({ type: z.literal('combat.autofire'), target: z.string().optional() }),
  z.object({ type: z.literal('combat.suppress') }),
  z.object({ type: z.literal('combat.throw'), itemId: z.string().max(60).optional(), target: z.string().optional() }),
  z.object({ type: z.literal('combat.advance') }),
  z.object({ type: z.literal('combat.end') }),
  z.object({ type: z.literal('combat.moveTo'), x: z.number().int().min(0).max(40), y: z.number().int().min(0).max(40) }),
  z.object({ type: z.literal('map.set'), map: MapInputSchema }),
  z.object({ type: z.literal('map.build'), spec: LayoutSpecSchema }),
  z.object({ type: z.literal('map.reuse') }),
  z.object({ type: z.literal('stealth.start'), plan: InfiltrationInputSchema }),
  z.object({ type: z.literal('stealth.attempt'), approach: z.enum(APPROACH_IDS as [Approach, ...Approach[]]) }),
  z.object({ type: z.literal('stealth.loud') }),
  z.object({ type: z.literal('stealth.move'), x: z.number().int().min(0).max(40), y: z.number().int().min(0).max(40) }),
  z.object({ type: z.literal('stealth.wait') }),
  z.object({ type: z.literal('stealth.advance') }),
  z.object({ type: z.literal('stealth.takedown'), target: z.string(), lethal: z.boolean().default(false) }),
  z.object({ type: z.literal('stealth.distract') }),
  z.object({ type: z.literal('stealth.trick'), approach: z.enum(['hack', 'bluff', 'bribe']) }),
  z.object({ type: z.literal('stealth.complete'), approach: z.enum(APPROACH_IDS as [Approach, ...Approach[]]) }),
  z.object({ type: z.literal('stealth.abort') }),
  z.object({ type: z.literal('token.move'), x: z.number().int().min(0).max(40), y: z.number().int().min(0).max(40) }),
  z.object({ type: z.literal('heal.patch') }),
  z.object({ type: z.literal('heal.npc'), id: z.string() }),
  z.object({ type: z.literal('heal.stabilize'), self: z.boolean().default(true) }),
  z.object({ type: z.literal('heal.treat'), injuryId: z.string().optional(), self: z.boolean().default(true) }),
  z.object({ type: z.literal('rest'), days: z.number().int().min(1).max(60), repairArmor: z.boolean().default(false), clinic: z.boolean().default(false), therapy: z.boolean().default(false) }),
  z.object({ type: z.literal('cyber.install'), itemId: TableId }),
  z.object({ type: z.literal('money.change'), amount: z.number().int().min(-MAX_GIG_PAYMENT).max(MAX_GIG_PAYMENT), reason: z.string().min(1).max(200) }),
  z.object({ type: z.literal('item.buy'), itemId: TableId, qty: z.number().int().min(1).max(20).default(1) }),
  z.object({ type: z.literal('item.sell'), invId: z.string(), qty: z.number().int().min(1).max(99).default(1) }),
  z.object({ type: z.literal('item.use'), invId: z.string() }),
  z.object({ type: z.literal('item.equip'), invId: z.string() }),
  z.object({ type: z.literal('item.gain'), itemId: TableId.optional(), name: z.string().min(1).max(80), qty: z.number().int().min(1).max(50).default(1), reason: z.string().max(200).default('found') }),
  z.object({ type: z.literal('item.drop'), invId: z.string(), qty: z.number().int().min(1).max(99).default(1) }),
  z.object({ type: z.literal('luck.prepare'), points: z.number().int().min(0).max(20) }),
  z.object({ type: z.literal('luck.refill') }),
  z.object({ type: z.literal('ip.award'), amount: z.number().int().min(1).max(500), reason: z.string().min(1).max(200) }),
  z.object({ type: z.literal('skill.improve'), skill: z.string().min(1).max(40), stat: StatSchema.optional() }),
  z.object({ type: z.literal('role.improve') }),
  z.object({ type: z.literal('role.set'), roleId: z.string(), rank: z.number().int().min(1).max(10).optional() }),
  z.object({ type: z.literal('lifestyle.set'), name: z.string().min(1).max(60), rent: z.number().int().min(0).max(100_000) }),
  // convenience shortcuts onto the OPSE tables
  z.object({ type: z.literal('oracle.how'), question: z.string().max(500).default('') }),
  z.object({ type: z.literal('oracle.focus'), table: z.enum(['action', 'detail', 'topic']) }),
  z.object({ type: z.literal('random.event') }),
  z.object({ type: z.literal('gm.move'), kind: z.enum(['pacing', 'failure']) }),
  z.object({ type: z.literal('scene.open'), title: z.string().min(1).max(200), intent: z.string().max(1000).default(''), locationId: z.string().optional() }),
  z.object({ type: z.literal('scene.close'), summary: z.string().max(4000).default(''), chaosDelta: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }),
  z.object({ type: z.literal('chaos.set'), value: z.number().int().min(1).max(9) }),
  z.object({ type: z.literal('scene.summarize'), no: z.number().int().min(1), summary: z.string().max(4000) }),
  z.object({ type: z.literal('scene.digest'), no: z.number().int().min(1), digest: z.string().max(3000), throughTurn: z.number().int().min(0) }),
  z.object({ type: z.literal('settings.set'), oracle: TableId }),
  z.object({
    type: z.literal('thread.add'), title: z.string().min(1).max(200), kind: z.enum(['main', 'side']).optional(),
    summary: z.string().max(800).optional(), goal: z.string().max(400).optional(), reward: z.string().max(200).optional(),
    giverId: z.string().optional(), npcIds: z.array(z.string()).max(10).optional(), locationIds: z.array(z.string()).max(10).optional(),
  }),
  z.object({ type: z.literal('thread.plan'), id: z.string(), plan: ThreadPlanSchema }),
  z.object({ type: z.literal('thread.attempt'), id: z.string(), stepId: z.string().optional(), pathId: z.string() }),
  z.object({ type: z.literal('thread.improvise'), id: z.string(), stepId: z.string().optional(), text: z.string().min(1).max(200), skill: z.string().min(1).max(40), difficulty: z.enum(Object.keys(DIFFICULTY_DV) as [Difficulty, ...Difficulty[]]) }),
  z.object({ type: z.literal('thread.planFailed'), id: z.string() }),
  z.object({ type: z.literal('gig.board') }),
  z.object({ type: z.literal('contact.call'), id: z.string(), ask: z.enum(['info', 'favor']), threadId: z.string().optional() }),
  z.object({ type: z.literal('time.set'), time: z.enum(['morning', 'day', 'evening', 'night']) }),
  z.object({ type: z.literal('crew.hire'), template: TableId, days: z.number().int().min(1).max(14).default(1) }),
  z.object({ type: z.literal('crew.recruit'), id: z.string() }),
  z.object({ type: z.literal('ally.meet'), template: TableId }),
  z.object({ type: z.literal('crew.dismiss'), id: z.string() }),
  z.object({ type: z.literal('netrun.start'), target: z.string().min(1).max(120), security: z.enum(['lax', 'standard', 'tight']).default('standard') }),
  z.object({ type: z.literal('netrun.act'), action: z.enum(['backdoor', 'slide', 'zap', 'eyedee', 'control', 'jackout']) }),
  z.object({ type: z.literal('pc.create'), character: CharacterInputSchema }),
  z.object({ type: z.literal('lifepath.roll') }),
  z.object({ type: z.literal('gig.accept'), id: z.string() }),
  z.object({ type: z.literal('gig.decline'), id: z.string() }),
  z.object({ type: z.literal('rep.change'), delta: z.number().int().min(-3).max(3), reason: z.string().min(1).max(200) }),
  z.object({ type: z.literal('thread.stepDone'), id: z.string(), note: z.string().max(300).default('') }),
  z.object({ type: z.literal('thread.update'), id: z.string(), status: z.enum(['open', 'resolved', 'abandoned']).optional(), progressDelta: z.number().int().min(-10).max(10).default(0), note: z.string().max(1000).optional(), known: z.boolean().optional() }),
  z.object({ type: z.literal('world.create'), world: WorldInputSchema }),
  z.object({ type: z.literal('location.add'), name: z.string().min(1).max(80), district: z.string().max(60).default(''), description: z.string().max(400).default(''), enter: z.boolean().default(false) }),
  z.object({ type: z.literal('location.enter'), id: z.string() }),
  z.object({ type: z.literal('location.note'), id: z.string(), note: z.string().min(1).max(500) }),
  z.object({ type: z.literal('location.safe'), id: z.string(), safe: z.boolean() }),
  z.object({ type: z.literal('location.vendor'), id: z.string(), vendor: z.enum(VENDOR_TYPES as [VendorType, ...VendorType[]]).nullable() }),
  z.object({ type: z.literal('cyber.remove'), id: z.string() }),
  z.object({
    type: z.literal('npc.update'), id: z.string(), attitude: z.enum(ATTITUDES as [Attitude, ...Attitude[]]).optional(),
    locationId: z.string().optional(), factionId: z.string().optional(), known: z.boolean().optional(),
    description: z.string().max(400).optional(), status: z.enum(['active', 'fled', 'down', 'dead']).optional(), note: z.string().max(500).optional(),
    hostile: z.boolean().optional(),
  }),
  z.object({ type: z.literal('faction.update'), id: z.string(), attitude: z.enum(ATTITUDES as [Attitude, ...Attitude[]]).optional(), known: z.boolean().optional(), note: z.string().max(500).optional() }),
  z.object({
    type: z.literal('npc.add'), name: z.string().min(1).max(100), role: z.string().max(100).optional(), description: z.string().max(400).optional(),
    locationId: z.string().optional(), factionId: z.string().optional(), attitude: z.enum(ATTITUDES as [Attitude, ...Attitude[]]).optional(),
  }),
  z.object({ type: z.literal('npc.spawn'), template: TableId, count: z.number().int().min(1).max(20).default(1), name: z.string().max(100).optional(), reason: Reason }),
  z.object({ type: z.literal('npc.note'), id: z.string(), note: z.string().min(1).max(1000) }),
  z.object({ type: z.literal('dice.roll'), expr: z.string().max(20), label: z.string().max(100).optional() }),
])
export type Action = z.infer<typeof ActionSchema>

export interface DispatchResult {
  state: GameState
  events: GameEvent[]
}

export class ActionError extends Error {}

interface Ctx {
  s: GameState
  rng: Rng
  content: ContentRegistry
  events: GameEvent[]
}

/** Ids of the tables the built-in shortcuts use (all from the core pack). */
export const T = {
  focus: { action: 'opse.action-focus', detail: 'opse.detail-focus', topic: 'opse.topic-focus' },
  how: 'opse.how',
  randomEvent: 'opse.random-event',
  pacing: 'opse.pacing-move',
  failure: 'opse.failure-move',
  complication: 'opse.scene-complication',
  altered: 'opse.altered-scene',
} as const

/** Pure: same (state, action, content) in → same (state, events) out. */
export function dispatch(prev: GameState, action: Action, content: ContentRegistry): DispatchResult {
  setRules(content.rules)
  const s = migrateState(structuredClone(prev))
  const ctx: Ctx = { s, rng: createRng(s.rngState), content, events: [] }
  if (s.pc.dead && DEAD_BLOCKED.test(action.type)) throw new ActionError(`${s.pc.name} is dead. Make a new character to go on.`)

  try {
    handlers[action.type](ctx, action as never)
    // world rules that run after anything: fights started by thread paths, deadlines
    resolvePendingFights(ctx, threadDeps(ctx))
    checkDeadlines(ctx, threadDeps(ctx))
    if (s.gigOffers?.length) s.gigOffers = s.gigOffers.filter(o => o.expires >= s.date)
    // a failed death save is the end
    if ((ctx.s.pc.deathSaves ?? 0) < 0 && !ctx.s.pc.dead) {
      const killer = [...ctx.events].reverse().find(e => e.type === 'TakenOut' && e.fate === 'finished') as { by: string } | undefined
      const lastHit = [...ctx.events].reverse().find(e => e.type === 'DamageDealt' && e.target === 'pc') as { attacker: string } | undefined
      ctx.s.pc.dead = true
      ctx.s.pc.killedBy = killer?.by ?? (lastHit ? ctx.s.npcs.find(n => n.id === lastHit.attacker)?.name : undefined)
      ctx.s.combat = null
      ctx.events.push({ type: 'Flatlined', name: ctx.s.pc.name, killedBy: ctx.s.pc.killedBy })
    }
    heatFromEvents(ctx.s, ctx.events, (t) => {
      const id = newId(ctx, 't')
      ctx.s.threads.push({ ...t, id, status: 'open', progress: 0, notes: [] })
      ctx.events.push({ type: 'ThreadAdded', id, title: t.title })
      return id
    })
    clocksFromEvents(ctx.s, ctx.rng, ctx.events, { deadEnd: (t, why) => deadEnd(ctx, threadDeps(ctx), t, why) })
    // people who stepped in for one fight go back to their lives
    if (!s.combat) for (const n of s.npcs) if (n.tempAlly) { n.tempAlly = false; n.ally = false }
    // hired crew leave when the contract runs out (not mid-fight); the dead are gone
    for (const c of [...(s.crew ?? [])]) {
      const n = s.npcs.find(x => x.id === c.npcId)
      if (!n || n.status === 'dead') leaveCrew(ctx, c.npcId, 'gone')
      else if (c.until && s.date > c.until && !s.combat) leaveCrew(ctx, c.npcId, 'contract over')
    }
  }
  catch (e) {
    if (e instanceof ActionError) throw e
    if (e instanceof CombatError || e instanceof HealError || e instanceof EconomyError || e instanceof CyberError || e instanceof ThreadError || e instanceof GigError || e instanceof NetError || e instanceof ContactError) throw new ActionError(e.message)
    // content errors (unknown table etc.) are the caller's problem, not a crash
    throw new ActionError((e as Error).message)
  }

  s.turn += 1
  s.rngState = ctx.rng.state()
  return { state: s, events: ctx.events }
}

// ---- helpers ----

function newId(ctx: Ctx, prefix: string) {
  ctx.s.idCounter += 1
  return `${prefix}${ctx.s.idCounter}`
}

/** Draw a non-joker card. A joker reshuffles and (outside a random event) triggers one — OPSE rule. */
function drawCard(ctx: Ctx, jokerTriggersEvent: boolean): Exclude<Card, { joker: true }> {
  for (;;) {
    if (ctx.s.deck.length === 0) {
      ctx.s.deck = newShuffledDeck(ctx.rng)
      ctx.events.push({ type: 'DeckShuffled', reason: 'deck empty' })
    }
    const card = ctx.s.deck.pop()!
    if (!card.joker) return card
    ctx.events.push({ type: 'JokerDrawn' })
    ctx.s.deck = newShuffledDeck(ctx.rng)
    ctx.events.push({ type: 'DeckShuffled', reason: 'joker' })
    if (jokerTriggersEvent) emitTable(ctx, T.randomEvent, false)
  }
}

function roller(ctx: Ctx, jokerTriggersEvent: boolean, tableId: string): TableResult {
  return rollTable({
    rng: ctx.rng,
    content: ctx.content,
    drawCard: () => drawCard(ctx, jokerTriggersEvent),
    suitDomain: c => SUIT_DOMAIN[c.suit],
  }, tableId)
}

function emitTable(ctx: Ctx, tableId: string, jokerTriggersEvent = true, reason?: string, by?: 'gm' | 'cue' | 'you'): TableResult {
  // Random events never chain into more random events via jokers.
  const r = roller(ctx, jokerTriggersEvent && tableId !== T.randomEvent, tableId)
  ctx.events.push({
    type: 'TableRolled', tableId: r.tableId, tableName: r.tableName, text: r.text, trace: r.trace,
    domain: r.domain, spawns: r.spawns.map(({ template, count }) => ({ template, count })), reason, by,
  })
  if (r.eddies) changeMoney(econCtx(ctx), r.eddies, r.tableName)
  for (const it of r.items) gainItem(econCtx(ctx), it, ctx.content.item(it)?.name ?? it, 1, r.tableName)
  return r
}

/** House rule: chaos shifts the altered-scene threshold (OPSE default is 5+ on a d6). */
export function alteredThreshold(chaos: number) {
  return chaos <= 3 ? 6 : chaos >= 7 ? 4 : 5
}

function findThread(ctx: Ctx, id: string) {
  const t = ctx.s.threads.find(x => x.id === id)
  if (!t) throw new ActionError(`No thread ${id}`)
  return t
}

function findNpc(ctx: Ctx, id: string) {
  const n = ctx.s.npcs.find(x => x.id === id)
  if (!n) throw new ActionError(`No NPC ${id}`)
  return n
}

function spawnNpcs(ctx: Ctx, template: string, count: number, reason?: string, nameOverride?: string, scale = false): Npc[] {
  const tpl = ctx.content.npc(template)
  if (!tpl) throw new ActionError(`Unknown NPC template "${template}"`)
  let hp = tpl.hp
  if (scale) {
    const sc = scaleEncounter(ctx.s, ctx.content, tpl.tier, count)
    if (sc.count !== count || sc.hpFactor < 1) ctx.events.push({ type: 'EncounterScaled', template: tpl.name, from: count, to: sc.count, hpFactor: sc.hpFactor, strength: Math.round(sc.strength * 100) / 100 })
    count = sc.count
    hp = Math.max(1, Math.round(tpl.hp * sc.hpFactor))
  }
  const base = nameOverride || tpl.name
  const existing = ctx.s.npcs.filter(n => n.templateId === tpl.id).length
  const made: Npc[] = []
  for (let i = 0; i < count; i++) {
    const id = newId(ctx, 'n')
    const name = count === 1 && !existing ? base : `${base} #${existing + i + 1}`
    const npc: Npc = {
      id, name, role: tpl.name, notes: [], lastSeenScene: ctx.s.scene?.no,
      templateId: tpl.id, tier: tpl.tier, hp, maxHp: hp, armor: { ...tpl.armor }, status: 'active', hostile: true,
    }
    ctx.s.npcs.push(npc)
    made.push(npc)
    const map = ctx.s.scene?.map
    if (map) ensureOnMap(map, ctx.rng, id, ctx.rng.die(2) === 1 ? 'close' : 'medium')
  }
  ctx.events.push({ type: 'NpcSpawned', template: tpl.id, ids: made.map(n => n.id), names: made.map(n => n.name), tier: tpl.tier, hp: tpl.hp, reason })
  return made
}

/** Map a generic likelihood hint onto whatever the campaign's oracle offers. */
function oracleLikelihood(ctx: Ctx, hint: 'likely' | 'even' | 'unlikely') {
  const o = ctx.content.oracle(ctx.s.settings.oracle)!
  const ids = o.likelihoods.map(l => l.id)
  if (ids.includes(hint)) return hint
  return ids[Math.floor(ids.length / 2)]!
}

function tactical(ctx: Ctx) {
  const inf = ctx.s.stealth
  const map = ctx.s.scene?.map
  if (!inf || inf.status !== 'active') throw new ActionError('No infiltration under way')
  if (!inf.tactical || !map?.tokens.pc) throw new ActionError('This infiltration has no map: choose an approach instead')
  return { inf, map }
}
const activeGuardIds = (ctx: Ctx) => (ctx.s.stealth?.guardIds ?? []).filter(id => ctx.s.npcs.find(n => n.id === id)?.status === 'active')
const nameOf = (ctx: Ctx) => (id: string) => ctx.s.npcs.find(n => n.id === id)?.name ?? id

/** After the player's action: guards move, maybe find bodies, then anyone watching your cell gets a chance to spot you. */
function endStealthTurn(ctx: Ctx, skipDetection = false) {
  const inf = ctx.s.stealth!
  const map = ctx.s.scene!.map!
  if (inf.status !== 'active') return
  inf.turns = (inf.turns ?? 0) + 1
  const guards = activeGuardIds(ctx)
  const before = inf.alert
  guardsAct(map, inf, guards, ctx.rng)
  for (const { body, by } of bodiesSpotted(map, inf, guards)) {
    inf.bodiesFound = [...(inf.bodiesFound ?? []), body]
    inf.alert = clampAlert(inf.alert + 2)
    investigate(inf, [by], map.tokens[body]!)
    ctx.events.push({ type: 'BodyFound', body, bodyName: nameOf(ctx)(body), by, byName: nameOf(ctx)(by) })
    const called = radio(map, inf, guards, [by], map.tokens[body]!)
    if (called.length) ctx.events.push({ type: 'GuardsRadioed', by: nameOf(ctx)(by), called: called.map(nameOf(ctx)), what: 'a body' })
  }
  alertEvent(ctx.events, before, inf.alert, 'a body was found')
  if (!skipDetection) {
    const pc = map.tokens.pc!
    const seenBy = watchers(map, inf, guards, pc)
    if (seenBy.length) {
      const g = seenBy[0]!
      const close = distance(map.tokens[g]!, pc) <= 2
      const dv = stageDv(inf, 'sneak', isNight(ctx.s)) + (close ? 2 : 0) + (seenBy.length - 1)
      const c = pcCheck(healCtx(ctx), 'Stealth', { dv, reason: `staying unseen by ${nameOf(ctx)(g)}` })
      const b2 = inf.alert
      const spotted = !c.success && (c.crit === 'failure' || c.margin <= -5)
      if (!c.success) {
        inf.alert = clampAlert(inf.alert + (spotted ? 3 : 1))
        investigate(inf, seenBy, pc)
        inf.lastSeen = { ...pc }
        if (spotted || inf.alert >= 2) {
          const called = radio(map, inf, guards, seenBy, pc)
          if (called.length) ctx.events.push({ type: 'GuardsRadioed', by: nameOf(ctx)(g), called: called.map(nameOf(ctx)), what: spotted ? 'an intruder' : 'movement' })
        }
      }
      ctx.events.push({ type: 'Detection', guard: g, guardName: nameOf(ctx)(g), success: c.success, dv, total: c.total, spotted })
      alertEvent(ctx.events, b2, inf.alert, spotted ? `${nameOf(ctx)(g)} spotted you` : `${nameOf(ctx)(g)} noticed something`)
    }
  }
  // progress through the stages as you get closer to the objective
  if (inf.target && inf.start) {
    const total = Math.max(1, distance(inf.start, inf.target))
    const done = 1 - distance(map.tokens.pc!, inf.target) / total
    const stage = Math.min(inf.stages.length - 1, Math.max(inf.stage, Math.floor(done * inf.stages.length)))
    while (inf.stage < stage) {
      ctx.events.push({ type: 'StageCleared', stage: inf.stage + 1, title: inf.stages[inf.stage]!.title, next: inf.stages[inf.stage + 1]?.title })
      inf.stage += 1
    }
  }
  if (inf.alert >= 6) goLoud(ctx, 'lockdown')
}

/** The infiltration turns into a fight: guards notice, turn hostile, and combat starts on the same map. */
function goLoud(ctx: Ctx, why: string) {
  const inf = ctx.s.stealth!
  const before = inf.alert
  inf.alert = 6
  inf.status = 'loud'
  alertEvent(ctx.events, before, 6, why)
  ctx.events.push({ type: 'InfiltrationEnded', outcome: 'loud', objective: inf.objective })
  const guards = ctx.s.npcs.filter(n => inf.guardIds.includes(n.id) && n.status === 'active')
  for (const g of guards) { g.hostile = true; g.notes.push('raised the alarm') }
  if (guards.length && !ctx.s.combat) startCombat(combatCtx(ctx), guards.map(g => g.id))
}

/** Put a map on the current scene and place everyone who's here on it. */
function installMap(ctx: Ctx, map: SceneMap, source: 'built' | 'saved' | 'manual', place?: string, notes?: string[]) {
  const scene = ctx.s.scene!
  const sceneNo = scene.no
  const here = new Set([
    ...(ctx.s.combat?.order.map(c => c.id).filter(id => id !== 'pc') ?? []),
    ...ctx.s.npcs.filter(n => n.status !== 'dead' && n.lastSeenScene === sceneNo).map(n => n.id),
  ])
  for (const id of Object.keys(map.tokens)) if (id !== 'pc' && !here.has(id)) delete map.tokens[id]
  for (const id of here) {
    const band = ctx.s.combat?.order.find(c => c.id === id)?.band ?? 'close'
    ensureOnMap(map, ctx.rng, id, band)
  }
  scene.map = map
  if (ctx.s.combat) syncFromMap(combatCtx(ctx))
  ctx.events.push({ type: 'MapSet', w: map.w, h: map.h, features: map.features.length, source, place, notes: notes?.length ? notes : undefined })
}

/** Arriving somewhere: use its saved map if it has one, otherwise drop the old place's map. */
function mapForArrival(ctx: Ctx, locationId: string) {
  const scene = ctx.s.scene
  if (!scene) return
  scene.locationId = locationId
  const place = findLocation(ctx.s, locationId)
  if (place?.mapLayout) installMap(ctx, mapFromLayout(place.mapLayout), 'saved', place.name)
  else scene.map = undefined
}

const MAX_CREW = 3
/** eddies per day to hire help, by how good they are */
const HIRE_RATE: Record<string, number> = { mook: 120, lieutenant: 300, miniboss: 700 }

function leaveCrew(ctx: Ctx, npcId: string, reason: string) {
  ctx.s.crew = (ctx.s.crew ?? []).filter(c => c.npcId !== npcId)
  const n = ctx.s.npcs.find(x => x.id === npcId)
  if (!n) return
  n.ally = false
  ctx.events.push({ type: 'CrewLeft', id: n.id, name: n.name, reason })
}

/** What a dead character can't do. */
const DEAD_BLOCKED = /^(combat\.|stealth\.|netrun\.|item\.|heal\.|rest$|check$|thread\.(attempt|improvise)|gig\.|crew\.|cyber\.|location\.enter|token\.move|luck\.|skill\.improve|role\.improve)/

/** The old character goes into the memorial; the world carries on for the next one. */
function succession(ctx: Ctx, old: GameState['pc'], nextName: string) {
  const s = ctx.s
  ;(s.fallen ??= []).push({ name: old.name, role: old.role, date: s.date, killedBy: old.killedBy, rep: old.rep ?? 0, turn: s.turn })
  for (const t of s.threads) if (t.status === 'open' && (t.title.startsWith('Personal:') || t.wanted || t.gig)) { t.status = 'abandoned'; t.notes.push(`${old.name} died`) }
  for (const c of [...(s.crew ?? [])]) leaveCrew(ctx, c.npcId, `${old.name} is gone`)
  s.heat = {}
  s.combat = null
  s.stealth = null
  s.netrun = null
  let avengeThreadId: string | undefined
  if (old.killedBy) {
    avengeThreadId = addThread(ctx, `Avenge ${old.name}`, `${old.name} (${old.role}) died at the hands of ${old.killedBy} on ${s.date}. ${nextName} knew them.`, `Find out who sent ${old.killedBy}, and make it right`, { locationIds: undefined })
  }
  ctx.events.push({ type: 'Succession', fallen: old.name, next: nextName, avengeThreadId })
}

function addThread(ctx: Ctx, title: string, summary: string, goal: string, extra: Partial<Thread> = {}) {
  const id = newId(ctx, 't')
  ctx.s.threads.push({ id, title, status: 'open', progress: 0, notes: [], kind: 'side', summary, goal, known: true, locationIds: ctx.s.locationId ? [ctx.s.locationId] : undefined, ...extra })
  ctx.events.push({ type: 'ThreadAdded', id, title })
  return id
}

function threadDeps(ctx: Ctx): ThreadDeps {
  return {
    check: (skill, difficulty, reason) => pcCheck(healCtx(ctx), skill, { difficulty, reason }).success,
    pay: (amount, reason) => changeMoney(econCtx(ctx), -amount, reason),
    payReward: (amount, reason) => changeMoney(econCtx(ctx), amount, reason),
    takeItem: (name) => {
      const inv = (ctx.s.pc.inventory ?? []).find(i => i.qty > 0 && (i.itemId === name || i.name.toLowerCase() === name.toLowerCase() || i.name.toLowerCase().includes(name.toLowerCase())))
      if (!inv) return false
      loseItem(econCtx(ctx), inv.id, 1, 'handed over')
      return true
    },
    fight: (template, count, reason) => {
      const foes = spawnNpcs(ctx, template, count, reason, undefined, true)
      startCombat(combatCtx(ctx), foes.map(n => n.id))
    },
    newThread: (title, summary, goal) => addThread(ctx, title, summary, goal),
    awardIp: (amount, reason) => awardIp(ctx.s, ctx.events, amount, reason),
    settleGig: (t) => {
      const r = settleGig(ctx.s, t, ctx.rng, ctx.events)
      if (r.stiffed) addThread(ctx, `Collect from ${t.gig?.client ?? 'the client'}`, `They paid half for "${t.title}" and stopped answering.`, `Get the other ${(t.pay ?? 0) - r.paid}eb, or make an example`, { pay: (t.pay ?? 0) - r.paid })
      return r.paid
    },
    gigFailed: t => changeRep(ctx.s, ctx.events, -1, `failed: ${t.title}`),
  }
}

function healCtx(ctx: Ctx): HealCtx {
  return { s: ctx.s, rng: ctx.rng, events: ctx.events, newId: prefix => newId(ctx, prefix), content: ctx.content }
}

function econCtx(ctx: Ctx): EconCtx {
  return { s: ctx.s, rng: ctx.rng, events: ctx.events, content: ctx.content, newId: prefix => newId(ctx, prefix) }
}

function combatCtx(ctx: Ctx): CombatCtx {
  return {
    s: ctx.s, rng: ctx.rng, content: ctx.content, events: ctx.events,
    ask: (question, hint) => {
      const oracle = ctx.content.oracle(ctx.s.settings.oracle)
      if (!oracle) throw new ActionError(`Unknown oracle "${ctx.s.settings.oracle}"`)
      const r = askOracle(ctx.rng, oracle, oracleLikelihood(ctx, hint))
      ctx.events.push({ type: 'OracleAsked', question, ...r })
      return r.answer === 'yes'
    },
    spawn: (template, count, reason) => spawnNpcs(ctx, template, count, reason),
    heal: healCtx(ctx),
    newThread: (t) => {
      const id = newId(ctx, 't')
      ctx.s.threads.push({ ...t, id, status: 'open', progress: 0, notes: [] })
      ctx.events.push({ type: 'ThreadAdded', id, title: t.title })
      return id
    },
  }
}

// ---- handlers ----

type Handlers = { [K in Action['type']]: (ctx: Ctx, a: Extract<Action, { type: K }>) => void }

const handlers: Handlers = {
  'oracle.ask': (ctx, a) => {
    const id = a.oracleId ?? ctx.s.settings.oracle
    const oracle = ctx.content.oracle(id)
    if (!oracle) throw new ActionError(`Unknown oracle "${id}"`)
    ctx.events.push({ type: 'OracleAsked', question: a.question, ...askOracle(ctx.rng, oracle, a.likelihood) })
  },

  'table.roll': (ctx, a) => {
    if (!ctx.content.table(a.tableId)) throw new ActionError(`Unknown table "${a.tableId}"`)
    emitTable(ctx, a.tableId, true, a.reason, a.by ?? 'you')
  },

  'player.act': (ctx, a) => {
    ctx.events.push({ type: 'PlayerActed', text: a.text })
  },

  'check': (ctx, a) => {
    pcCheck(healCtx(ctx), a.skill, { stat: a.stat, difficulty: a.difficulty, dv: a.dv, reason: a.reason })
  },

  // In a fight, healing takes your turn; enemies act afterwards.
  'heal.patch': (ctx) => { patchUp(healCtx(ctx)); if (ctx.s.combat) advance(combatCtx(ctx)) },
  'heal.stabilize': (ctx, a) => { stabilize(healCtx(ctx), a.self ?? true); if (ctx.s.combat) advance(combatCtx(ctx)) },
  'heal.treat': (ctx, a) => { treatInjury(healCtx(ctx), a.injuryId, a.self ?? true); if (ctx.s.combat) advance(combatCtx(ctx)) },
  /** First aid on a downed NPC: DV 13; success brings them round at 1 HP (conscious, not fighting). */
  'heal.npc': (ctx, a) => {
    const n = findNpc(ctx, a.id)
    if (n.status !== 'down') throw new ActionError(`${n.name} isn't down`)
    const c = pcCheck(healCtx(ctx), 'First Aid', { dv: 13, reason: `keeping ${n.name} alive`, ignoreWounds: true })
    if (c.success) {
      n.hp = 1
      n.hostile = false
      n.status = 'active'
      ctx.events.push({ type: 'NpcUpdated', id: n.id, name: n.name, changes: ['brought round: conscious, 1 HP, no fight left in them'] })
    }
    if (ctx.s.combat) advance(combatCtx(ctx))
  },
  /** Downtime. Clinic: pay per day, heal twice as fast, injuries get treated. Armor repair: pay per missing SP. Rent comes due on the 1st. */
  'rest': (ctx, a) => {
    const ec = econCtx(ctx)
    const repairArmor = a.repairArmor ?? false
    const fee = (a.clinic ? clinicCost(a.days) : 0) + (repairArmor ? repairCost(ctx.s) : 0) + (a.therapy ? a.days * THERAPY_COST_PER_DAY : 0)
    if (fee > (ctx.s.pc.eddies ?? 0)) throw new ActionError(`That costs ${fee}eb and you have ${ctx.s.pc.eddies ?? 0}eb`)
    const from = ctx.s.date
    if (a.clinic) {
      for (const inj of ctx.s.pc.injuries ?? []) inj.treated = true
      ctx.s.pc.hp = Math.min(ctx.s.pc.maxHp, ctx.s.pc.hp + a.days * ctx.s.pc.stats.BODY) // the clinic doubles daily healing
    }
    if (repairArmor && repairCost(ctx.s)) changeMoney(ec, -repairCost(ctx.s), 'armor repairs')
    if (a.clinic) changeMoney(ec, -clinicCost(a.days), `${a.days} day${a.days > 1 ? 's' : ''} at a ripperdoc clinic`)
    if (a.therapy) changeMoney(ec, -a.days * THERAPY_COST_PER_DAY, `${a.days} day${a.days > 1 ? 's' : ''} of therapy`)
    rest(healCtx(ctx), a.days, repairArmor)
    if (a.therapy) therapy(econCtx(ctx) as CyberCtx, a.days)
    chargeRent(ec, from, addDays(from, a.days))
    if (ctx.s.time !== 'morning') { const from = phaseOf(ctx.s); ctx.s.time = 'morning'; ctx.events.push({ type: 'TimeChanged', from, to: 'morning', reason: 'you wake up' }) }
  },
  'cyber.remove': (ctx, a) => removeImplant(econCtx(ctx) as CyberCtx, a.id),
  'cyber.install': (ctx, a) => install(econCtx(ctx) as CyberCtx, a.itemId),
  'money.change': (ctx, a) => changeMoney(econCtx(ctx), a.amount, a.reason),
  'item.buy': (ctx, a) => buy(econCtx(ctx), a.itemId, a.qty ?? 1),
  'item.sell': (ctx, a) => sell(econCtx(ctx), a.invId, a.qty ?? 1),
  'item.use': (ctx, a) => { useItem(econCtx(ctx), a.invId); if (ctx.s.combat) advance(combatCtx(ctx)) },
  'item.equip': (ctx, a) => equipArmor(econCtx(ctx), a.invId),
  'item.gain': (ctx, a) => gainItem(econCtx(ctx), a.itemId, a.name, a.qty ?? 1, a.reason ?? 'found'),
  'item.drop': (ctx, a) => loseItem(econCtx(ctx), a.invId, a.qty ?? 1, 'dropped'),
  'luck.prepare': (ctx, a) => {
    const pts = Math.min(a.points, ctx.s.pc.luck ?? 0)
    ctx.s.pc.luckPrepared = pts
    if (pts) ctx.events.push({ type: 'LuckSpent', amount: 0, on: `${pts} set aside for the next roll`, left: ctx.s.pc.luck ?? 0 })
  },
  'luck.refill': (ctx) => {
    ctx.s.pc.luck = luckMax(ctx.s)
    ctx.s.pc.luckPrepared = 0
    ctx.events.push({ type: 'LuckRefilled', luck: ctx.s.pc.luck })
  },
  'ip.award': (ctx, a) => awardIp(ctx.s, ctx.events, a.amount, a.reason),
  'skill.improve': (ctx, a) => {
    const pc = ctx.s.pc
    let sk = pc.skills.find(k => k.name.toLowerCase() === a.skill.toLowerCase())
    if (!sk) {
      const stat = a.stat ?? statForSkill(a.skill)
      if (!stat) throw new ActionError(`Which stat does ${a.skill} use?`)
      sk = { name: a.skill, stat, level: 0 }
      pc.skills.push(sk)
    }
    if (sk.level >= MAX_SKILL) throw new ActionError(`${sk.name} is already at ${MAX_SKILL}`)
    const cost = skillCost(sk.level + 1, sk.name)
    if ((pc.ip ?? 0) < cost) throw new ActionError(`${sk.name} ${sk.level + 1} costs ${cost} IP; you have ${pc.ip ?? 0}`)
    pc.ip = (pc.ip ?? 0) - cost
    sk.level += 1
    ctx.events.push({ type: 'Improved', what: sk.name, from: sk.level - 1, to: sk.level, cost, ipLeft: pc.ip })
  },
  'role.improve': (ctx) => {
    const pc = ctx.s.pc
    const rank = pc.roleRank ?? 4
    if (rank >= MAX_RANK) throw new ActionError(`Rank is already ${MAX_RANK}`)
    const cost = rankCost(rank + 1)
    if ((pc.ip ?? 0) < cost) throw new ActionError(`Rank ${rank + 1} costs ${cost} IP; you have ${pc.ip ?? 0}`)
    pc.ip = (pc.ip ?? 0) - cost
    pc.roleRank = rank + 1
    ctx.events.push({ type: 'Improved', what: `${pc.role} rank`, from: rank, to: rank + 1, cost, ipLeft: pc.ip })
  },
  'role.set': (ctx, a) => {
    const r = ROLES.find(x => x.id === a.roleId)
    if (!r) throw new ActionError(`Unknown role ${a.roleId}`)
    ctx.s.pc.roleId = r.id
    ctx.s.pc.role = r.name
    if (a.rank) ctx.s.pc.roleRank = a.rank
    ctx.events.push({ type: 'PcUpdated', name: `${ctx.s.pc.name}: ${r.name} rank ${ctx.s.pc.roleRank}` })
  },
  'lifestyle.set': (ctx, a) => {
    ctx.s.pc.lifestyle = { name: a.name, rent: a.rent }
    ctx.events.push({ type: 'ItemEquipped', name: a.name, detail: `new place to live, ${a.rent}eb/month` })
  },

  'pc.set': (ctx, a) => {
    ctx.s.pc = a.pc
    ctx.events.push({ type: 'PcUpdated', name: a.pc.name })
  },

  'oracle.how': (ctx) => { emitTable(ctx, T.how) },
  'oracle.focus': (ctx, a) => { emitTable(ctx, T.focus[a.table]) },
  'random.event': (ctx) => { emitTable(ctx, T.randomEvent) },
  'gm.move': (ctx, a) => { emitTable(ctx, a.kind === 'pacing' ? T.pacing : T.failure) },

  'scene.open': (ctx, a) => {
    sceneChangedForBuffs(ctx.s, ctx.events, (ctx.s.scenes.at(-1)?.no ?? ctx.s.scene?.no ?? 0) + 1)
    if (ctx.s.scene) throw new ActionError('Close the current scene first')
    const complication = roller(ctx, true, T.complication)
    const alteredDie = ctx.rng.die(6)
    const threshold = alteredThreshold(ctx.s.chaos)
    const altered = alteredDie >= threshold ? roller(ctx, true, T.altered) : null
    const no = ctx.s.scenes.length + 1
    const locationId = a.locationId && findLocation(ctx.s, a.locationId) ? a.locationId : ctx.s.locationId
    ctx.s.scene = { no, title: a.title, intent: a.intent, complication: complication.text, altered: altered?.text, openedAtTurn: ctx.s.turn, locationId }
    ctx.events.push({
      type: 'SceneOpened', no, title: a.title, intent: a.intent,
      complication: complication.text, alteredDie, alteredThreshold: threshold, altered: altered?.text ?? null,
    })
    if (a.locationId && findLocation(ctx.s, a.locationId)) enterLocation(ctx, a.locationId)
    if (ctx.s.scene?.locationId && findLocation(ctx.s, ctx.s.scene.locationId)?.mapLayout) mapForArrival(ctx, ctx.s.scene.locationId)
    // the heat catches up: hostiles show up (the GM decides how it plays out)
    const trouble = heatTrouble(ctx.s, ctx.rng, ctx.events)
    if (trouble) spawnNpcs(ctx, trouble.template, trouble.count, `heat: ${trouble.who}`, undefined, true)
  },

  'scene.close': (ctx, a) => {
    advancePhase(ctx.s, ctx.events, 1, 'the scene is over')
    const scene = ctx.s.scene
    if (!scene) throw new ActionError('No open scene')
    scene.closedAtTurn = ctx.s.turn
    scene.summary = a.summary
    ctx.s.scenes.push(scene)
    ctx.s.scene = null
    const from = ctx.s.chaos
    ctx.s.chaos = clampChaos(from + a.chaosDelta)
    ctx.events.push({ type: 'SceneClosed', no: scene.no, summary: a.summary, chaosDelta: ctx.s.chaos - from, chaos: ctx.s.chaos })
  },

  'world.create': (ctx, a) => {
    try { createWorld(ctx, a.world) }
    catch (e) { throw new ActionError((e as Error).message) }
  },

  'location.add': (ctx, a) => {
    const existing = ctx.s.locations.find(l => l.name.toLowerCase() === a.name.toLowerCase())
    const id = existing?.id ?? newId(ctx, 'l')
    if (!existing) {
      ctx.s.locations.push({ id, name: a.name, district: a.district, description: a.description, visited: false, notes: [] })
      ctx.events.push({ type: 'LocationAdded', id, name: a.name })
    }
    if (a.enter) { enterLocation(ctx, id); mapForArrival(ctx, id); arrivedAt(ctx, threadDeps(ctx), id) }
  },

  'location.enter': (ctx, a) => {
    if (!findLocation(ctx.s, a.id)) throw new ActionError(`No location ${a.id}`)
    const moved = ctx.s.locationId !== a.id
    if (moved) travelCost(ctx.s, a.id, ctx.events, ctx.content)
    enterLocation(ctx, a.id)
    if (moved) { mapForArrival(ctx, a.id); arrivedAt(ctx, threadDeps(ctx), a.id) }
  },

  'location.safe': (ctx, a) => {
    const l = findLocation(ctx.s, a.id)
    if (!l) throw new ActionError(`No location ${a.id}`)
    l.safe = a.safe
    ctx.events.push({ type: 'SafehouseSet', id: l.id, name: l.name, safe: a.safe })
  },

  'location.vendor': (ctx, a) => {
    const l = findLocation(ctx.s, a.id)
    if (!l) throw new ActionError(`No location ${a.id}`)
    l.vendor = a.vendor ?? undefined
    ctx.events.push({ type: 'VendorSet', id: l.id, name: l.name, vendor: a.vendor })
  },

  'location.note': (ctx, a) => {
    const l = findLocation(ctx.s, a.id)
    if (!l) throw new ActionError(`No location ${a.id}`)
    // skip near-duplicates (the bookkeeper tends to restate the same fact)
    const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
    const w = words(a.note)
    const similar = l.notes.some((n) => {
      const o = words(n)
      const shared = [...w].filter(x => o.has(x)).length
      return shared / Math.max(1, Math.min(w.size, o.size)) >= 0.6
    })
    if (similar) return
    l.notes.push(a.note)
    ctx.events.push({ type: 'LocationNoted', id: l.id, name: l.name, note: a.note })
  },

  'npc.update': (ctx, a) => {
    const n = findNpc(ctx, a.id)
    const changes: string[] = []
    if (a.known && !n.known) { n.known = true; ctx.events.push({ type: 'NpcMet', id: n.id, name: n.name }) }
    if (a.attitude && a.attitude !== n.attitude) { changes.push(`attitude ${n.attitude ?? 'neutral'} → ${a.attitude}`); n.attitude = a.attitude }
    if (a.locationId && a.locationId !== n.locationId && findLocation(ctx.s, a.locationId)) { n.locationId = a.locationId; changes.push(`now at ${findLocation(ctx.s, a.locationId)!.name}`) }
    if (a.factionId && ctx.s.factions.some(f => f.id === a.factionId)) { n.factionId = a.factionId; changes.push('faction changed') }
    if (a.description) n.description = a.description
    if (a.status && a.status !== n.status) { n.status = a.status; changes.push(a.status) }
    if (a.hostile !== undefined && a.hostile !== !!n.hostile) { n.hostile = a.hostile; changes.push(a.hostile ? 'turns hostile' : 'stands down') }
    if (a.note) { n.notes.push(a.note); changes.push(a.note) }
    if (ctx.s.scene) n.lastSeenScene = ctx.s.scene.no
    if (changes.length) ctx.events.push({ type: 'NpcUpdated', id: n.id, name: n.name, changes })
  },

  'faction.update': (ctx, a) => {
    const f = ctx.s.factions.find(x => x.id === a.id)
    if (!f) throw new ActionError(`No faction ${a.id}`)
    const changes: string[] = []
    if (a.known && !f.known) { f.known = true; changes.push('discovered') }
    if (a.attitude && a.attitude !== f.attitude) { changes.push(`attitude ${f.attitude} → ${a.attitude}`); f.attitude = a.attitude }
    if (a.note) { f.notes.push(a.note); changes.push(a.note) }
    if (changes.length) ctx.events.push({ type: 'FactionUpdated', id: f.id, name: f.name, changes })
  },

  /** Rolling "scene so far" summary, written in the background after turns. */
  'scene.digest': (ctx, a) => {
    const scene = ctx.s.scene
    if (!scene || scene.no !== a.no) throw new ActionError('That scene is no longer open')
    scene.digest = a.digest
    scene.digestThroughTurn = a.throughTurn
    ctx.events.push({ type: 'SceneDigested', no: a.no, throughTurn: a.throughTurn })
  },

  'scene.summarize': (ctx, a) => {
    const scene = ctx.s.scene?.no === a.no ? ctx.s.scene : ctx.s.scenes.find(x => x.no === a.no)
    if (!scene) throw new ActionError(`No scene ${a.no}`)
    scene.summary = a.summary
    ctx.events.push({ type: 'SceneSummarized', no: a.no, summary: a.summary })
  },

  'chaos.set': (ctx, a) => {
    const from = ctx.s.chaos
    ctx.s.chaos = clampChaos(a.value)
    ctx.events.push({ type: 'ChaosChanged', from, to: ctx.s.chaos })
  },

  'settings.set': (ctx, a) => {
    if (!ctx.content.oracle(a.oracle)) throw new ActionError(`Unknown oracle "${a.oracle}"`)
    ctx.s.settings = { ...ctx.s.settings, oracle: a.oracle }
    ctx.events.push({ type: 'SettingsChanged', settings: ctx.s.settings })
  },

  'thread.add': (ctx, a) => {
    const id = newId(ctx, 't')
    const known = (ids: string[] | undefined, list: { id: string }[]) => ids?.filter(x => list.some(y => y.id === x))
    ctx.s.threads.push({
      id, title: a.title, status: 'open', progress: 0, notes: [], kind: a.kind ?? 'side', summary: a.summary, goal: a.goal, reward: a.reward,
      giverId: ctx.s.npcs.some(n => n.id === a.giverId) ? a.giverId : undefined,
      npcIds: known(a.npcIds, ctx.s.npcs), locationIds: known(a.locationIds, ctx.s.locations), known: true,
    })
    ctx.events.push({ type: 'ThreadAdded', id, title: a.title })
  },

  'thread.plan': (ctx, a) => {
    const t = findThread(ctx, a.id)
    if (t.status !== 'open') throw new ActionError(`"${t.title}" is ${t.status}`)
    applyPlan(ctx, t, a.plan)
  },
  'thread.attempt': (ctx, a) => attemptPath(ctx, threadDeps(ctx), a.id, a.stepId, a.pathId),
  'thread.improvise': (ctx, a) => improvise(ctx, threadDeps(ctx), a.id, a.stepId, a.text, a.skill, a.difficulty),
  'pc.create': (ctx, a) => {
    if (ctx.s.combat && !ctx.s.pc.dead) throw new ActionError('Not in the middle of a fight')
    const old = ctx.s.pc
    let next
    try { next = buildCharacter(a.character, ctx.content) }
    catch (e) { throw new ActionError((e as Error).message) }
    if (old.dead) succession(ctx, old, next.name)
    ctx.s.pc = next
    ctx.events.push({ type: 'CharacterCreated', name: ctx.s.pc.name, role: ctx.s.pc.role })
  },
  'lifepath.roll': (ctx) => {
    if (ctx.s.pc.lifepath?.length) throw new ActionError(`${ctx.s.pc.name} already has a past`)
    const roll = (id: string) => roller(ctx, false, id).text
    const name = () => {
      // no two people from your past share a first name
      for (let i = 0; i < 8; i++) {
        const n = `${roll('lifepath.first-name')} ${roll('lifepath.last-name')}`
        if (!ctx.s.npcs.some(x => x.name.split(' ')[0] === n.split(' ')[0])) return n
      }
      return `${roll('lifepath.first-name')} ${roll('lifepath.last-name')}`
    }
    const entries = [
      { label: 'Grew up', text: roll('lifepath.origin') },
      { label: 'Family', text: roll('lifepath.family') },
      { label: 'Seen as', text: roll('lifepath.personality') },
      { label: 'Values', text: roll('lifepath.value') },
      { label: 'Friend', text: roll('lifepath.friend') },
      { label: 'Enemy', text: roll('lifepath.enemy') },
      { label: 'Love', text: roll('lifepath.love') },
      { label: 'Goal', text: roll('lifepath.goal') },
    ]
    const people: string[] = []
    const person = (label: string, role: string, attitude: Attitude) => {
      const id = newId(ctx, 'n')
      const n = name()
      ctx.s.npcs.push({ id, name: n, role, description: `${ctx.s.pc.name}'s ${label.toLowerCase()}: ${role}`, notes: [`from ${ctx.s.pc.name}'s past`], attitude, plotRole: 'contact', known: true, status: 'active', hostile: false })
      people.push(`${n} (${label.toLowerCase()})`)
      return n
    }
    const friend = person('Friend', entries[4]!.text, 'friendly')
    entries[4]!.text = `${friend}, ${entries[4]!.text}`
    const enemy = person('Enemy', entries[5]!.text, 'hostile')
    entries[5]!.text = `${enemy}, ${entries[5]!.text}`
    if (!/^no one/.test(entries[6]!.text)) { const love = person('Love', entries[6]!.text, 'neutral'); entries[6]!.text = `${love}: ${entries[6]!.text}` }
    ctx.s.pc.lifepath = entries
    ctx.s.pc.notes = [ctx.s.pc.notes, ...entries.map(e => `${e.label}: ${e.text}`)].filter(Boolean).join('\n')
    const goal = entries[7]!.text
    addThread(ctx, `Personal: ${goal.charAt(0).toUpperCase()}${goal.slice(1)}`, `What ${ctx.s.pc.name} has wanted for years. Grew up in ${entries[0]!.text}; ${entries[1]!.text}.`, goal, { locationIds: undefined })
    ctx.events.push({ type: 'LifepathRolled', entries, people, goal })
  },
  'netrun.start': (ctx, a) => startNetrun(ctx.s, ctx.rng, ctx.content, ctx.events, a.target, a.security ?? 'standard'),
  'netrun.act': (ctx, a) => netAct({
    s: ctx.s, rng: ctx.rng, content: ctx.content, events: ctx.events,
    gainPaydata: () => gainItem(econCtx(ctx), 'data-chip', 'Data Chip', 1, 'paydata from the Net'),
    turretShot: () => {
      if (!ctx.s.combat) return null
      const foe = ctx.s.npcs.find(n => n.status === 'active' && n.hostile && ctx.s.combat!.order.some(c => c.id === n.id))
      if (!foe) return null
      const raw = roll(ctx.rng, '4d6').total
      const loss = Math.max(0, raw - (foe.armor?.body ?? 0))
      foe.hp = (foe.hp ?? 0) - loss
      if (foe.hp < 1) foe.status = 'down'
      return `turrets open up on ${foe.name}: ${loss} damage${foe.hp < 1 ? ', down' : ''}`
    },
  }, a.action),
  'contact.call': (ctx, a) => callContact(ctx.s, ctx.rng, ctx.events, a.id, a.ask, a.threadId, (q, hint) => combatCtx(ctx).ask(q, hint)),
  'time.set': (ctx, a) => { const from = phaseOf(ctx.s); ctx.s.time = a.time; ctx.events.push({ type: 'TimeChanged', from, to: a.time, reason: 'set by hand' }) },
  'crew.hire': (ctx, a) => {
    if (ctx.s.combat) throw new ActionError('Not in the middle of a fight')
    if ((ctx.s.crew ?? []).length >= MAX_CREW) throw new ActionError(`A crew of ${MAX_CREW} is all you can keep track of`)
    const t = ctx.content.npc(a.template)
    if (!t || (!HIRE_RATE[t.tier] && !t.ally)) throw new ActionError(`Nobody like that is for hire`)
    if (t.behavior.includes('machine') || (t.tier === 'boss' && !t.ally)) throw new ActionError(`${t.name} isn't for hire`)
    if (t.ally && t.ally.rate === 0) throw new ActionError(`${t.name} won't work for money: meet them and win them over`)
    if (t.ally && (ctx.s.pc.rep ?? 0) < t.ally.minRep) throw new ActionError(`${t.name} only takes calls from people with street rep ${t.ally.minRep}+ (you have ${ctx.s.pc.rep ?? 0})`)
    const days = a.days ?? 1
    const fee = (t.ally ? t.ally.rate : HIRE_RATE[t.tier]!) * days
    if ((ctx.s.pc.eddies ?? 0) < fee) throw new ActionError(`${t.name} costs ${fee}eb for ${days} day${days > 1 ? 's' : ''}; you have ${ctx.s.pc.eddies ?? 0}eb`)
    changeMoney(econCtx(ctx), -fee, `hired ${t.name} for ${days} day${days > 1 ? 's' : ''}`)
    // a named ally is one person: reuse them if you've met before
    const known = t.ally ? ctx.s.npcs.find(x => x.templateId === t.id && x.status !== 'dead') : undefined
    if (known && (ctx.s.crew ?? []).some(c => c.npcId === known.id)) throw new ActionError(`${t.name} is already with you`)
    const [n] = known ? [known] : spawnNpcs(ctx, a.template, 1, 'hired', t.ally ? t.name : `${t.name} (hired)`)
    if (known) { known.status = 'active'; if ((known.hp ?? 1) < 1) known.hp = known.maxHp }
    n!.hostile = false
    n!.ally = true
    n!.known = true
    n!.attitude = 'friendly'
    const until = addDays(ctx.s.date, days)
    ;(ctx.s.crew ??= []).push({ npcId: n!.id, until, feePerDay: t.ally ? t.ally.rate : HIRE_RATE[t.tier] })
    ctx.events.push({ type: 'CrewJoined', id: n!.id, name: n!.name, until, fee })
  },
  /** Look someone up (an ally who won't take money): they're around here now; win them over, then recruit them. */
  'ally.meet': (ctx, a) => {
    const t = ctx.content.npc(a.template)
    if (!t?.ally) throw new ActionError('No such ally')
    if ((ctx.s.pc.rep ?? 0) < t.ally.minRep) throw new ActionError(`${t.name} doesn't know who you are yet (street rep ${t.ally.minRep}+)`)
    let n = ctx.s.npcs.find(x => x.templateId === t.id && x.status !== 'dead')
    if (!n) {
      ;[n] = spawnNpcs(ctx, t.id, 1, 'met', t.name)
      n!.hostile = false
      n!.attitude = 'neutral'
    }
    n!.known = true
    n!.description = `${t.description ?? ''} ${t.ally.personality ? `(${t.ally.personality})` : ''} Wants: ${t.ally.wants ?? 'a fair deal'}.`.trim()
    if (ctx.s.locationId) n!.locationId = ctx.s.locationId
    n!.lastSeenScene = ctx.s.scene?.no
    ctx.events.push({ type: 'AllyMet', id: n!.id, name: n!.name, where: ctx.s.locations.find(l => l.id === ctx.s.locationId)?.name })
  },
  'crew.recruit': (ctx, a) => {
    const n = findNpc(ctx, a.id)
    if (n.status !== 'active') throw new ActionError(`${n.name} can't come along`)
    if (!['friendly', 'allied'].includes(n.attitude ?? '')) throw new ActionError(`${n.name} isn't close enough to you to risk their neck (needs friendly or allied)`)
    if ((ctx.s.crew ?? []).some(c => c.npcId === n.id)) throw new ActionError(`${n.name} is already with you`)
    if ((ctx.s.crew ?? []).length >= MAX_CREW) throw new ActionError(`A crew of ${MAX_CREW} is all you can keep track of`)
    n.ally = true
    n.hostile = false
    ;(ctx.s.crew ??= []).push({ npcId: n.id })
    ctx.events.push({ type: 'CrewJoined', id: n.id, name: n.name })
  },
  'crew.dismiss': (ctx, a) => {
    const n = findNpc(ctx, a.id)
    if (ctx.s.combat) throw new ActionError('Not mid-fight')
    leaveCrew(ctx, n.id, 'sent home')
  },
  'gig.board': ctx => postBoard(ctx.s, ctx.content, ctx.rng, ctx.events, p => newId(ctx, p)),
  'gig.accept': (ctx, a) => { acceptGig(ctx.s, ctx.content, a.id, ctx.events, p => newId(ctx, p)) },
  'gig.decline': (ctx, a) => { ctx.s.gigOffers = (ctx.s.gigOffers ?? []).filter(o => o.id !== a.id) },
  'rep.change': (ctx, a) => changeRep(ctx.s, ctx.events, a.delta, a.reason),
  'thread.planFailed': (ctx, a) => { findThread(ctx, a.id).planFailed = true },
  'thread.stepDone': (ctx, a) => markStepDone(ctx, threadDeps(ctx), a.id, a.note),

  'thread.update': (ctx, a) => {
    const t = findThread(ctx, a.id)
    // threads with steps advance one step at a time through the step rules
    if (t.steps?.length && a.progressDelta > 0 && t.status === 'open' && !a.status) {
      for (let i = 0; i < a.progressDelta && t.status === 'open'; i++) markStepDone(ctx, threadDeps(ctx), t.id, a.note ?? '')
      if (a.known && t.known === false) { t.known = true; ctx.events.push({ type: 'ThreadRevealed', id: t.id, title: t.title }) }
      return
    }
    const before = { progress: t.progress, status: t.status }
    if (a.status) t.status = a.status
    t.progress = Math.max(0, t.progress + a.progressDelta)
    if (a.note) t.notes.push(a.note)
    if (t.stages?.length) t.progress = Math.min(t.progress, t.stages.length)
    if (t.kind === 'main' && t.progress > before.progress && t.status === 'open') awardIp(ctx.s, ctx.events, IP.mainStage * (t.progress - before.progress), `main plot advanced: ${t.title}`)
    if (t.status === 'resolved' && before.status !== 'resolved') awardIp(ctx.s, ctx.events, t.kind === 'main' ? IP.mainResolved : IP.sideResolved, `resolved: ${t.title}`)
    if (a.known && t.known === false) { t.known = true; ctx.events.push({ type: 'ThreadRevealed', id: t.id, title: t.title }) }
    ctx.events.push({ type: 'ThreadUpdated', id: t.id, status: t.status, progress: t.progress, note: a.note })
  },

  'npc.add': (ctx, a) => {
    const id = newId(ctx, 'n')
    ctx.s.npcs.push({
      id, name: a.name, role: a.role, notes: [], lastSeenScene: ctx.s.scene?.no, description: a.description,
      locationId: findLocation(ctx.s, a.locationId ?? '') ? a.locationId : undefined,
      factionId: ctx.s.factions.some(f => f.id === a.factionId) ? a.factionId : undefined,
      attitude: a.attitude, plotRole: 'minor', known: true, status: 'active',
    })
    ctx.events.push({ type: 'NpcAdded', id, name: a.name, role: a.role })
  },

  'npc.spawn': (ctx, a) => {
    spawnNpcs(ctx, a.template, a.count, a.reason, a.name, true)
  },

  // reloading takes your turn in a fight; out of a fight it's free
  'combat.reload': (ctx, a) => { const cc = combatCtx(ctx); if (ctx.s.combat) requirePcTurnExported(cc); reload(cc, econCtx(ctx), a.weapon, a.ap ?? false); if (ctx.s.combat) advance(cc) },
  'combat.autofire': (ctx, a) => { const cc = combatCtx(ctx); requirePcTurnExported(cc); autofire(cc, a.target); advance(cc) },
  'combat.suppress': (ctx) => { const cc = combatCtx(ctx); requirePcTurnExported(cc); suppress(cc); advance(cc) },
  'combat.throw': (ctx, a) => { const cc = combatCtx(ctx); requirePcTurnExported(cc); throwGrenade(cc, econCtx(ctx), a.itemId, a.target); advance(cc) },
  'combat.start': (ctx, a) => startCombat(combatCtx(ctx), a.npcIds),
  'combat.attack': (ctx, a) => {
    const cc = combatCtx(ctx)
    pcAttack(cc, a.target, a.weapon, a.aim ?? 'body')
    if (ctx.s.combat) advance(cc)
  },
  'combat.move': (ctx, a) => {
    const cc = combatCtx(ctx)
    pcMove(cc, a.direction, a.target)
    advance(cc)
  },
  'combat.cover': (ctx) => {
    const cc = combatCtx(ctx)
    pcCover(cc)
    advance(cc)
  },
  /** end the player's turn without a combat action (e.g. after a skill check) */
  'combat.advance': ctx => advance(combatCtx(ctx)),
  'combat.end': ctx => endCombat(combatCtx(ctx)),
  'combat.moveTo': (ctx, a) => {
    const cc = combatCtx(ctx)
    pcMoveTo(cc, { x: a.x, y: a.y })
    advance(cc)
  },

  /** Start an infiltration: guards take their posts (unaware), the objective sits at the far end of the map. */
  'stealth.start': (ctx, a) => {
    if (!ctx.s.scene) throw new ActionError('Open a scene first')
    if (ctx.s.combat) throw new ActionError("Too late to sneak: you're in a fight")
    if (ctx.s.stealth?.status === 'active') throw new ActionError('An infiltration is already under way')
    const tpl = ctx.content.npc(a.plan.guardTemplate) ? a.plan.guardTemplate : 'corp-security'
    const guards = a.plan.guards ? spawnNpcs(ctx, tpl, a.plan.guards, 'on guard duty') : []
    for (const g of guards) { g.hostile = false; g.role = 'guard'; g.notes.push('on duty, unaware of the intruder') }
    const map = ctx.s.scene.map
    ctx.s.stealth = { ...a.plan, guardTemplate: tpl, stage: 0, alert: 0, camerasDown: !a.plan.cameras, status: 'active', guardIds: guards.map(g => g.id), attempts: 0, target: map ? objectivePoint(map, a.plan.objective) : undefined }
    if (map?.tokens.pc) {
      // guards start somewhere other than right on top of the intruder
      for (const g of guards) {
        const at = map.tokens[g.id]
        if (at && distance(at, map.tokens.pc) < 4) { delete map.tokens[g.id]; ensureOnMap(map, ctx.rng, g.id, 'medium') }
      }
      Object.assign(ctx.s.stealth, { tactical: true, guardState: initGuards(map, ctx.rng, guards.map(g => g.id), ctx.s.stealth.target), bodies: [], bodiesFound: [], turns: 0, start: { ...map.tokens.pc } })
    }
    ctx.events.push({ type: 'InfiltrationStarted', objective: a.plan.objective, security: a.plan.security, stages: a.plan.stages.length, guards: guards.length })
  },

  /** Try to clear the current stage with an approach. Failure raises the alert; at 6 it's a fight. */
  'stealth.attempt': (ctx, a) => {
    const inf = ctx.s.stealth
    if (!inf || inf.status !== 'active') throw new ActionError('No infiltration under way')
    const appr = APPROACHES[a.approach]
    if (a.approach === 'hack' && inf.camerasDown && !inf.cameras) throw new ActionError('There are no cameras to hack here')
    if (a.approach === 'bribe') {
      const cost = BRIBE_COST[inf.security]
      if ((ctx.s.pc.eddies ?? 0) < cost) throw new ActionError(`A bribe here costs about ${cost}eb; you have ${ctx.s.pc.eddies ?? 0}eb`)
      changeMoney(econCtx(ctx), -cost, 'bribe')
    }
    const stage = inf.stages[inf.stage]!
    const dv = stageDv(inf, a.approach, isNight(ctx.s))
    const c = pcCheck(healCtx(ctx), appr.skill, { dv, reason: `${appr.label.toLowerCase()}: ${stage.title}` })
    inf.attempts += 1
    const before = inf.alert
    if (c.success) {
      if (a.approach === 'hack') inf.camerasDown = true
      if (c.crit === 'success' && inf.alert > 0) inf.alert -= 1
    }
    else inf.alert = Math.min(6, inf.alert + (c.crit === 'failure' ? 3 : c.margin <= -5 ? 2 : 1))
    ctx.events.push({ type: 'StealthAttempt', stage: inf.stage + 1, stageTitle: stage.title, approach: a.approach, skill: appr.skill, success: c.success, margin: c.margin, dv, alertBefore: before, alertAfter: inf.alert })
    alertEvent(ctx.events, before, inf.alert, c.success ? 'a clean move calms things down' : `${appr.label.toLowerCase()} went wrong`)
    if (inf.alert >= 6) { goLoud(ctx, 'lockdown'); return }
    if (c.success) {
      inf.stage += 1
      if (ctx.s.scene?.map) creepForward(ctx.s.scene.map, inf)
      const next = inf.stages[inf.stage]
      ctx.events.push({ type: 'StageCleared', stage: inf.stage, title: stage.title, next: next?.title })
      if (!next) {
        inf.status = 'done'
        ctx.events.push({ type: 'InfiltrationEnded', outcome: 'done', objective: inf.objective })
        awardIp(ctx.s, ctx.events, inf.alert === 0 ? 10 : 5, `infiltration: ${inf.objective}${inf.alert === 0 ? ' (ghost)' : ''}`)
      }
    }
  },

  // ---- tactical stealth: every action is one turn; then the guards act and may notice you ----
  'stealth.move': (ctx, a) => {
    const { inf, map } = tactical(ctx)
    if (!stealthMoves(map).has(`${a.x},${a.y}`)) throw new ActionError('One cell per turn while sneaking: pick an adjacent open cell')
    const from = { ...map.tokens.pc! }
    map.tokens.pc = { x: a.x, y: a.y }
    ctx.events.push({ type: 'StealthMoved', from, to: { x: a.x, y: a.y }, exposed: watchers(map, inf, activeGuardIds(ctx), map.tokens.pc).length > 0 })
    endStealthTurn(ctx)
  },
  'stealth.wait': (ctx) => { tactical(ctx); endStealthTurn(ctx) },
  'stealth.advance': (ctx) => {
    const { inf, map } = tactical(ctx)
    if (!inf.target) throw new ActionError('No objective on the map')
    const from = { ...map.tokens.pc! }
    const to = stepToward(map, 'pc', inf.target, 1)
    if (!to) throw new ActionError("Can't get any closer that way")
    ctx.events.push({ type: 'StealthMoved', from, to: { ...to }, exposed: watchers(map, inf, activeGuardIds(ctx), to).length > 0 })
    endStealthTurn(ctx)
  },

  /** Take a guard down from an adjacent cell. From behind is much easier. Others may see or hear it. */
  'stealth.takedown': (ctx, a) => {
    const { inf, map } = tactical(ctx)
    const guard = ctx.s.npcs.find(n => n.id === a.target && inf.guardIds.includes(n.id) && n.status === 'active')
    const gp = guard && map.tokens[guard.id]
    if (!guard || !gp) throw new ActionError('No guard there to take down')
    if (distance(gp, map.tokens.pc!) > 1) throw new ActionError(`Get right next to ${guard.name} first`)
    const g = inf.guardState![guard.id]!
    // outside his view cone = from behind (much easier); talked-down guards aren't watching either
    const fromBehind = !withinAngle(gp, g, map.tokens.pc!, CONE_HALF_ANGLE) || g.ignoreTurns > 0
    const base = SECURITY_DV[inf.security]
    const dv = base + (fromBehind ? -3 : 3) + alertDv(inf.alert)
    const c = pcCheck(healCtx(ctx), a.lethal ? 'Melee Weapon' : 'Brawling', { dv, reason: `${a.lethal ? 'silent kill' : 'choke-out'} on ${guard.name}${fromBehind ? ' from behind' : ''}` })
    const before = inf.alert
    const { saw, heard } = noticers(map, inf, activeGuardIds(ctx).filter(id => id !== guard.id), gp)
    if (c.success) {
      guard.status = a.lethal ? 'dead' : 'down'
      guard.notes.push(a.lethal ? `killed silently by ${ctx.s.pc.name}` : `choked out by ${ctx.s.pc.name}`)
      inf.bodies = [...(inf.bodies ?? []), guard.id]
      if (saw.length) { inf.alert = clampAlert(inf.alert + 2); investigate(inf, saw, gp); inf.bodiesFound = [...(inf.bodiesFound ?? []), guard.id] }
      if (heard.length) { inf.alert = clampAlert(inf.alert + (c.margin >= 5 ? 0 : 1)); investigate(inf, heard, gp) }
    }
    else {
      inf.alert = clampAlert(inf.alert + 3) // he shouts
      investigate(inf, [...saw, ...heard], gp)
      g.investigate = { ...map.tokens.pc! }
      g.investigateTurns = 3
    }
    ctx.events.push({ type: 'Takedown', target: guard.id, targetName: guard.name, lethal: a.lethal ?? false, success: c.success, fromBehind, saw: saw.map(nameOf(ctx)), heard: heard.map(nameOf(ctx)) })
    alertEvent(ctx.events, before, inf.alert, c.success ? (saw.length ? 'someone saw the takedown' : heard.length ? 'a scuffle was heard' : 'nobody noticed') : 'the guard got a shout out')
    endStealthTurn(ctx)
  },

  /** Make a noise away from you: nearby guards go to look for a few turns. */
  'stealth.distract': (ctx) => {
    const { inf, map } = tactical(ctx)
    const pc = map.tokens.pc!
    const near = activeGuardIds(ctx).filter(id => map.tokens[id] && distance(map.tokens[id]!, pc) <= 8)
    const c = pcCheck(healCtx(ctx), 'Acting', { dv: stageDv(inf, 'distract'), reason: 'drawing the guards away' })
    const before = inf.alert
    if (c.success) {
      // the noise comes from the far side of the guards, away from the intruder
      for (const id of near) {
        const gp = map.tokens[id]!
        const dx = Math.sign(gp.x - pc.x) * 4, dy = Math.sign(gp.y - pc.y) * 4
        investigate(inf, [id], { x: Math.max(0, Math.min(map.w - 1, gp.x + dx)), y: Math.max(0, Math.min(map.h - 1, gp.y + dy)) }, DISTRACT_TURNS)
      }
    }
    else { inf.alert = clampAlert(inf.alert + 1); investigate(inf, near, pc, 2) }
    ctx.events.push({ type: 'Distraction', success: c.success, drawn: c.success ? near.map(nameOf(ctx)) : [] })
    alertEvent(ctx.events, before, inf.alert, 'the distraction backfired')
    endStealthTurn(ctx)
  },

  /** Hack cameras, or bluff / bribe a guard who has eyes on you. */
  'stealth.trick': (ctx, a) => {
    const { inf, map } = tactical(ctx)
    const before = inf.alert
    if (a.approach === 'hack') {
      if (!inf.cameras || inf.camerasDown) throw new ActionError('No cameras to loop')
      const c = pcCheck(healCtx(ctx), 'Electronics/Security Tech', { dv: stageDv(inf, 'hack'), reason: 'looping the cameras' })
      if (c.success) inf.camerasDown = true
      else inf.alert = clampAlert(inf.alert + 1)
    }
    else {
      const who = watchers(map, inf, activeGuardIds(ctx), map.tokens.pc!)[0]
      if (!who) throw new ActionError('Nobody is looking at you: nothing to talk your way out of')
      if (a.approach === 'bribe') {
        const cost = BRIBE_COST[inf.security]
        if ((ctx.s.pc.eddies ?? 0) < cost) throw new ActionError(`A bribe here costs about ${cost}eb; you have ${ctx.s.pc.eddies ?? 0}eb`)
        changeMoney(econCtx(ctx), -cost, 'bribe')
      }
      const c = pcCheck(healCtx(ctx), a.approach === 'bribe' ? 'Bribery' : 'Persuasion', { dv: stageDv(inf, a.approach), reason: `${a.approach === 'bribe' ? 'paying off' : 'talking down'} ${nameOf(ctx)(who)}` })
      if (c.success) inf.guardState![who]!.ignoreTurns = CONVINCED_TURNS
      else inf.alert = clampAlert(inf.alert + 2)
      ctx.events.push({ type: 'GuardConvinced', guard: who, guardName: nameOf(ctx)(who), how: a.approach, success: c.success })
    }
    alertEvent(ctx.events, before, inf.alert, `the ${a.approach} went wrong`)
    endStealthTurn(ctx, true)
  },

  /** At the objective: one roll with the fitting skill finishes the job. */
  'stealth.complete': (ctx, a) => {
    const { inf, map } = tactical(ctx)
    if (!inf.target || distance(map.tokens.pc!, inf.target) > 1) throw new ActionError('Get next to the objective (★) first')
    const appr = APPROACHES[a.approach]
    const c = pcCheck(healCtx(ctx), appr.skill, { dv: stageDv(inf, a.approach), reason: `${appr.label.toLowerCase()}: ${inf.objective}` })
    const before = inf.alert
    if (c.success) {
      inf.stage = inf.stages.length
      inf.status = 'done'
      ctx.events.push({ type: 'InfiltrationEnded', outcome: 'done', objective: inf.objective })
      awardIp(ctx.s, ctx.events, inf.alert === 0 ? 10 : 5, `infiltration: ${inf.objective}${inf.alert === 0 ? ' (ghost)' : ''}`)
      return
    }
    inf.alert = clampAlert(inf.alert + (c.crit === 'failure' ? 3 : 1))
    alertEvent(ctx.events, before, inf.alert, `fumbling at the objective`)
    endStealthTurn(ctx)
  },

  'stealth.loud': (ctx) => {
    if (ctx.s.stealth?.status !== 'active') throw new ActionError('No infiltration under way')
    goLoud(ctx, 'you chose violence')
  },

  'stealth.abort': (ctx) => {
    const inf = ctx.s.stealth
    if (!inf || inf.status !== 'active') throw new ActionError('No infiltration under way')
    inf.status = 'aborted'
    ctx.events.push({ type: 'InfiltrationEnded', outcome: 'aborted', objective: inf.objective })
  },

  /** Build a layered map from the GM's description; save it on the current place for future visits. */
  'map.build': (ctx, a) => {
    if (!ctx.s.scene) throw new ActionError('Open a scene first')
    const { map, layout, notes } = buildLayout(a.spec, ctx.rng)
    const place = findLocation(ctx.s, ctx.s.scene.locationId ?? ctx.s.locationId ?? '')
    if (place) {
      place.mapSpec = a.spec
      place.mapLayout = layout
      // places that obviously sell things get a vendor (only if nobody set one by hand)
      if (place.vendor === undefined) {
        if (['shop', 'market', 'bar', 'club'].includes(a.spec.archetype)) place.vendor = 'general'
        else if (a.spec.archetype === 'clinic') place.vendor = 'ripperdoc'
      }
    }
    installMap(ctx, map, 'built', place?.name, notes)
  },

  /** Bring back the saved layout of the current place (same walls and props, fresh positions). */
  'map.reuse': (ctx) => {
    if (!ctx.s.scene) throw new ActionError('Open a scene first')
    const place = findLocation(ctx.s, ctx.s.scene.locationId ?? ctx.s.locationId ?? '')
    if (!place?.mapLayout) throw new ActionError('No saved map for this place')
    installMap(ctx, mapFromLayout(place.mapLayout), 'saved', place.name)
  },

  'map.set': (ctx, a) => {
    if (!ctx.s.scene) throw new ActionError('Open a scene first')
    const map = buildMap(a.map)
    // anyone already fighting but not drawn gets placed by the engine
    for (const c of ctx.s.combat?.order ?? []) if (c.id !== 'pc') ensureOnMap(map, ctx.rng, c.id, c.band)
    ctx.s.scene.map = map
    if (ctx.s.combat) syncFromMap(combatCtx(ctx))
    ctx.events.push({ type: 'MapSet', w: map.w, h: map.h, features: map.features.length })
  },

  /** Out of combat: walk the PC anywhere reachable on the scene map (no turn cost). */
  'token.move': (ctx, a) => {
    const map = ctx.s.scene?.map
    if (!map?.tokens.pc) throw new ActionError('This scene has no map')
    if (ctx.s.combat) throw new ActionError('In a fight, moving uses your turn')
    const from = { ...map.tokens.pc }
    if (!stepTo(map, 'pc', { x: a.x, y: a.y }, 200)) throw new ActionError("Can't get there")
    ctx.events.push({ type: 'TokenMoved', id: 'pc', name: ctx.s.pc.name, from, to: { x: a.x, y: a.y } })
  },

  'npc.note': (ctx, a) => {
    const n = findNpc(ctx, a.id)
    n.notes.push(a.note)
    if (ctx.s.scene) n.lastSeenScene = ctx.s.scene.no
    ctx.events.push({ type: 'NpcNoted', id: n.id, note: a.note })
  },

  'dice.roll': (ctx, a) => {
    let r
    try { r = roll(ctx.rng, a.expr) }
    catch (e) { throw new ActionError((e as Error).message) }
    ctx.events.push({ type: 'DiceRolled', expr: a.expr, rolls: r.rolls, total: r.total, label: a.label })
  },
}
