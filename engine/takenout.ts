// "Taken out" (house rule for solo play): when the character drops in a fight, the winners decide what happens.
// Street crews usually rob you and leave you bleeding; cops and corp security take you in; pros and psychos finish the job.
import type { CombatCtx } from './combat'
import type { GameState, Npc, Thread, Weapon } from './types'

export type Fate = 'finished' | 'robbed' | 'captured'

export interface TakenOutDeps {
  newThread: (t: Omit<Thread, 'id' | 'status' | 'progress' | 'notes'>) => string
}

/** Who decides: the toughest foe still standing. */
function leader(ctx: CombatCtx, foes: Npc[]) {
  const rank = { boss: 4, miniboss: 3, lieutenant: 2, mook: 1 } as const
  return [...foes].sort((a, b) => (rank[b.tier ?? 'mook'] ?? 1) - (rank[a.tier ?? 'mook'] ?? 1))[0]!
}

export function decideFate(ctx: CombatCtx, foes: Npc[]): { fate: Fate, by: Npc } {
  const by = leader(ctx, foes)
  const tags = new Set(foes.flatMap(n => (n.templateId && ctx.content.npc(n.templateId)?.behavior) || []))
  if (tags.has('berserk') || tags.has('executes')) return { fate: 'finished', by }
  if (tags.has('arrests')) return { fate: ctx.ask(`Do ${by.name} and the others take ${ctx.s.pc.name} in alive?`, 'likely') ? 'captured' : 'robbed', by }
  return { fate: ctx.ask(`Do they strip ${ctx.s.pc.name} and leave them bleeding in the street?`, 'likely') ? 'robbed' : 'finished', by }
}

/** Robbed: half the eddies and a consumable gone; you come to later at 1 HP. */
export function robbed(s: GameState): string[] {
  const lost: string[] = []
  const take = Math.floor((s.pc.eddies ?? 0) / 2)
  if (take > 0) { s.pc.eddies = (s.pc.eddies ?? 0) - take; lost.push(`${take}eb`) }
  const c = (s.pc.inventory ?? []).find(i => i.kind === 'consumable' && i.qty > 0)
  if (c) { c.qty -= 1; lost.push(c.name); if (!c.qty) s.pc.inventory = s.pc.inventory!.filter(i => i !== c) }
  wakeUp(s)
  return lost
}

/** Captured: weapons confiscated (fists stay), a thread to get out and get your gear back. */
export function captured(s: GameState, by: Npc, deps: TakenOutDeps): { lost: string[], threadId: string } {
  const keep = (w: Weapon) => w.class === 'brawl' || /fist/i.test(w.name)
  const cyber = new Set((s.pc.cyberware ?? []).map(c => c.name))
  const taken = s.pc.weapons.filter(w => !keep(w) && !cyber.has(w.name))
  s.pc.confiscated = [...(s.pc.confiscated ?? []), ...taken]
  s.pc.weapons = s.pc.weapons.filter(w => !taken.includes(w))
  wakeUp(s)
  const holder = by.name.replace(/ #\d+$/, '')
  const threadId = deps.newThread({
    title: `Captured by ${holder}`,
    kind: 'side',
    summary: `${s.pc.name} came to in a holding cell, weapons gone.`,
    goal: 'Get out, and get your gear back if you can',
    known: true,
    requirement: 'Get out of the cell. Getting your gear back is optional.',
    fallout: { title: `In debt to whoever bought you out`, summary: `Someone paid to make ${s.pc.name}'s problem go away. They will want it back.`, goal: 'Pay off the debt or do the favor' },
    steps: [
      { id: 's1', title: 'Get out of the cell', critical: true, status: 'open', paths: [
        { id: 'p1', text: 'Talk the guard into a mistake', kind: 'check', skill: 'Persuasion', difficulty: 'professional', status: 'open' },
        { id: 'p2', text: 'Work the lock with whatever is at hand', kind: 'check', skill: 'Pick Lock', difficulty: 'professional', status: 'open' },
        { id: 'p3', text: 'Pay for a quiet release', kind: 'pay', cost: 600, status: 'open' },
      ] },
      { id: 's2', title: 'Get your gear back', critical: false, status: 'open', effect: 'recover-gear', paths: [
        { id: 'p1', text: 'Slip into the evidence room', kind: 'check', skill: 'Stealth', difficulty: 'professional', status: 'open' },
        { id: 'p2', text: 'Pay the clerk to look away', kind: 'pay', cost: 300, status: 'open' },
      ] },
    ],
  })
  return { lost: taken.map(w => w.name), threadId }
}

function wakeUp(s: GameState) {
  s.pc.hp = 1
  s.pc.deathSaves = undefined
}

/** Gear comes back when the "get your gear back" step is done. */
export function recoverGear(s: GameState): string[] {
  const back = s.pc.confiscated ?? []
  s.pc.weapons.push(...back)
  s.pc.confiscated = []
  return back.map(w => w.name)
}
