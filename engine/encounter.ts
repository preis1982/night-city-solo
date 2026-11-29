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
/** 1.0 = a starting Solo (the default character). */
export function fightingStrength(s: GameState, content?: ContentRegistry): number {
  REF_CACHE ??= rawStrength(defaultPc(), { ...({} as GameState), pc: defaultPc() } as GameState)
  let f = rawStrength(s.pc, s, content) / REF_CACHE
  // crew add to what you can take on
  for (const c of s.crew ?? []) {
    const n = s.npcs.find(x => x.id === c.npcId)
    if (n?.status === 'active') f += n.tier === 'miniboss' ? 0.9 : n.tier === 'lieutenant' ? 0.6 : 0.4
  }
  return f
}

/** How many of a group to actually send, and how hard the tougher ones hit (HP factor). */
export function scaleEncounter(s: GameState, content: ContentRegistry | undefined, tier: string, count: number): { count: number, hpFactor: number, strength: number } {
  if (!R().combat.encounterScaling) return { count, hpFactor: 1, strength: 1 }
  const f = fightingStrength(s, content)
  if (f >= 1) return { count, hpFactor: 1, strength: f }
  if (tier === 'mook') return { count: Math.max(1, Math.min(count, Math.round(count * f))), hpFactor: 1, strength: f }
  return { count, hpFactor: Math.max(0.6, f), strength: f }
}
