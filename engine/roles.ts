// Roles, Luck and advancement: this app's own house design (role names are genre labels; abilities and numbers are ours).
import type { GameEvent, GameState } from './types'

export interface RoleDef {
  id: string
  name: string
  ability: string
  description: string
  /** each gets +ceil(rank/2) */
  skills: string[]
}

export const ROLES: RoleDef[] = [
  { id: 'solo', name: 'Solo', ability: 'Killer Instinct', description: 'Adds rank to initiative. Signature skills get +rank/2.', skills: ['Handgun', 'Shoulder Arms', 'Melee Weapon', 'Brawling', 'Evasion'] },
  { id: 'netrunner', name: 'Netrunner', ability: 'Ghost in the Wire', description: 'Signature skills get +rank/2.', skills: ['Electronics/Security Tech', 'Interface', 'Cryptography', 'Library Search'] },
  { id: 'tech', name: 'Tech', ability: 'Jury-Rig', description: 'Armor repairs cost half. Signature skills get +rank/2.', skills: ['Basic Tech', 'Weaponstech', 'Electronics/Security Tech', 'Cybertech', 'Land Vehicle Tech'] },
  { id: 'medtech', name: 'Medtech', ability: 'Field Surgeon', description: 'First aid heals an extra rank HP. Signature skills get +rank/2.', skills: ['First Aid', 'Paramedic', 'Human Perception', 'Science'] },
  { id: 'fixer', name: 'Fixer', ability: 'Know a Guy', description: 'Buys at rank×4% off (max 40%). Signature skills get +rank/2.', skills: ['Trading', 'Streetwise', 'Bribery', 'Persuasion'] },
  { id: 'exec', name: 'Exec', ability: 'Expense Account', description: 'Receives rank×150eb on the 1st of each month. Signature skills get +rank/2.', skills: ['Business', 'Bureaucracy', 'Persuasion', 'Human Perception'] },
  { id: 'lawman', name: 'Lawman', ability: 'The Badge', description: 'Signature skills get +rank/2.', skills: ['Interrogation', 'Intimidation', 'Criminology', 'Handgun'] },
  { id: 'media', name: 'Media', ability: 'Nose for a Story', description: 'Signature skills get +rank/2.', skills: ['Persuasion', 'Human Perception', 'Library Search', 'Deduction'] },
  { id: 'nomad', name: 'Nomad', ability: 'Road Family', description: 'Signature skills get +rank/2.', skills: ['Driving', 'Athletics', 'Wilderness Survival', 'Land Vehicle Tech', 'Tracking'] },
  { id: 'rockerboy', name: 'Rockerboy', ability: 'Stage Presence', description: 'Signature skills get +rank/2.', skills: ['Persuasion', 'Acting', 'Conversation', 'Wardrobe & Style'] },
]

export const roleOf = (s: GameState) => ROLES.find(r => r.id === s.pc.roleId) ?? ROLES.find(r => r.name.toLowerCase() === s.pc.role.toLowerCase())
export const roleRank = (s: GameState) => s.pc.roleRank ?? 4

/** Signature-skill bonus from the PC's role. */
export function roleSkillBonus(s: GameState, skill: string): { value: number, from?: string } {
  const r = roleOf(s)
  if (!r || !r.skills.some(k => k.toLowerCase() === skill.toLowerCase())) return { value: 0 }
  return { value: Math.ceil(roleRank(s) / 2), from: `${r.name} rank ${roleRank(s)}` }
}

export const soloInitiativeBonus = (s: GameState) => (roleOf(s)?.id === 'solo' ? roleRank(s) : 0)
export const medtechHealBonus = (s: GameState) => (roleOf(s)?.id === 'medtech' ? roleRank(s) : 0)
export const fixerDiscount = (s: GameState) => (roleOf(s)?.id === 'fixer' ? Math.min(0.4, roleRank(s) * 0.04) : 0)
export const techRepairFactor = (s: GameState) => (roleOf(s)?.id === 'tech' ? 0.5 : 1)
export const execStipend = (s: GameState) => (roleOf(s)?.id === 'exec' ? roleRank(s) * 150 : 0)

// ---------- Luck ----------

export const luckMax = (s: GameState) => s.pc.stats.LUCK

/** Spend prepared Luck on a roll: returns the bonus and clears the preparation. */
export function consumeLuck(s: GameState, events: GameEvent[], what: string): number {
  const n = Math.min(s.pc.luckPrepared ?? 0, s.pc.luck ?? 0)
  s.pc.luckPrepared = 0
  if (n <= 0) return 0
  s.pc.luck = (s.pc.luck ?? 0) - n
  events.push({ type: 'LuckSpent', amount: n, on: what, left: s.pc.luck })
  return n
}

// ---------- Improvement points ----------

export const IP = { session: 10, mainStage: 5, mainResolved: 30, sideResolved: 10 } as const
export const skillCost = (newLevel: number) => newLevel * 10
export const rankCost = (newRank: number) => newRank * 25
export const MAX_SKILL = 10
export const MAX_RANK = 10

export function awardIp(s: GameState, events: GameEvent[], amount: number, reason: string) {
  if (amount <= 0) return
  s.pc.ip = (s.pc.ip ?? 0) + amount
  events.push({ type: 'IpAwarded', amount, reason, total: s.pc.ip })
}
