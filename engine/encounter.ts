// Encounter scaling for solo play (house rule, can be switched off in the rules: combat.encounterScaling).
// A group built for a gunfighter would flatten a lone netrunner. When hostiles are spawned, the engine compares the
// character's fighting strength (plus crew) with a starting Solo and shrinks the group to match: fewer mooks, and
// tougher enemies a little less tough. It never makes fights harder than the written numbers.
import type { ContentRegistry } from './content/registry'
import { roll } from './dice'
import { createRng } from './rng'
import { cyberSkillBonus } from './cyber'
import { roleSkillBonus } from './roles'
import { R } from './rules'
import { defaultPc } from './state'
import type { GameState, PlayerCharacter, Weapon } from './types'

const avg = (dice: string) => {
  const m = dice.match(/^(\d*)d(\d+)([+-]\d+)?$/)
  if (!m) return 0
  return (Number(m[1] || 1) * (Number(m[2]) + 1)) / 2 + Number(m[3] ?? 0)
}
void roll; void createRng

function attackScore(pc: PlayerCharacter, s: GameState | null, content: ContentRegistry | undefined, w: Weapon) {
  const k = pc.skills.find(x => x.name.toLowerCase() === w.skill.toLowerCase())
  const stat = k?.stat ?? (/(melee|brawl)/i.test(w.skill) ? 'DEX' : 'REF')
  const bonus = s ? roleSkillBonus(s, w.skill).value + cyberSkillBonus(s, content, w.skill).value : 0
  const base = pc.stats[stat] + (k?.level ?? 0) + bonus
  const through = Math.max(0.5, avg(w.damage) - 6) * Math.min(2, Math.max(1, w.rof ?? 1))
  return Math.max(0.5, base - 8) * through
}

function rawStrength(pc: PlayerCharacter, s: GameState | null, content?: ContentRegistry) {
  const attack = Math.max(0.5, ...pc.weapons.map(w => attackScore(pc, s, content, w)))
  const defense = (pc.maxHp / 40) * (1 + pc.armor.body / 11) / 2
  return attack * defense
}

let REF_CACHE: number | null = null
/** The character alone, 1.0 = a starting Solo (the default character). */
export function characterStrength(s: GameState, content?: ContentRegistry): number {
  REF_CACHE ??= rawStrength(defaultPc(), { ...({} as GameState), pc: defaultPc() } as GameState)
  return rawStrength(s.pc, s, content) / REF_CACHE
}
/** What the crew adds (an ally is worth roughly half a starting Solo). */
export function crewStrength(s: GameState): number {
  let f = 0
  for (const c of s.crew ?? []) {
    const n = s.npcs.find(x => x.id === c.npcId)
    if (n?.status === 'active') f += n.tier === 'miniboss' ? 0.9 : n.tier === 'lieutenant' ? 0.6 : 0.4
  }
  return f
}
export const fightingStrength = (s: GameState, content?: ContentRegistry) => characterStrength(s, content) + crewStrength(s)

/**
 * How many of a group to actually send, and how tough the tougher ones are (HP factor).
 * Weaker than a starting Solo: fewer mooks, tougher enemies a little less tough.
 * Bringing a crew: mook groups grow a little (up to +50%), so a crew helps without making every fight trivial.
 */
export function scaleEncounter(s: GameState, content: ContentRegistry | undefined, tier: string, count: number): { count: number, hpFactor: number, strength: number } {
  if (!R().combat.encounterScaling) return { count, hpFactor: 1, strength: 1 }
  const f = fightingStrength(s, content)
  if (f < 1) {
    if (tier === 'mook') return { count: Math.max(1, Math.min(count, Math.round(count * f))), hpFactor: 1, strength: f }
    return { count, hpFactor: Math.max(0.6, f), strength: f }
  }
  const crew = crewStrength(s)
  if (crew > 0 && tier === 'mook') return { count: Math.round(count * Math.min(1.5, 1 + crew * 0.5)), hpFactor: 1, strength: f }
  return { count, hpFactor: 1, strength: f }
}
