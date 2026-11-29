// The city around the job (house design): time of day, getting around, and people you can call.
import type { Rng } from './rng'
import type { ContentRegistry } from './content/registry'
import type { GameEvent, GameState, Thread } from './types'
import { DIFFICULTY_DV, type Difficulty } from './types'
import { addHeat, COPS } from './heat'
import { onRules } from './rules'

export const PHASES = ['morning', 'day', 'evening', 'night'] as const
export type Phase = typeof PHASES[number]
export let CAB_FARE = 25
onRules((r) => { CAB_FARE = r.economy.cabFare })
export const NIGHT_STEALTH_BONUS = 2

export const phaseOf = (s: GameState): Phase => s.time ?? 'day'
export const isNight = (s: GameState) => phaseOf(s) === 'night'

export function advancePhase(s: GameState, events: GameEvent[], steps = 1, why = 'time passes') {
  const from = phaseOf(s)
  const i = (PHASES.indexOf(from) + steps) % PHASES.length
  s.time = PHASES[i]!
  if (s.time !== from) events.push({ type: 'TimeChanged', from, to: s.time!, reason: why })
}

/** At night most shops close; black markets never do. */
export function shopsClosed(s: GameState) {
  const here = s.locations.find(l => l.id === s.locationId)
  return isNight(s) && !!here?.vendor && here.vendor !== 'blackmarket'
}

export const hasVehicle = (s: GameState) => (s.pc.inventory ?? []).some(i => i.qty > 0 && /^veh-/.test(i.itemId ?? ''))

/** Moving to a place in another district: a cab fare unless you have wheels (or you walk and lose time). */
export function travelCost(s: GameState, toId: string, events: GameEvent[], content?: ContentRegistry) {
  const from = s.locations.find(l => l.id === s.locationId)
  const to = s.locations.find(l => l.id === toId)
  if (!from || !to || !from.district || !to.district || from.district === to.district) return
  if (hasVehicle(s)) { events.push({ type: 'Travelled', to: to.name, how: 'your own wheels', cost: 0 }); return }
  const driver = (s.crew ?? []).map(c => s.npcs.find(n => n.id === c.npcId)).find(n => n?.status === 'active' && n.templateId && content?.npc(n.templateId)?.ally?.perk === 'driver')
  if (driver) { events.push({ type: 'Travelled', to: to.name, how: `${driver.name}'s car`, cost: 0 }); return }
  if ((s.pc.eddies ?? 0) >= CAB_FARE) {
    s.pc.eddies = (s.pc.eddies ?? 0) - CAB_FARE
    events.push({ type: 'MoneyChanged', amount: -CAB_FARE, reason: `cab to ${to.district}`, balance: s.pc.eddies })
    events.push({ type: 'Travelled', to: to.name, how: 'a cab', cost: CAB_FARE })
    return
  }
  events.push({ type: 'Travelled', to: to.name, how: 'on foot (it takes hours)', cost: 0 })
  advancePhase(s, events, 1, 'walking across the city')
}

const EASIER: Record<Difficulty, Difficulty> = { legendary: 'incredible', incredible: 'heroic', heroic: 'professional', professional: 'difficult', difficult: 'everyday', everyday: 'everyday' }

export class ContactError extends Error {}

/**
 * Call a contact (friendly or allied, once a day each).
 * info: they might know something: the hardest open check on a thread's current step gets one step easier.
 * favor: they make a call for you: police heat −2, but you owe them (friendly → neutral; allies don't mind).
 */
export function callContact(s: GameState, rng: Rng, events: GameEvent[], npcId: string, ask: 'info' | 'favor', threadId: string | undefined, oracle: (q: string, hint: 'likely' | 'even' | 'unlikely') => boolean) {
  const n = s.npcs.find(x => x.id === npcId)
  if (!n || n.status !== 'active') throw new ContactError('They can\'t take a call right now')
  if (!['friendly', 'allied'].includes(n.attitude ?? '')) throw new ContactError(`${n.name} won't do you favours (needs friendly or allied)`)
  if (n.lastCalled === s.date) throw new ContactError(`You already called ${n.name} today`)
  n.lastCalled = s.date
  if (ask === 'favor') {
    addHeat(s, events, COPS, -2, `${n.name} made some calls`)
    if (n.attitude === 'friendly') n.attitude = 'neutral'
    events.push({ type: 'ContactCalled', id: n.id, name: n.name, ask, result: n.attitude === 'neutral' ? 'did it, but you owe them now' : 'did it, no questions' })
    return
  }
  const t: Thread | undefined = threadId ? s.threads.find(x => x.id === threadId && x.status === 'open') : s.threads.find(x => x.status === 'open' && x.known !== false && x.steps?.some(st => st.status === 'open'))
  const st = t?.steps?.find(x => x.status === 'open')
  const knows = oracle(`Does ${n.name} know something useful about "${st?.title ?? t?.title ?? 'the job'}"?`, n.attitude === 'allied' ? 'likely' : 'even')
  if (knows && st) {
    const hardest = st.paths.filter(p => p.status === 'open' && p.kind === 'check').sort((a, b) => DIFFICULTY_DV[b.difficulty ?? 'difficult'] - DIFFICULTY_DV[a.difficulty ?? 'difficult'])[0]
    if (hardest) hardest.difficulty = EASIER[hardest.difficulty ?? 'difficult']
    events.push({ type: 'ContactCalled', id: n.id, name: n.name, ask, result: hardest ? `knows something about "${st.title}": "${hardest.text}" is now ${hardest.difficulty}` : `knows something about "${st.title}"`, threadId: t!.id })
    return
  }
  events.push({ type: 'ContactCalled', id: n.id, name: n.name, ask, result: knows ? 'has gossip, nothing you can use' : 'doesn\'t know anything this time' })
  void rng
}
