import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { suggestedBuild } from '../chargen'
import { dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const runner = (seed: number) => run(createInitialState('n', seed), { type: 'pc.create', character: suggestedBuild('netrunner', 'Kit') }).state

/** Simple policy: zap ICE, take every control, search files, break gates. */
function playRun(s: GameState) {
  const all: GameEvent[] = []
  for (let i = 0; i < 60 && s.netrun?.status === 'active' && s.pc.hp > 0; i++) {
    const n = s.netrun.floors[s.netrun.floor]!
    const action = n.kind === 'ice' ? 'zap' : n.kind === 'control' ? 'control' : n.kind === 'file' ? 'eyedee' : 'backdoor'
    const r = run(s, { type: 'netrun.act', action })
    s = r.state; all.push(...r.events)
  }
  return { s, all }
}

describe('netrunning', () => {
  it('needs jacks and a deck', () => {
    expect(() => run(createInitialState('n', 1), { type: 'netrun.start', target: 'x', security: 'lax' })).toThrow(/Neural Jacks/)
  })
  it('a netrunner can jack in; the architecture ends in a root and has ICE', () => {
    const s = run(runner(1), { type: 'netrun.start', target: 'clinic', security: 'standard' }).state
    expect(s.netrun!.floors.at(-1)!.kind).toBe('root')
    expect(s.netrun!.floors.some(f => f.kind === 'ice')).toBe(true)
  })
  it('runs end: done, traced or out — and a netrunner usually gets through a lax system', () => {
    let done = 0
    for (let seed = 1; seed <= 40; seed++) {
      const { s } = playRun(run(runner(seed), { type: 'netrun.start', target: 'shop', security: 'lax' }).state)
      expect(s.netrun!.status === 'active' ? s.pc.hp <= 0 : true).toBe(true)
      if (s.netrun!.status === 'done') done++
    }
    expect(done).toBeGreaterThan(24)
  })
  it('tight systems are much harder', () => {
    let done = 0
    for (let seed = 1; seed <= 40; seed++) if (playRun(run(runner(seed), { type: 'netrun.start', target: 'corp', security: 'tight' }).state).s.netrun!.status === 'done') done++
    expect(done).toBeLessThan(32)
  })
  it('jacking out past live ICE hurts', () => {
    let s = run(runner(3), { type: 'netrun.start', target: 'x', security: 'standard' }).state
    s.netrun!.floor = s.netrun!.floors.findIndex(f => f.kind === 'ice')
    const hp = s.pc.hp
    s = run(s, { type: 'netrun.act', action: 'jackout' }).state
    expect(s.pc.hp).toBeLessThan(hp)
    expect(s.netrun!.status).toBe('out')
  })
})
