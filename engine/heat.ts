// Heat (house design): who's looking for you, and how hard. 0-10 with the cops and with each faction.
// Violence raises it, lying low cools it, and high heat sends trouble your way.
import type { Rng } from './rng'
import type { GameEvent, GameState, Thread } from './types'

export const HEAT_MAX = 10
export const WANTED_AT = 8
export const COPS = 'cops'

export const heatOf = (s: GameState, who: string) => s.heat?.[who] ?? 0

export function addHeat(s: GameState, events: GameEvent[], who: string, n: number, why: string) {
  if (!n) return
  s.heat ??= {}
  const from = heatOf(s, who)
  const to = Math.max(0, Math.min(HEAT_MAX, from + n))
  if (to === from) return
  s.heat[who] = to
  const name = who === COPS ? 'the cops' : s.factions.find(f => f.id === who)?.name ?? who
  events.push({ type: 'HeatChanged', who, name, from, to, reason: why })
}

/** Look at what just happened and adjust heat. Runs after every action. */
export function heatFromEvents(s: GameState, events: GameEvent[], newThread: (t: Omit<Thread, 'id' | 'status' | 'progress' | 'notes'>) => string) {
  const out: GameEvent[] = []
  const safe = s.locations.find(l => l.id === s.locationId)?.safe
  for (const e of events) {
    if (e.type === 'DamageDealt' && e.target !== 'pc' && e.state === 'down') {
      const n = s.npcs.find(x => x.id === e.target)
      if (!n || n.ally) continue
      if (!safe) addHeat(s, out, COPS, 1, `${n.name} put down in public`)
      if (n.factionId) addHeat(s, out, n.factionId, 2, `you hurt one of theirs (${n.name})`)
    }
    if (e.type === 'Takedown' && e.success && e.lethal) addHeat(s, out, COPS, 1, 'a body in a guarded building')
    if (e.type === 'NetrunEnded' && e.outcome === 'traced') addHeat(s, out, COPS, 2, `traced in ${e.target}'s network`)
    if (e.type === 'InfiltrationEnded' && e.outcome === 'loud') addHeat(s, out, COPS, 1, 'an infiltration went loud')
    if (e.type === 'TakenOut' && e.fate === 'captured') addHeat(s, out, COPS, 1, 'your face is on file now')
    if (e.type === 'Rested') {
      const cool = Math.floor(e.days / (safe ? 2 : 3))
      for (const who of Object.keys(s.heat ?? {})) addHeat(s, out, who, -cool, safe ? 'lying low in the safehouse' : 'lying low')
    }
  }
  // very wanted: a thread to clear your name (once at a time)
  if (heatOf(s, COPS) >= WANTED_AT && !s.threads.some(t => t.wanted && t.status === 'open')) {
    const safeId = s.locations.find(l => l.safe)?.id
    newThread({
      title: 'Wanted', kind: 'side', known: true, wanted: true,
      summary: `${s.pc.name}'s face is on every police feed. Patrols are looking.`,
      goal: 'Get the heat off before someone collects', requirement: 'Make the police lose interest',
      steps: [{ id: 's1', title: 'Make the police lose interest', critical: true, status: 'open', effect: 'clear-heat', paths: [
        { id: 'p1', text: 'Scrub your records from the police database', kind: 'check', skill: 'Electronics/Security Tech', difficulty: 'heroic', status: 'open' },
        { id: 'p2', text: 'Pay a fixer to make it go away', kind: 'pay', cost: 1500, status: 'open' },
        { id: 'p3', text: 'Lean on a cop who owes favours', kind: 'check', skill: 'Streetwise', difficulty: 'professional', status: 'open' },
        ...(safeId ? [{ id: 'p4', text: 'Go to ground in your safehouse', kind: 'go' as const, locationId: safeId, status: 'open' as const }] : []),
      ] }],
    })
  }
  events.push(...out)
}

/** A new scene: does the heat catch up? Chance in 10 = (highest heat - 3). Returns who's coming (template + count), or null. */
export function heatTrouble(s: GameState, rng: Rng, events: GameEvent[]): { template: string, count: number, who: string } | null {
  const entries = Object.entries(s.heat ?? {}).filter(([, v]) => v >= 4).sort((a, b) => b[1] - a[1])
  const top = entries[0]
  if (!top) return null
  const [who, heat] = top
  if (rng.die(10) > heat - 3) return null
  const cops = who === COPS
  const template = cops ? (heat >= 8 ? 'swat-officer' : 'beat-cop') : 'gang-enforcer'
  const count = cops ? (heat >= 8 ? 1 : 2) : 1 + Math.floor(heat / 4)
  const name = cops ? 'the cops' : s.factions.find(f => f.id === who)?.name ?? who
  events.push({ type: 'HeatTrouble', who, name, text: cops ? `${name} have a description and a patrol nearby` : `${name} have sent people to settle the score` })
  return { template, count, who }
}
