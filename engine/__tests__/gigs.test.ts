import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}

describe('gigs', () => {
  it('loads templates', () => { expect(content.gigs.size).toBeGreaterThanOrEqual(10); expect(content.errors).toEqual([]) })
  it('posts three offers once per day; low rep gets low-risk work', () => {
    const { state } = run(createInitialState('g', 1), { type: 'gig.board' })
    expect(state.gigOffers).toHaveLength(3)
    expect(state.gigOffers!.every(o => (content.gig(o.templateId)!.minRep) <= 1)).toBe(true)
    expect(state.gigOffers!.every(o => !/\{\w+\}/.test(o.title + o.summary))).toBe(true)
    expect(() => run(state, { type: 'gig.board' })).toThrow(/tomorrow/)
  })
  it('taking a gig makes a thread with steps, pay and a deadline; finishing it pays and raises rep', () => {
    let { state: s } = run(createInitialState('g', 2), { type: 'gig.board' })
    const offer = s.gigOffers!.find(o => o.risk === 1) ?? s.gigOffers![0]!
    s = run(s, { type: 'gig.accept', id: offer.id }).state
    const t = s.threads.at(-1)!
    expect(t.gig).toBeDefined()
    expect(t.steps!.length).toBeGreaterThan(0)
    expect(t.deadline).toBeDefined()
    s.pc.eddies = 0
    let guard = 0
    while (s.threads.at(-1)!.status === 'open' && guard++ < 10) s = run(s, { type: 'thread.stepDone', id: t.id }).state
    expect(s.threads.find(x => x.id === t.id)!.status).toBe('resolved')
    expect(s.pc.rep).toBeGreaterThan(0)
    expect(s.pc.eddies).toBeGreaterThan(0)
  })
  it('missing the deadline costs reputation', () => {
    let { state: s } = run(createInitialState('g', 3), { type: 'gig.board' })
    s.pc.rep = 3
    s = run(s, { type: 'gig.accept', id: s.gigOffers![0]!.id }, { type: 'rest', days: 20 }).state
    expect(s.threads.at(-1)!.status === 'failed' || s.threads.some(t => t.gig && t.status === 'failed')).toBe(true)
    expect(s.pc.rep).toBe(2)
  })
  it('risky clients sometimes stiff you, which opens a collection thread', () => {
    let stiffed = 0
    for (let seed = 1; seed < 40; seed++) {
      let s = createInitialState('g', seed)
      s.pc.rep = 6
      s = run(s, { type: 'gig.board' }).state
      const o = s.gigOffers!.find(x => x.risk >= 2)
      if (!o) continue
      s = run(s, { type: 'gig.accept', id: o.id }).state
      const id = s.threads.at(-1)!.id
      for (let i = 0; i < 6 && s.threads.find(t => t.id === id)!.status === 'open'; i++) s = run(s, { type: 'thread.stepDone', id }).state
      if (s.threads.some(t => t.title.startsWith('Collect from'))) stiffed++
    }
    expect(stiffed).toBeGreaterThan(0)
  })
})

import { buildCharacter, suggestedBuild, validateCharacter } from '../chargen'
import { ROLES } from '../roles'
describe('character creation and lifepath', () => {
  it('every role has a valid suggested build', () => {
    for (const r of ROLES) {
      const c = suggestedBuild(r.id, 'X')
      expect(validateCharacter(c), r.id).toEqual([])
      const pc = buildCharacter(c, content)
      expect(pc.weapons.length).toBeGreaterThan(0)
      expect(pc.maxHp).toBeGreaterThan(20)
    }
  })
  it('rejects overspent points', () => {
    const c = suggestedBuild('solo')
    c.stats.REF = 8; c.stats.INT = 8; c.stats.COOL = 8
    expect(validateCharacter(c).join()).toMatch(/Stats/)
  })
  it('pc.create then lifepath gives a past, people and a personal thread', () => {
    let { state: s } = run(createInitialState('c', 5), { type: 'pc.create', character: suggestedBuild('netrunner', 'Kit') }, { type: 'lifepath.roll' })
    expect(s.pc.name).toBe('Kit')
    expect(s.pc.lifepath).toHaveLength(8)
    expect(s.npcs.some(n => n.attitude === 'hostile')).toBe(true)
    expect(s.threads.some(t => t.title.startsWith('Personal:'))).toBe(true)
    expect(() => run(s, { type: 'lifepath.roll' })).toThrow()
  })
})

describe('heat', () => {
  it('putting people down in public raises police heat; lying low cools it', () => {
    let s = createInitialState('h', 2)
    s = run(s, { type: 'npc.spawn', template: 'street-punk', count: 2 }, { type: 'combat.start' }).state
    for (let i = 0; i < 60 && s.combat; i++) { try { s = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.attack' }).state } catch { s = run(s, { type: 'combat.advance' }).state } }
    const h = s.heat?.cops ?? 0
    expect(h).toBeGreaterThan(0)
    s = run(s, { type: 'rest', days: 6 }).state
    expect(s.heat?.cops ?? 0).toBeLessThan(h)
  })
  it('very high heat opens a Wanted thread; clearing it drops the heat', () => {
    let s = createInitialState('h', 3)
    s.heat = { cops: 7 }
    s.pc.eddies = 5000
    s = run(s, { type: 'npc.spawn', template: 'street-punk', count: 1 }).state
    s.npcs[0]!.hp = 1
    s = run(s, { type: 'combat.start' }).state
    for (let i = 0; i < 30 && s.combat; i++) { try { s = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.attack' }).state } catch { s = run(s, { type: 'combat.advance' }).state } }
    const w = s.threads.find(t => t.wanted)
    expect(w).toBeDefined()
    s = run(s, { type: 'thread.attempt', id: w!.id, pathId: 'p2' }).state
    expect(s.heat!.cops).toBe(2)
  })
  it('high heat sends trouble when a scene opens', () => {
    let trouble = 0
    for (let seed = 1; seed < 30; seed++) {
      let s = createInitialState('h', seed)
      s.heat = { cops: 9 }
      const r = run(s, { type: 'scene.open', title: 'x' })
      if (r.events.some(e => e.type === 'HeatTrouble')) { trouble++; expect(r.state.npcs.length).toBeGreaterThan(0) }
    }
    expect(trouble).toBeGreaterThan(10)
  })
})

describe('death and the next character', () => {
  const dead = () => {
    for (let seed = 1; seed < 60; seed++) {
      let s = createInitialState('d', seed)
      s.pc.hp = 2; s.pc.armor = { head: 0, body: 0 }; s.pc.lastChanceDate = s.date
      s = run(s, { type: 'npc.spawn', template: 'cyberpsycho', count: 1 }, { type: 'combat.start' }).state
      for (let i = 0; i < 40 && s.combat; i++) s = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' }).state
      if (s.pc.dead) return s
    }
    throw new Error('never died')
  }
  it('a failed death save flatlines the character and blocks play', () => {
    const s = dead()
    expect(s.pc.killedBy).toMatch(/Cyberpsycho/)
    expect(() => run(s, { type: 'check', skill: 'Athletics', dv: 10 })).toThrow(/dead/)
  })
  it('the next character inherits the world, a memorial and a revenge thread', () => {
    let s = dead()
    s.threads.push({ id: 'tx', title: 'The big job', status: 'open', progress: 0, notes: [], kind: 'side', known: true })
    s.heat = { cops: 5 }
    s = run(s, { type: 'pc.create', character: suggestedBuild('nomad', 'Rook') }).state
    expect(s.pc.name).toBe('Rook')
    expect(s.pc.dead).toBeUndefined()
    expect(s.fallen![0]!.name).toBe('Nyx')
    expect(s.threads.find(t => t.id === 'tx')!.status).toBe('open')
    expect(s.threads.some(t => t.title === 'Avenge Nyx')).toBe(true)
    expect(s.heat).toEqual({})
  })
})
