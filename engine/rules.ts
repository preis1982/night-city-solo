// The rules layer: every number and table the engine plays by, in one place.
// content/core/rules.yaml holds this app's house values; a private pack can override any part of it
// (e.g. with the numbers from a rulebook you own). Packs merge by priority; missing values fall back to these defaults.
import { z } from 'zod'
import { STATS, type Stat } from './types'

const Formula = z.string().max(200)
const Band = z.object({ melee: z.number().int(), close: z.number().int(), medium: z.number().int(), far: z.number().int() })
const StatEnum = z.enum(STATS)

/** House skill list (name → linked stat, category). Books group and price skills differently: override it. */
const HOUSE_SKILLS: [string, Stat, string][] = [
  ['Perception', 'INT', 'Awareness'], ['Tracking', 'INT', 'Awareness'], ['Lip Reading', 'INT', 'Awareness'], ['Concentration', 'WILL', 'Awareness'],
  ['Education', 'INT', 'Education'], ['Library Search', 'INT', 'Education'], ['Deduction', 'INT', 'Education'], ['Criminology', 'INT', 'Education'],
  ['Cryptography', 'INT', 'Education'], ['Local Expert', 'INT', 'Education'], ['Tactics', 'INT', 'Education'], ['Gamble', 'INT', 'Education'],
  ['Business', 'INT', 'Education'], ['Bureaucracy', 'INT', 'Education'], ['Wilderness Survival', 'INT', 'Education'], ['Science', 'INT', 'Education'],
  ['Interface', 'INT', 'Net'],
  ['Endurance', 'WILL', 'Body'], ['Resist Torture/Drugs', 'WILL', 'Body'],
  ['Athletics', 'DEX', 'Body'], ['Contortionist', 'DEX', 'Body'], ['Dance', 'DEX', 'Body'], ['Stealth', 'DEX', 'Body'],
  ['Brawling', 'DEX', 'Fighting'], ['Evasion', 'DEX', 'Fighting'], ['Melee Weapon', 'DEX', 'Fighting'], ['Martial Arts', 'DEX', 'Fighting'],
  ['Handgun', 'REF', 'Ranged Weapons'], ['Shoulder Arms', 'REF', 'Ranged Weapons'], ['Autofire', 'REF', 'Ranged Weapons'], ['Heavy Weapons', 'REF', 'Ranged Weapons'], ['Archery', 'REF', 'Ranged Weapons'],
  ['Driving', 'REF', 'Control'], ['Pilot Air Vehicle', 'REF', 'Control'], ['Riding', 'REF', 'Control'],
  ['Acting', 'COOL', 'Social'], ['Bribery', 'COOL', 'Social'], ['Interrogation', 'COOL', 'Social'], ['Intimidation', 'COOL', 'Social'], ['Persuasion', 'COOL', 'Social'],
  ['Streetwise', 'COOL', 'Social'], ['Trading', 'COOL', 'Social'], ['Wardrobe & Style', 'COOL', 'Social'], ['Personal Grooming', 'COOL', 'Social'],
  ['Conversation', 'EMP', 'Social'], ['Human Perception', 'EMP', 'Social'],
  ['Basic Tech', 'TECH', 'Technique'], ['Cybertech', 'TECH', 'Technique'], ['Electronics/Security Tech', 'TECH', 'Technique'], ['First Aid', 'TECH', 'Technique'],
  ['Forgery', 'TECH', 'Technique'], ['Pick Lock', 'TECH', 'Technique'], ['Pick Pocket', 'TECH', 'Technique'], ['Weaponstech', 'TECH', 'Technique'],
  ['Demolitions', 'TECH', 'Technique'], ['Land Vehicle Tech', 'TECH', 'Technique'], ['Paramedic', 'TECH', 'Technique'], ['Photography/Film', 'TECH', 'Technique'],
]

const RoleValues = z.object({
  /** signature skills: replaces the default list for this role */
  skills: z.array(z.string()).optional(),
  initiativePerRank: z.number().optional(),
  healPerRank: z.number().optional(),
  discountPerRank: z.number().optional(),
  discountMax: z.number().optional(),
  repairFactor: z.number().optional(),
  stipendPerRank: z.number().optional(),
})

export const RulesSchema = z.object({
  stats: z.object({
    creation: z.object({ points: z.number().int().min(10).max(200).default(60), min: z.number().int().min(1).default(2), max: z.number().int().max(20).default(8) }).prefault({}),
  }).prefault({}),
  derived: z.object({
    /** variables: the stats (BODY, WILL, …); functions: ceil floor round min max */
    hp: Formula.default('10 + 5 * ceil((BODY + WILL) / 2)'),
    humanity: Formula.default('EMP * 10'),
    luck: Formula.default('LUCK'),
    /** fraction of max HP at or below which you're seriously wounded */
    seriouslyWounded: z.number().min(0.1).max(0.9).default(0.5),
    /** a death save succeeds on d10 ≤ this (variables: BODY, saves) */
    deathSave: Formula.default('BODY - saves'),
  }).prefault({}),
  skills: z.object({
    list: z.array(z.object({ name: z.string().min(1).max(40), stat: StatEnum, category: z.string().max(40).optional(), cost: z.number().min(1).max(4).default(1) })).min(5)
      .default(HOUSE_SKILLS.map(([name, stat, category]) => ({ name, stat, category, cost: 1 }))),
    basic: z.object({ level: z.number().int().min(0).max(10).default(2), skills: z.array(z.string()).default(['Athletics', 'Brawling', 'Concentration', 'Conversation', 'Evasion', 'First Aid', 'Human Perception', 'Local Expert', 'Perception', 'Persuasion', 'Stealth']) }).prefault({}),
    creation: z.object({ points: z.number().int().min(0).max(300).default(50), max: z.number().int().min(1).max(10).default(6) }).prefault({}),
    /** IP to raise a skill (variables: newLevel, cost = the skill's cost multiplier) */
    advanceCost: Formula.default('newLevel * 10 * cost'),
    max: z.number().int().min(1).max(20).default(10),
  }).prefault({}),
  roles: z.object({
    /** variables: rank */
    signatureBonus: Formula.default('ceil(rank / 2)'),
    /** IP to raise role rank (variables: newRank) */
    rankCost: Formula.default('newRank * 25'),
    maxRank: z.number().int().min(1).max(20).default(10),
    startRank: z.number().int().min(1).max(10).default(4),
    values: z.record(z.string(), RoleValues).prefault({}),
  }).prefault({}),
  ip: z.object({ session: z.number().int().default(10), mainStage: z.number().int().default(5), mainResolved: z.number().int().default(30), sideResolved: z.number().int().default(10) }).prefault({}),
  combat: z.object({
    rangeDv: z.object({
      handgun: Band.default({ melee: 13, close: 13, medium: 15, far: 20 }),
      smg: Band.default({ melee: 15, close: 13, medium: 15, far: 20 }),
      shotgun: Band.default({ melee: 13, close: 13, medium: 17, far: 22 }),
      rifle: Band.default({ melee: 17, close: 15, medium: 13, far: 15 }),
    }).prefault({}),
    coverBonus: z.number().int().default(3),
    woundedPenalty: z.number().int().default(2),
    headshotPenalty: z.number().int().default(8),
    headshotMultiplier: z.number().int().min(1).max(4).default(2),
    critSixes: z.number().int().min(2).max(5).default(2),
    critBonusDamage: z.number().int().default(5),
    /** injuries from critical hits; penalty applies to every check while untreated */
    critInjuries: z.array(z.object({ name: z.string().min(1).max(60), penalty: z.number().int().min(0).max(6).default(1), effect: z.string().max(200).optional() })).min(1)
      .default(['Broken ribs', 'Torn shoulder', 'Concussion', 'Shattered hand', 'Deep gash', 'Ruptured eardrum'].map(name => ({ name, penalty: 1 }))),
    meleeArmorFactor: z.number().min(0).max(1).default(0.5),
    autofireDv: Band.default({ melee: 17, close: 15, medium: 17, far: 21 }),
    autofireRounds: z.number().int().min(1).default(10),
    autofireMaxMultiplier: z.number().int().min(1).max(6).default(3),
    throwDv: Band.default({ melee: 15, close: 13, medium: 15, far: 19 }),
    dodgeRef: z.number().int().default(8),
    civilianHp: z.number().int().default(25),
    /** shrink hostile groups to a weaker character's fighting strength (solo play) */
    encounterScaling: z.boolean().default(true),
    /** once per in-game day, a failed death save can burn all remaining Luck: taken out instead of killed */
    lastChance: z.boolean().default(true),
  }).prefault({}),
  healing: z.object({
    firstAidDv: z.number().int().default(13),
    firstAidHeal: z.string().default('2d6'),
    stabilizeDv: z.number().int().default(13),
    treatInjuryDv: z.number().int().default(15),
    selfTreatPenalty: z.number().int().default(2),
    restHpPerBody: z.number().default(1),
    injuryClearDays: z.number().int().default(3),
    woundedCheckPenalty: z.number().int().default(2),
  }).prefault({}),
  humanity: z.object({ permanentLossPerImplant: z.number().int().default(2), therapyPerDay: z.number().int().default(200) }).prefault({}),
  economy: z.object({
    sellRate: z.number().min(0).max(1).default(0.5),
    clinicPerDay: z.number().int().default(150),
    repairPerSp: z.number().int().default(20),
    blackMarketMarkup: z.number().min(1).default(1.25),
    /** multiplies every catalog price */
    priceScale: z.number().min(0.1).max(10).default(1),
    /** exact prices for specific items (item id → eddies) */
    prices: z.record(z.string(), z.number().int().min(0)).prefault({}),
    startingEddies: z.number().int().default(500),
    cabFare: z.number().int().default(25),
  }).prefault({}),
})
export type Rules = z.infer<typeof RulesSchema>

export const DEFAULT_RULES: Rules = RulesSchema.parse({})
let active: Rules = DEFAULT_RULES

/** The rules in force right now (set by dispatch from the loaded content). */
export const R = () => active
const listeners: ((r: Rules) => void)[] = []
/** Modules keep their tuning constants as live exports and refresh them here. */
export function onRules(fn: (r: Rules) => void) { listeners.push(fn); fn(active) }
export function setRules(r: Rules | undefined) {
  const next = r ?? DEFAULT_RULES
  if (next === active) return
  active = next
  for (const fn of listeners) fn(active)
}

/** Merge override objects over a base (arrays and scalars replace; objects merge). */
export function mergeRules(...layers: unknown[]): unknown {
  const merge = (a: any, b: any): any => {
    if (b === undefined) return a
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const out: Record<string, unknown> = { ...a }
      for (const k of Object.keys(b)) out[k] = merge(a[k], b[k])
      return out
    }
    return b
  }
  return layers.reduce(merge, {})
}

// ---- a tiny, safe formula language: numbers, variables, + - * / ( ), ceil floor round min max ----

const FUNCS: Record<string, (...a: number[]) => number> = { ceil: Math.ceil, floor: Math.floor, round: Math.round, min: Math.min, max: Math.max }

export function formula(expr: string, vars: Record<string, number>): number {
  const tokens = expr.match(/\d+(\.\d+)?|[A-Za-z_]\w*|[()+\-*/,]/g) ?? []
  if (tokens.join('') !== expr.replace(/\s+/g, '')) throw new Error(`Bad formula "${expr}"`)
  let i = 0
  const peek = () => tokens[i]
  const eat = (t?: string) => { const x = tokens[i++]; if (t && x !== t) throw new Error(`Bad formula "${expr}": expected ${t}`); return x }
  const atom = (): number => {
    const t = eat()
    if (t === undefined) throw new Error(`Bad formula "${expr}"`)
    if (t === '(') { const v = sum(); eat(')'); return v }
    if (t === '-') return -atom()
    if (/^\d/.test(t)) return Number(t)
    if (FUNCS[t]) {
      eat('(')
      const args = [sum()]
      while (peek() === ',') { eat(','); args.push(sum()) }
      eat(')')
      return FUNCS[t]!(...args)
    }
    if (t in vars) return vars[t]!
    throw new Error(`Unknown name "${t}" in formula "${expr}"`)
  }
  const product = (): number => { let v = atom(); while (peek() === '*' || peek() === '/') { const op = eat(); const r = atom(); v = op === '*' ? v * r : v / r } return v }
  const sum = (): number => { let v = product(); while (peek() === '+' || peek() === '-') { const op = eat(); const r = product(); v = op === '+' ? v + r : v - r } return v }
  const v = sum()
  if (i !== tokens.length) throw new Error(`Bad formula "${expr}"`)
  return v
}

/** Check every formula in a rules object; returns problems (empty = fine). */
export function checkFormulas(r: Rules): string[] {
  const stats = Object.fromEntries(STATS.map(k => [k, 5]))
  const tries: [string, string, Record<string, number>][] = [
    ['derived.hp', r.derived.hp, stats], ['derived.humanity', r.derived.humanity, stats], ['derived.luck', r.derived.luck, stats],
    ['derived.deathSave', r.derived.deathSave, { ...stats, saves: 1 }], ['skills.advanceCost', r.skills.advanceCost, { newLevel: 3, cost: 1 }],
    ['roles.signatureBonus', r.roles.signatureBonus, { rank: 4 }], ['roles.rankCost', r.roles.rankCost, { newRank: 5 }],
  ]
  const out: string[] = []
  for (const [where, f, v] of tries) { try { const n = formula(f, v); if (!Number.isFinite(n)) out.push(`${where}: not a number`) } catch (e) { out.push(`${where}: ${(e as Error).message}`) } }
  return out
}

// ---- convenience accessors used across the engine ----
export const skillDef = (name: string) => active.skills.list.find(s => s.name.toLowerCase() === name.toLowerCase())
export const statVars = (stats: Record<Stat, number>) => ({ ...stats })
export const hpFromStats = (stats: Record<Stat, number>) => Math.max(1, Math.round(formula(active.derived.hp, statVars(stats))))
export const humanityFromStats = (stats: Record<Stat, number>) => Math.round(formula(active.derived.humanity, statVars(stats)))
export const isSeriouslyWounded = (hp: number, max: number) => hp <= max * active.derived.seriouslyWounded
