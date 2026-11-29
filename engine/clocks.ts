// A world that moves (house design): every faction has a clock toward its goal. Time and closed scenes tick it,
// the player's interference sets it back, and a full clock means the faction makes its move:
// an open side thread tied to it dead-ends ("they got there first") and the clock starts over.
import type { Rng } from './rng'
import type { GameEvent, GameState, Thread } from './types'

export const CLOCK_SIZE = 6
/** each tick fills a segment on 5-6 (d6) */
export const TICK_ON = 5

export interface ClockDeps {
  deadEnd: (t: Thread, why: string) => void
}

export function ensureClocks(s: GameState) {
  for (const f of s.factions) f.clock ??= { filled: 1, size: CLOCK_SIZE, moves: 0 }
}

function tick(s: GameState, rng: Rng, events: GameEvent[], deps: ClockDeps, ticks: number, why: string) {
  ensureClocks(s)
  for (const f of s.factions) {
    const c = f.clock!
    let gained = 0
    for (let i = 0; i < ticks; i++) if (rng.die(6) >= TICK_ON) gained++
    if (!gained) continue
    const from = c.filled
    c.filled = Math.min(c.size, c.filled + gained)
    events.push({ type: 'ClockTicked', id: f.id, name: f.name, from, to: c.filled, size: c.size, reason: why, known: f.known })
    if (c.filled >= c.size) factionMoves(s, events, deps, f.id)
  }
}

function factionMoves(s: GameState, events: GameEvent[], deps: ClockDeps, id: string) {
  const f = s.factions.find(x => x.id === id)!
  const c = f.clock!
  c.filled = 0
  c.moves += 1
  // a side thread they were tangled in: they get there first
  const lost = s.threads.find(t => t.status === 'open' && t.kind !== 'main' && !t.gig && !t.wanted && t.factionIds?.includes(id))
  events.push({ type: 'FactionMoved', id, name: f.name, goal: f.goal, moves: c.moves, threadLost: lost?.title, known: f.known })
  if (lost) deps.deadEnd(lost, `${f.name} got there first`)
  f.notes.push(`Made a move toward: ${f.goal} (#${c.moves})`)
}

export function setBack(s: GameState, events: GameEvent[], id: string, n: number, why: string) {
  ensureClocks(s)
  const f = s.factions.find(x => x.id === id)
  if (!f || !f.clock || f.clock.filled === 0) return
  const from = f.clock.filled
  f.clock.filled = Math.max(0, from - n)
  events.push({ type: 'ClockTicked', id, name: f.name, from, to: f.clock.filled, size: f.clock.size, reason: why, known: f.known })
}

/** Runs after every action: time passing ticks clocks; hurting a faction or finishing threads against it sets it back. */
export function clocksFromEvents(s: GameState, rng: Rng, events: GameEvent[], deps: ClockDeps) {
  if (!s.factions.length) return
  const out: GameEvent[] = []
  for (const e of [...events]) {
    if (e.type === 'Rested' && e.days > 0) tick(s, rng, out, deps, Math.min(e.days, 10), `${e.days} day${e.days > 1 ? 's' : ''} pass`)
    if (e.type === 'SceneClosed') tick(s, rng, out, deps, 1, 'time moves on')
    if (e.type === 'HeatChanged' && e.to > e.from && e.who !== 'cops') setBack(s, out, e.who, 1, 'you hurt their people')
    if (e.type === 'ThreadUpdated' && e.status === 'resolved') {
      const t = s.threads.find(x => x.id === e.id)
      for (const fid of t?.factionIds ?? []) setBack(s, out, fid, 2, `"${t!.title}" went against them`)
    }
  }
  events.push(...out)
}
