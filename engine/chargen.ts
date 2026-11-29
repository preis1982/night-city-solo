// Character creation (house design): point-buy stats and skills, a role kit, and a lifepath that
// turns into backstory, people in the world and a personal thread.
import { z } from 'zod'
import type { ContentRegistry } from './content/registry'
import { ROLES } from './roles'
import { COMMON_SKILLS, statForSkill } from './skills'
import { formula, hpFromStats, humanityFromStats, onRules, R, skillDef } from './rules'
import { STATS, type InventoryItem, type PlayerCharacter, type Stat, type Weapon } from './types'

export let STAT_POINTS = 60
export let STAT_MIN = 2
export let STAT_MAX = 8
export let SKILL_POINTS = 50
export let SKILL_MAX = 6
/** everyone knows these a little (level 2 for free) */
export let BASIC_SKILLS: string[] = ['Athletics', 'Brawling', 'Concentration', 'Conversation', 'Evasion', 'First Aid', 'Human Perception', 'Local Expert', 'Perception', 'Persuasion', 'Stealth']
export let BASIC_LEVEL = 2
export let STARTING_EDDIES = 500
onRules((r) => {
  STAT_POINTS = r.stats.creation.points; STAT_MIN = r.stats.creation.min; STAT_MAX = r.stats.creation.max
  SKILL_POINTS = r.skills.creation.points; SKILL_MAX = r.skills.creation.max
  BASIC_SKILLS = r.skills.basic.skills; BASIC_LEVEL = r.skills.basic.level; STARTING_EDDIES = r.economy.startingEddies
})

interface Kit { cyber?: { itemId: string, name: string }[], weapons: Weapon[], armor: { head: number, body: number }, items: { itemId: string, name: string, kind: InventoryItem['kind'], qty: number }[], eddies?: number }
const pistol: Weapon = { name: 'Heavy Pistol', skill: 'Handgun', damage: '3d6', rof: 2, class: 'handgun' }
const light: Weapon = { name: 'Light Pistol', skill: 'Handgun', damage: '2d6', rof: 2, class: 'handgun' }
const knife: Weapon = { name: 'Combat Knife', skill: 'Melee Weapon', damage: '1d6', rof: 2, class: 'melee' }
const fists: Weapon = { name: 'Fists', skill: 'Brawling', damage: '1d6', rof: 2, class: 'brawl' }
const medkit = { itemId: 'med-kit', name: 'Med Kit', kind: 'consumable' as const, qty: 1 }
const ammo = { itemId: 'ammo-pistol', name: 'Pistol Ammo (box)', kind: 'ammo' as const, qty: 4 }
export const KITS: Record<string, Kit> = {
  solo: { weapons: [pistol, { name: 'Pump Shotgun', skill: 'Shoulder Arms', damage: '5d6', rof: 1, class: 'shotgun' }, knife, fists], armor: { head: 11, body: 11 }, items: [medkit, ammo, { itemId: 'ammo-shells', name: 'Shotgun Shells (box)', kind: 'ammo', qty: 1 }] },
  netrunner: { cyber: [{ itemId: 'cw-neural-jacks', name: 'Neural Jacks' }], weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'cyberdeck-basic', name: 'Street Cyberdeck', kind: 'gear', qty: 1 }, { itemId: 'drug-focus', name: 'Focus Tabs', kind: 'consumable', qty: 1 }] },
  tech: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'tech-toolkit', name: 'Tech Toolkit', kind: 'gear', qty: 1 }, { itemId: 'security-scanner', name: 'Security Scanner', kind: 'gear', qty: 1 }] },
  medtech: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [{ ...medkit, qty: 3 }, ammo, { itemId: 'medtech-bag', name: 'Medtech Bag', kind: 'gear', qty: 1 }, { itemId: 'trauma-pack', name: 'Trauma Pack', kind: 'consumable', qty: 1 }] },
  fixer: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'burner-agent', name: 'Burner Agent', kind: 'gear', qty: 2 }], eddies: 900 },
  exec: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo], eddies: 1200 },
  lawman: { weapons: [pistol, { name: 'Shock Baton', skill: 'Melee Weapon', damage: '2d6', rof: 2, class: 'melee' }, fists], armor: { head: 9, body: 11 }, items: [medkit, ammo] },
  media: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'binoculars', name: 'Smart Binoculars', kind: 'gear', qty: 1 }], eddies: 700 },
  nomad: { weapons: [pistol, { name: 'Pump Shotgun', skill: 'Shoulder Arms', damage: '5d6', rof: 1, class: 'shotgun' }, knife, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'climbing-kit', name: 'Climbing Kit', kind: 'gear', qty: 1 }] },
  rockerboy: { weapons: [pistol, fists], armor: { head: 0, body: 11 }, items: [medkit, ammo, { itemId: 'drug-silk', name: 'Silk', kind: 'consumable', qty: 1 }], eddies: 700 },
}

export const CharacterInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  roleId: z.enum(ROLES.map(r => r.id) as [string, ...string[]]),
  stats: z.object(Object.fromEntries(STATS.map(k => [k, z.number().int().min(1).max(20)])) as Record<Stat, z.ZodNumber>),
  /** skill name → level bought with points (on top of the free basics) */
  skills: z.record(z.string().max(40), z.number().int().min(0).max(10)),
  notes: z.string().max(2000).default(''),
})
export type CharacterInput = z.infer<typeof CharacterInputSchema>

/** Points spent on a skill: levels above the free basic level. Role skills cost the same; the role bonus comes on top in play. */
export function skillCostOf(name: string, level: number) {
  const free = BASIC_SKILLS.includes(name) ? BASIC_LEVEL : 0
  return Math.max(0, level - free) * (skillDef(name)?.cost ?? 1)
}

export function validateCharacter(c: CharacterInput): string[] {
  const errs: string[] = []
  const statSum = STATS.reduce((n, k) => n + c.stats[k], 0)
  if (statSum !== STAT_POINTS) errs.push(`Stats must add up to ${STAT_POINTS} (now ${statSum})`)
  for (const k of STATS) if (c.stats[k] < STAT_MIN || c.stats[k] > STAT_MAX) errs.push(`${k} must be ${STAT_MIN}–${STAT_MAX}`)
  for (const [name, level] of Object.entries(c.skills)) if (level > SKILL_MAX) errs.push(`${name} can start at ${SKILL_MAX} at most`)
  let spent = 0
  for (const [name, level] of Object.entries(c.skills)) {
    if (!statForSkill(name)) errs.push(`Unknown skill ${name}`)
    spent += skillCostOf(name, level)
  }
  if (spent > SKILL_POINTS) errs.push(`Skills cost ${spent} points; you have ${SKILL_POINTS}`)
  return errs
}

export function buildCharacter(c: CharacterInput, content?: ContentRegistry): PlayerCharacter {
  const errs = validateCharacter(c)
  if (errs.length) throw new Error(errs.join('; '))
  const role = ROLES.find(r => r.id === c.roleId)!
  const kit = KITS[c.roleId] ?? KITS.solo!
  const levels = new Map<string, number>(BASIC_SKILLS.map(k => [k, BASIC_LEVEL]))
  for (const [name, level] of Object.entries(c.skills)) {
    const key = Object.keys(COMMON_SKILLS).find(k => k.toLowerCase() === name.toLowerCase()) ?? name
    levels.set(key, Math.max(levels.get(key) ?? 0, level))
  }
  const hp = hpFromStats(c.stats)
  let n = 0
  return {
    name: c.name, role: role.name, roleId: role.id, roleRank: R().roles.startRank,
    stats: { ...c.stats }, hp, maxHp: hp,
    skills: [...levels.entries()].filter(([, l]) => l > 0).map(([name, level]) => ({ name, stat: statForSkill(name)!, level })),
    weapons: kit.weapons.map(w => ({ ...w })),
    armor: { ...kit.armor }, armorMax: { ...kit.armor },
    injuries: [], notes: c.notes,
    eddies: kit.eddies ?? STARTING_EDDIES, lifestyle: { name: 'Cube hotel', rent: 500 },
    inventory: kit.items.filter(i => !content || content.item(i.itemId)).map(i => ({ id: `start-${++n}`, ...i, equipped: false })),
    luck: Math.round(formula(R().derived.luck, { ...c.stats })), luckPrepared: 0, ip: 0, rep: 0, humanity: humanityFromStats(c.stats) - 2 * (kit.cyber?.length ?? 0), cyberware: (kit.cyber ?? []).map((x, i) => ({ id: `start-cw${i + 1}`, ...x })),
  }
}

/** A quick, sensible build for a role (the creator's starting point). */
export function suggestedBuild(roleId: string, name = 'New Edgerunner'): CharacterInput {
  const role = ROLES.find(r => r.id === roleId) ?? ROLES[0]!
  const lean: Record<string, Partial<Record<Stat, number>>> = {
    solo: { REF: 8, DEX: 7, BODY: 7 }, netrunner: { INT: 8, TECH: 7, REF: 6 }, tech: { TECH: 8, INT: 7 }, medtech: { TECH: 8, INT: 7, EMP: 6 },
    fixer: { COOL: 8, INT: 7, EMP: 6 }, exec: { INT: 8, COOL: 7, EMP: 6 }, lawman: { REF: 7, COOL: 7, BODY: 7 }, media: { INT: 7, COOL: 7, EMP: 7 },
    nomad: { REF: 7, DEX: 7, TECH: 6 }, rockerboy: { COOL: 8, EMP: 8 },
  }
  const stats = Object.fromEntries(STATS.map(k => [k, 5])) as Record<Stat, number>
  Object.assign(stats, lean[role.id] ?? {})
  // balance to exactly STAT_POINTS by adjusting the unspecified stats
  const fixed = new Set(Object.keys(lean[role.id] ?? {}))
  const free = STATS.filter(k => !fixed.has(k))
  let diff = STAT_POINTS - STATS.reduce((n, k) => n + stats[k], 0)
  for (let i = 0; diff !== 0 && i < 100; i++) {
    const k = free[i % free.length]!
    const step = diff > 0 ? 1 : -1
    if (stats[k] + step >= STAT_MIN && stats[k] + step <= STAT_MAX) { stats[k] += step; diff -= step }
  }
  const skills: Record<string, number> = {}
  let left = SKILL_POINTS
  const buy = (k: string, lvl: number) => { const c = skillCostOf(k, lvl) - skillCostOf(k, skills[k] ?? (BASIC_SKILLS.includes(k) ? BASIC_LEVEL : 0)); if (c <= left) { skills[k] = lvl; left -= c } }
  for (const k of role.skills) buy(k, 6)
  for (const k of ['Perception', 'Evasion', 'Handgun', 'Stealth', 'Persuasion', 'Athletics', 'Streetwise', 'First Aid']) buy(k, Math.min(5, (skills[k] ?? 2) + 3))
  for (const k of ['Driving', 'Basic Tech', 'Local Expert', 'Brawling', 'Human Perception', 'Conversation', 'Concentration']) if (left > 0) buy(k, Math.min(4, (skills[k] ?? (BASIC_SKILLS.includes(k) ? 2 : 0)) + 2))
  return { name, roleId: role.id, stats, skills, notes: '' }
}
