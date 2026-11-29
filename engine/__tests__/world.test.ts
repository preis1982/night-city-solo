import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'
import { worldBrief, type WorldInput } from '../world'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}

const WORLD: WorldInput = {
  premise: 'A memory-dealer is selling stolen minds in Watson.',
  tone: 'noir',
  factions: [
    { key: 'glasshouse', name: 'Glasshouse Collective', kind: 'gang', goal: 'corner the black-market braindance trade', attitude: 'unfriendly', leader: 'mira', secret: '', known: true },
    { key: 'kessler', name: 'Kessler Biotics', kind: 'corp', goal: 'bury a failed trial', attitude: 'neutral', secret: 'they ran the trial', known: false },
  ],
  locations: [
    { key: 'clinic', name: 'Saint Oza Clinic', district: 'Watson', description: 'a back-alley ripper clinic' },
    { key: 'arcade', name: 'Neon Koi Arcade', district: 'Watson', description: 'a dead arcade turned BD den' },
  ],
  npcs: [
    { key: 'oza', name: 'Doc Oza', role: 'ripperdoc', description: 'tired hands', plotRole: 'contact', location: 'clinic', attitude: 'friendly', secret: '', known: true },
    { key: 'mira', name: 'Mira Vance', role: 'gang boss', description: 'silver eyes', plotRole: 'key', faction: 'glasshouse', location: 'arcade', attitude: 'unfriendly', secret: 'works for Kessler', known: false },
    { key: 'ghost', name: 'The Curator', role: 'memory dealer', description: 'never seen', plotRole: 'minor', faction: 'nope', attitude: 'hostile', secret: '', known: false },
  ],
  bigBad: { kind: 'npc', key: 'ghost' },
  plot: { title: 'Stolen Minds', summary: 's', goal: 'find the Curator', stages: ['a', 'b', 'c'], npcs: ['ghost', 'mira'], locations: ['arcade'], factions: ['kessler'] },
  sideThreads: [
    { title: 'Oza\'s missing nurse', summary: 'x', goal: 'find the nurse', reward: 'free surgery', plotLink: 'the nurse was a donor', giver: 'oza', npcs: [], locations: ['clinic', 'nowhere'], factions: [], known: true },
  ],
  opening: { title: 'Oza calls in a favour', intent: 'hear Oza out', location: 'clinic' },
}

describe('world creation', () => {
  it('builds linked entities, marks the big bad, drops dangling refs', () => {
    const { state, events } = run(createInitialState('w', 1), { type: 'world.create', world: WORLD })
    expect(events[0]).toMatchObject({ type: 'WorldCreated', factions: 2, npcs: 3, locations: 2, threads: 2 })
    expect(state.world!.bigBad).toEqual({ kind: 'npc', id: 'n-ghost' })
    expect(state.npcs.find(n => n.id === 'n-ghost')).toMatchObject({ plotRole: 'big-bad', factionId: undefined })
    expect(state.npcs.find(n => n.id === 'n-mira')).toMatchObject({ factionId: 'f-glasshouse', locationId: 'l-arcade', known: false })
    expect(state.factions.find(f => f.id === 'f-glasshouse')!.leaderId).toBe('n-mira')
    const side = state.threads.find(t => t.kind === 'side')!
    expect(side).toMatchObject({ giverId: 'n-oza', locationIds: ['l-clinic'] })
    expect(state.threads.find(t => t.kind === 'main')!.stages).toHaveLength(3)
  })

  it('rejects a second world and a missing big bad', () => {
    const { state } = run(createInitialState('w', 1), { type: 'world.create', world: WORLD })
    expect(() => dispatch(state, { type: 'world.create', world: WORLD }, content)).toThrow(ActionError)
    expect(() => dispatch(createInitialState('w', 1), { type: 'world.create', world: { ...WORLD, bigBad: { kind: 'faction', key: 'ghost' } } }, content)).toThrow(/Big bad/)
  })
})

describe('tracking', () => {
  const base = () => run(createInitialState('w', 1), { type: 'world.create', world: WORLD }).state

  it('opening a scene at a location enters it; the brief shows who is here and what can be done', () => {
    const { state, events } = run(base(), { type: 'scene.open', title: 'Clinic', intent: '', locationId: 'l-clinic' })
    expect(state.locationId).toBe('l-clinic')
    expect(events.some(e => e.type === 'LocationEntered' && e.firstVisit)).toBe(true)
    const brief = worldBrief(state, { secrets: false })
    expect(brief).toMatch(/CURRENT LOCATION: Saint Oza Clinic/)
    expect(brief).toMatch(/USUALLY FOUND HERE: Doc Oza/)
    expect(brief).toMatch(/CAN MOVE FORWARD HERE: "Oza's missing nurse"/)
    expect(brief).not.toMatch(/works for Kessler|BIG BAD/)
    expect(worldBrief(state, { secrets: true })).toMatch(/BIG BAD .*The Curator/)
  })

  it('returning later shows it as a revisit', () => {
    const { events } = run(base(), { type: 'location.enter', id: 'l-clinic' }, { type: 'location.enter', id: 'l-arcade' }, { type: 'location.enter', id: 'l-clinic' })
    expect(events.filter(e => e.type === 'LocationEntered').map(e => e.type === 'LocationEntered' && e.firstVisit)).toEqual([true, true, false])
  })

  it('npc/faction/thread updates are recorded with events', () => {
    const { state, events } = run(base(),
      { type: 'npc.update', id: 'n-mira', known: true, attitude: 'hostile', note: 'threatened Nyx' },
      { type: 'faction.update', id: 'f-kessler', known: true, attitude: 'unfriendly' },
      { type: 'thread.update', id: 't-main', progressDelta: 5, note: 'found the arcade' },
      { type: 'location.add', name: 'Dock 9', district: 'Northside', enter: true },
      { type: 'location.add', name: 'dock 9', enter: false })
    expect(events.some(e => e.type === 'NpcMet')).toBe(true)
    expect(state.npcs.find(n => n.id === 'n-mira')).toMatchObject({ known: true, attitude: 'hostile' })
    expect(state.factions.find(f => f.id === 'f-kessler')).toMatchObject({ known: true, attitude: 'unfriendly' })
    expect(state.threads.find(t => t.id === 't-main')!.progress).toBe(3) // capped at stages
    expect(state.locations.filter(l => l.name.toLowerCase() === 'dock 9')).toHaveLength(1)
    expect(state.locations.find(l => l.id === state.locationId)!.name).toBe('Dock 9')
  })
})

import { WorldInputSchema } from '../world'
describe('world input', () => {
  it('trims over-long generated text instead of rejecting the whole world', () => {
    const long = 'x'.repeat(2000)
    const r = WorldInputSchema.safeParse({ ...WORLD, plot: { ...WORLD.plot, stages: [long, long, long] }, premise: long })
    expect(r.success).toBe(true)
    expect(r.data!.plot.stages[0]!.length).toBeLessThanOrEqual(600)
    expect(r.data!.premise.endsWith('…')).toBe(true)
  })
})

describe('place notes', () => {
  it('skips near-duplicate notes', () => {
    const s0 = run(createInitialState('w', 1), { type: 'world.create', world: WORLD }).state
    const { state } = run(s0,
      { type: 'location.note', id: 'l-clinic', note: 'Viper drone landing pads spotted near shipping crates.' },
      { type: 'location.note', id: 'l-clinic', note: 'Viper drone landing pads found near the shipping crates.' },
      { type: 'location.note', id: 'l-clinic', note: 'Oza keeps a shotgun under the counter.' })
    expect(state.locations.find(l => l.id === 'l-clinic')!.notes).toHaveLength(2)
  })
})

import { deniedPresence } from '../world'
describe('oracle presence guard', () => {
  const npcs = [{ id: 'n-mara', name: 'Mara', notes: [] }, { id: 'n-oza', name: 'Doc Oza', notes: [] }, { id: 'n-vex', name: 'Vex', notes: [] }] as any
  const ask = (question: string, answer: 'yes' | 'no') => ({ type: 'OracleAsked', question, answer, oracleId: 'x', oracleName: 'x', likelihood: 'even', likelihoodLabel: 'Even', dice: 'd20', roll: 3, result: answer === 'yes' ? 'Yes' : 'No', complication: false }) as any
  it('flags NPCs an oracle said are not present', () => {
    expect([...deniedPresence([ask('Is Mara present in her usual abandoned atrium?', 'no')], npcs)]).toEqual(['n-mara'])
    expect([...deniedPresence([ask('Is Doc Oza at the clinic tonight?', 'no')], npcs)]).toEqual(['n-oza'])
  })
  it('ignores yes answers and non-presence questions', () => {
    expect(deniedPresence([ask('Is Mara present?', 'yes')], npcs).size).toBe(0)
    expect(deniedPresence([ask('Does Vex trust me?', 'no')], npcs).size).toBe(0)
  })
})

describe('safehouses', () => {
  it('a place can be marked safe and unmarked', () => {
    let { state, events } = run(createInitialState('w', 1), { type: 'location.add', name: 'My cube', enter: true })
    ;({ state, events } = run(state, { type: 'location.safe', id: state.locations[0]!.id, safe: true }))
    expect(state.locations[0]!.safe).toBe(true)
    expect(events.some(e => e.type === 'SafehouseSet' && e.safe)).toBe(true)
    ;({ state } = run(state, { type: 'location.safe', id: state.locations[0]!.id, safe: false }))
    expect(state.locations[0]!.safe).toBe(false)
  })
})

describe('faction clocks', () => {
  const withFaction = () => {
    let { state: s } = run(createInitialState('w', 7), { type: 'thread.add', title: 'Beat them to it' })
    s.factions.push({ id: 'f-x', name: 'The Syndicate', kind: 'gang', goal: 'take the docks', attitude: 'hostile', notes: [], known: true })
    s.threads[0]!.factionIds = ['f-x']
    return s
  }
  it('time passing fills the clock; a full clock is a move and the tied thread dead-ends', () => {
    let s = withFaction()
    let moved = false
    for (let i = 0; i < 12 && !moved; i++) {
      const r = run(s, { type: 'rest', days: 5 })
      s = r.state
      if (r.events.some(e => e.type === 'FactionMoved')) moved = true
    }
    expect(moved).toBe(true)
    expect(s.threads[0]!.status).toBe('failed')
    expect(s.threads[0]!.deadEnd).toMatch(/got there first/)
  })
  it('finishing a thread against them sets the clock back', () => {
    let s = withFaction()
    s = run(s, { type: 'rest', days: 1 }).state
    s.factions[0]!.clock = { filled: 4, size: 6, moves: 0 }
    s = run(s, { type: 'thread.update', id: s.threads[0]!.id, status: 'resolved', progressDelta: 0 }).state
    expect(s.factions[0]!.clock!.filled).toBe(2)
  })
})

describe('the city: time, travel, contacts', () => {
  const town = () => {
    let { state: s } = run(createInitialState('c', 3),
      { type: 'location.add', name: 'Bar', district: 'Watson', enter: true },
      { type: 'location.add', name: 'Clinic', district: 'Heywood' })
    return s
  }
  it('closing scenes moves the clock; resting wakes you in the morning; shops close at night', () => {
    let s = town()
    s = run(s, { type: 'location.vendor', id: s.locations[0]!.id, vendor: 'general' }, { type: 'time.set', time: 'evening' }, { type: 'scene.open', title: 'a' }, { type: 'scene.close', chaosDelta: 0 }).state
    expect(s.time).toBe('night')
    expect(() => run(s, { type: 'item.buy', itemId: 'stim', qty: 1 })).toThrow(/night/)
    s = run(s, { type: 'rest', days: 1 }).state
    expect(s.time).toBe('morning')
    expect(() => run(s, { type: 'item.buy', itemId: 'stim', qty: 1 })).not.toThrow()
  })
  it('crossing districts costs a cab fare unless you own wheels', () => {
    let s = town()
    const eb = s.pc.eddies!
    s = run(s, { type: 'location.enter', id: s.locations[1]!.id }).state
    expect(s.pc.eddies).toBe(eb - 25)
    s.pc.inventory!.push({ id: 'v', itemId: 'veh-moto', name: 'Street Bike', kind: 'gear', qty: 1, equipped: false })
    s = run(s, { type: 'location.enter', id: s.locations[0]!.id }).state
    expect(s.pc.eddies).toBe(eb - 25)
  })
  it('contacts: one call a day; a favour cools the heat but costs goodwill', () => {
    let { state: s } = run(createInitialState('c', 3), { type: 'npc.add', name: 'Doc', attitude: 'friendly' })
    s.heat = { cops: 5 }
    s = run(s, { type: 'contact.call', id: s.npcs[0]!.id, ask: 'favor' }).state
    expect(s.heat.cops).toBe(3)
    expect(s.npcs[0]!.attitude).toBe('neutral')
    expect(() => run(s, { type: 'contact.call', id: s.npcs[0]!.id, ask: 'info' })).toThrow()
  })
})
