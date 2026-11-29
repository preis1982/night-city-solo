// Allies (house design): what crew members bring beyond a gun. A medic patches you up mid-fight, a hacker fries an
// enemy's optics, a face helps you talk, a driver gets you across town, muscle and scouts help their skills.
import type { ContentRegistry } from './content/registry'
import type { GameState, Npc } from './types'

export type Perk = 'medic' | 'hacker' | 'face' | 'driver' | 'muscle' | 'scout'
export const ASSIST_BONUS = 2
export const PERK_SKILLS: Record<Perk, string[]> = {
  medic: ['First Aid', 'Paramedic'],
  hacker: ['Electronics/Security Tech', 'Interface', 'Cryptography'],
  face: ['Persuasion', 'Acting', 'Bribery', 'Conversation', 'Trading'],
  muscle: ['Intimidation', 'Athletics'],
  driver: ['Driving', 'Pilot Air Vehicle'],
  scout: ['Perception', 'Tracking', 'Streetwise', 'Stealth'],
}
export const PERK_LABEL: Record<Perk, string> = {
  medic: 'patches you up in a fight; helps First Aid', hacker: 'fries an enemy\'s optics once a fight; helps Tech, Interface, Cryptography',
  face: 'helps you talk, lie and bargain', driver: 'free rides across town; helps Driving', muscle: 'hits hard; helps Intimidation and Athletics',
  scout: 'helps Perception, Tracking, Streetwise and Stealth',
}

export const perkOf = (n: Npc | undefined, content: ContentRegistry | undefined): Perk | undefined =>
  (n?.templateId && content?.npc(n.templateId)?.ally?.perk) || undefined

/** Active crew members (alive, conscious, with you). */
export function activeCrew(s: GameState): Npc[] {
  return (s.crew ?? []).map(c => s.npcs.find(n => n.id === c.npcId)).filter((n): n is Npc => !!n && n.status === 'active')
}

/** +2 to a check when someone in your crew is good at it. */
export function crewAssist(s: GameState, content: ContentRegistry | undefined, skill: string): { value: number, from?: string } {
  for (const n of activeCrew(s)) {
    const p = perkOf(n, content)
    if (p && PERK_SKILLS[p].some(k => k.toLowerCase() === skill.toLowerCase())) return { value: ASSIST_BONUS, from: `${n.name} helps` }
  }
  return { value: 0 }
}

export const hasDriver = (s: GameState, content: ContentRegistry | undefined) => activeCrew(s).some(n => perkOf(n, content) === 'driver')
