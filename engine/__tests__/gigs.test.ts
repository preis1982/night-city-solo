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
