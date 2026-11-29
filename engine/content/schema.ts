import { z } from 'zod'

// ---- Content packs: static, read-only game data loaded from YAML ----

const Id = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, 'ids are lowercase, digits, . _ -')

export const PackSchema = z.object({
  id: Id,
  name: z.string(),
  version: z.string().default('1'),
  license: z.string().optional(),
  attribution: z.string().optional(),
  /** Higher wins when two packs define the same id. */
  priority: z.number().int().default(0),
})
export type Pack = z.infer<typeof PackSchema>

const RankKey = z.enum(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'])

const EntryBase = z.object({
  text: z.string(),
  /** Optional structured payload carried into the result (e.g. a GM move id). */
  tags: z.array(z.string()).default([]),
})

/** A rollable table. `text` may contain refs:
 *  {{table:id}}  roll another table inline
 *  {{roll:2d6}}  inline dice
 *  {{spawn:template-id}} or {{spawn:template-id x1d6+1}}  suggest spawning enemies (never automatic)
 */
/** When a table should be rolled: told to the GM planner, and used by code to roll it on clear cues. */
export const TableUseSchema = z.object({
  /** in plain words, for the GM: "searching a body or someone's stuff" */
  when: z.string().max(200),
  /** words in what the player types that should roll this table ("loot", "pockets") */
  triggers: z.array(z.string().max(40)).default([]),
  /** situations the engine rolls it on by itself: first visit to a place, a new scene, a joker from the deck */
  on: z.array(z.enum(['arrive', 'scene-open', 'joker'])).default([]),
})
const TableMeta = {
  id: Id,
  name: z.string(),
  category: z.string().default('misc'),
  description: z.string().optional(),
  use: TableUseSchema.optional(),
}

export const CardTableSchema = z.object({
  ...TableMeta,
  roll: z.literal('card'),
  entries: z.array(EntryBase.extend({ rank: RankKey })).length(13),
})

export const WeightedTableSchema = z.object({
  ...TableMeta,
  roll: z.literal('weighted'),
  entries: z.array(EntryBase.extend({ weight: z.number().positive().default(1) })).min(1),
})

export const DiceTableSchema = z.object({
  ...TableMeta,
  /** dice expression: "d6", "2d6", "d10", "d100", ... */
  roll: z.string().regex(/^\d*d\d+$/),
  entries: z.array(EntryBase.extend({
    /** inclusive [lo, hi] or a single number */
    range: z.union([z.number().int(), z.tuple([z.number().int(), z.number().int()])]),
  })).min(1),
})

export const TableSchema = z.union([CardTableSchema, WeightedTableSchema, DiceTableSchema])
export type CardTable = z.infer<typeof CardTableSchema>
export type WeightedTable = z.infer<typeof WeightedTableSchema>
export type DiceTable = z.infer<typeof DiceTableSchema>
export const isCardTable = (t: Table): t is CardTable => t.roll === 'card'
export const isWeightedTable = (t: Table): t is WeightedTable => t.roll === 'weighted'
export const isDiceTable = (t: Table): t is DiceTable => t.roll !== 'card' && t.roll !== 'weighted'

export type Table = CardTable | WeightedTable | DiceTable

/** A closed-question oracle: per likelihood, a range table on one die, plus an optional modifier die. */
export const OracleSchema = z.object({
  id: Id,
  name: z.string(),
  description: z.string().optional(),
  dice: z.string().regex(/^\d*d\d+$/),
  likelihoods: z.array(z.object({
    id: Id,
    label: z.string(),
    outcomes: z.array(z.object({
      range: z.tuple([z.number().int(), z.number().int()]),
      result: z.string(),
      /** normalized answer, used by the engine/LLM: yes | no */
      answer: z.enum(['yes', 'no']),
      complication: z.boolean().default(false),
    })).min(1),
  })).min(2),
  modifier: z.object({
    dice: z.string().regex(/^\d*d\d+$/),
    outcomes: z.array(z.object({ range: z.tuple([z.number().int(), z.number().int()]), text: z.string().nullable() })),
  }).optional(),
})
export type Oracle = z.infer<typeof OracleSchema>

const StatKeys = ['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP'] as const
export const STAT_KEYS = StatKeys

export const WeaponSchema = z.object({
  name: z.string(),
  skill: z.string(),
  damage: z.string().regex(/^\d*d\d+([+-]\d+)?$/),
  rof: z.number().int().min(1).default(1),
  magazine: z.number().int().optional(),
  notes: z.string().optional(),
})

export const NpcTemplateSchema = z.object({
  id: Id,
  name: z.string(),
  /** RED-style threat tiers */
  tier: z.enum(['mook', 'lieutenant', 'miniboss', 'boss']),
  description: z.string().optional(),
  stats: z.object(Object.fromEntries(StatKeys.map(k => [k, z.number().int().min(0).max(20)])) as Record<typeof StatKeys[number], z.ZodNumber>),
  hp: z.number().int().positive(),
  armor: z.object({ head: z.number().int().min(0), body: z.number().int().min(0) }),
  /** skill name → BASE (stat + level), as used on a roll */
  skills: z.record(z.string(), z.number().int()),
  weapons: z.array(WeaponSchema).default([]),
  cyberware: z.array(z.string()).default([]),
  gear: z.array(z.string()).default([]),
  /** hints for the engine's simple AI and the narrator */
  behavior: z.array(z.string()).default([]),
  loot: z.string().optional(),
  /** someone who can join your crew (shown under Allies in the compendium) */
  ally: z.object({
    /** eddies per day to hire; 0 = won't work for money (earn them another way) */
    rate: z.number().int().min(0).default(0),
    /** street reputation needed before they'll take your call */
    minRep: z.number().int().min(0).max(10).default(0),
    /** what they're good at: medic patches you up mid-fight, hacker helps with tech and fries optics, face helps you talk, driver gets you across town, muscle and scout help their skills */
    perk: z.enum(['medic', 'hacker', 'face', 'driver', 'muscle', 'scout']),
    personality: z.string().default(''),
    /** what they want from you, beyond money */
    wants: z.string().optional(),
  }).optional(),
})
export type NpcTemplate = z.infer<typeof NpcTemplateSchema>

/** One YAML file may hold one item or a list under these keys. */
/** Buyable / lootable things. Prices are this app's own tuning. */
export const ItemSchema = z.object({
  id: Id,
  name: z.string(),
  kind: z.enum(['weapon', 'armor', 'ammo', 'gear', 'consumable', 'loot', 'cyberware', 'explosive']),
  price: z.number().int().min(0),
  /** cyberware: Humanity loss (dice) and effects */
  cyber: z.object({
    humanity: z.string().regex(/^\d*d\d+([+-]\d+)?$/),
    skills: z.array(z.object({ skill: z.string(), value: z.number().int().min(1).max(4) })).default([]),
    stat: z.object({ stat: z.enum(['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP']), value: z.number().int().min(1).max(2) }).optional(),
    armorBody: z.number().int().min(0).max(6).optional(),
    armorHead: z.number().int().min(0).max(6).optional(),
    weapon: WeaponSchema.extend({ class: z.enum(['handgun', 'smg', 'shotgun', 'rifle', 'melee', 'brawl']).optional() }).optional(),
    ignoreWoundPenalty: z.boolean().optional(),
    /** an upgrade: needs this implant installed, and replaces it */
    upgrades: z.string().optional(),
    /** the cost of having it, in words (shown in the shop, told to the GM) */
    drawback: z.string().optional(),
    /** what it needs to work (e.g. neural ports for a deck) */
    requires: z.string().optional(),
  }).optional(),
  /** a drug: a bonus to some skills for the rest of the scene, then a crash in the next one */
  drug: z.object({
    skills: z.array(z.string()).min(1),
    value: z.number().int().min(1).max(3),
    crash: z.number().int().min(0).max(3).default(1),
    /** chance in 10 that using it costs a point of Humanity (the habit) */
    habit: z.number().int().min(0).max(10).default(0),
  }).optional(),
  description: z.string().default(''),
  /** weapon stats (kind: weapon) */
  weapon: WeaponSchema.extend({ class: z.enum(['handgun', 'smg', 'shotgun', 'rifle', 'melee', 'brawl']).optional() }).optional(),
  /** armor SP (kind: armor) */
  sp: z.object({ head: z.number().int().min(0), body: z.number().int().min(0) }).optional(),
  /** consumable effect: heal this many HP (dice expression) */
  heal: z.string().regex(/^\d*d\d+([+-]\d+)?$/).optional(),
  /** carried gear that helps a skill, e.g. a lockpick set */
  bonus: z.object({ skill: z.string(), value: z.number().int().min(1).max(4) }).optional(),
  /** where it can usually be bought (free text, shown in the shop) */
  availability: z.enum(['everywhere', 'street', 'specialist', 'rare']).default('everywhere'),
})
export type Item = z.infer<typeof ItemSchema>

/** A gig template: a fixer's job with placeholders ({client}, {target}, {thing}, {place}) and steps with several ways through. */
const GigPath = z.object({
  text: z.string(), kind: z.enum(['check', 'pay', 'item', 'fight']),
  skill: z.string().optional(), difficulty: z.enum(['everyday', 'difficult', 'professional', 'heroic', 'incredible', 'legendary']).optional(),
  cost: z.number().int().optional(), item: z.string().optional(), enemy: z.string().optional(), count: z.number().int().optional(),
})
export const GigTemplateSchema = z.object({
  id: Id,
  kind: z.string(),
  title: z.string(),
  summary: z.string(),
  goal: z.string(),
  /** 1 = easy street work, 2 = real risk, 3 = serious danger */
  risk: z.number().int().min(1).max(3),
  /** base pay in eddies before reputation */
  pay: z.number().int().min(50),
  /** minimum street reputation to be offered it */
  minRep: z.number().int().min(0).max(10).default(0),
  days: z.number().int().min(1).max(30).default(5),
  pools: z.record(z.string(), z.array(z.string()).min(1)).default({}),
  steps: z.array(z.object({ title: z.string(), critical: z.boolean().default(true), paths: z.array(GigPath).min(1).max(4) })).min(1).max(5),
  fallout: z.object({ title: z.string(), summary: z.string().default(''), goal: z.string().default('') }).optional(),
})
export type GigTemplate = z.infer<typeof GigTemplateSchema>

export const ContentFileSchema = z.object({
  /** rule overrides (see engine/rules.ts); packs merge by priority */
  rules: z.record(z.string(), z.unknown()).optional(),
  gigs: z.array(z.unknown()).optional(),
  items: z.array(z.unknown()).optional(),
  tables: z.array(z.unknown()).optional(),
  oracles: z.array(z.unknown()).optional(),
  npcs: z.array(z.unknown()).optional(),
})
