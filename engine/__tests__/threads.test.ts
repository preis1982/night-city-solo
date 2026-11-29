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
/** A side job with two steps; the first can be done three ways. */
function withJob(seed = 3, critical = true) {
  let { state } = run(createInitialState('t', seed),
    { type: 'location.add', name: 'Docks', enter: false },
    { type: 'thread.add', title: 'Find the courier', goal: 'bring the package back' })
  const t = state.threads[0]!
  ;({ state } = run(state, { type: 'thread.plan', id: t.id, plan: {
    requirement: 'get the package',
    steps: [
      { title: 'Find where the courier hides', critical, paths: [
        { text: 'ask around', kind: 'check', skill: 'Streetwise', difficulty: 'legendary' },
        { text: 'bribe a dock worker', kind: 'pay', cost: 100 },
        { text: 'check the docks', kind: 'go', locationId: state.locations[0]!.id },
      ] },
      { title: 'Take the package', critical: true, paths: [{ text: 'grab it', kind: 'check', skill: 'Athletics', difficulty: 'everyday' }] },
    ],
    fallout: { title: 'The courier talks', summary: 'word gets around', goal: 'lie low' },
    pay: 800,
  } }))
  return state
}

describe('threads with steps and paths', () => {
  it('a plan gives ordered steps, a requirement and paths', () => {
    const s = withJob()
    const t = s.threads[0]!
    expect(t.steps!.map(x => x.title)).toEqual(['Find where the courier hides', 'Take the package'])
    expect(t.steps![0]!.paths.map(p => p.kind)).toEqual(['check', 'pay', 'go'])
    expect(t.requirement).toBe('get the package')
  })
  it('different paths complete the same step: paying, or just going there', () => {
    const paid = run(withJob(), { type: 'thread.attempt', id: 't2', pathId: 'p2' })
    expect(paid.state.threads[0]!.steps![0]!.status).toBe('done')
    expect(paid.state.pc.eddies).toBe(400)
    const s = withJob()
    const went = run(s, { type: 'location.enter', id: s.locations[0]!.id })
    expect(went.state.threads[0]!.steps![0]!.status).toBe('done')
  })
  it('a failed path is burned and cannot be retried', () => {
    const r = run(withJob(), { type: 'thread.attempt', id: 't2', pathId: 'p1' })
    expect(r.state.threads[0]!.steps![0]!.paths[0]!.status).toBe('failed')
    expect(() => run(r.state, { type: 'thread.attempt', id: 't2', pathId: 'p1' })).toThrow(/closed/)
  })
  it('when every path and the plan B fail on a critical step, a side job dead-ends and its fallout opens', () => {
    let s = withJob()
    s.threads[0]!.steps![0]!.paths = s.threads[0]!.steps![0]!.paths.slice(0, 1) // only the impossible check
    s = run(s, { type: 'thread.attempt', id: 't2', pathId: 'p1' }).state
    expect(s.threads[0]!.status).toBe('open')
    const r = run(s, { type: 'thread.improvise', id: 't2', text: 'pose as a cop', skill: 'Acting', difficulty: 'legendary' })
    expect(r.state.threads[0]!.status).toBe('failed')
    expect(r.events.some(e => e.type === 'ThreadDeadEnd')).toBe(true)
    expect(r.state.threads.some(t => t.title === 'The courier talks' && t.status === 'open')).toBe(true)
    expect(() => run(r.state, { type: 'thread.improvise', id: 't2', text: 'again', skill: 'Acting', difficulty: 'everyday' })).toThrow()
  })
  it('only one plan B per step', () => {
    let s = withJob()
    s = run(s, { type: 'thread.improvise', id: 't2', text: 'sweet-talk', skill: 'Persuasion', difficulty: 'legendary' }).state
    expect(() => run(s, { type: 'thread.improvise', id: 't2', text: 'again', skill: 'Persuasion', difficulty: 'everyday' })).toThrow(/already/)
  })
  it('an optional step can fail without killing the job', () => {
    let s = withJob(3, false)
    s.threads[0]!.steps![0]!.paths = s.threads[0]!.steps![0]!.paths.slice(0, 1)
    s = run(s, { type: 'thread.attempt', id: 't2', pathId: 'p1' }, { type: 'thread.improvise', id: 't2', text: 'x', skill: 'Acting', difficulty: 'legendary' }).state
    expect(s.threads[0]!.status).toBe('open')
    expect(s.threads[0]!.steps![0]!.status).toBe('failed')
  })
  it('finishing every step resolves the thread and pays', () => {
    let s = withJob()
    s = run(s, { type: 'thread.attempt', id: 't2', pathId: 'p2' }).state
    s.pc.skills.push({ name: 'Athletics', stat: 'DEX', level: 10 })
    const r = run(s, { type: 'thread.attempt', id: 't2', pathId: 'p1' })
    expect(r.state.threads[0]!.status).toBe('resolved')
    expect(r.state.pc.eddies).toBe(400 + 800)
  })
  it('steps go in order', () => {
    expect(() => run(withJob(), { type: 'thread.attempt', id: 't2', stepId: 's2', pathId: 'p1' })).toThrow(/First/)
  })
  it('the main plot never dead-ends: it falls back to the hard way', () => {
    let { state: s } = run(createInitialState('m', 2), { type: 'thread.add', title: 'Main', kind: 'main' })
    s.threads[0]!.stages = ['Learn the truth']
    s = run(s, { type: 'thread.plan', id: 't1', plan: { steps: [{ title: 'x', critical: true, paths: [{ text: 'hack it', kind: 'check', skill: 'Streetwise', difficulty: 'legendary' }] }] } }).state
    expect(s.threads[0]!.steps![0]!.detail).toBe('Learn the truth')
    s = run(s, { type: 'thread.attempt', id: 't1', pathId: 'p1' }, { type: 'thread.improvise', id: 't1', text: 'y', skill: 'Acting', difficulty: 'legendary' }).state
    expect(s.threads[0]!.status).toBe('open')
    expect(s.threads[0]!.steps![0]!.paths.some(p => p.hardWay)).toBe(true)
  })
  it('a fight path completes on victory', () => {
    let { state: s } = run(createInitialState('f', 4), { type: 'thread.add', title: 'Clear the squat' })
    s = run(s, { type: 'thread.plan', id: 't1', plan: { steps: [{ title: 'Clear them out', critical: true, paths: [{ text: 'go in shooting', kind: 'fight', enemy: 'street-punk', count: 1 }] }] } }).state
    s = run(s, { type: 'thread.attempt', id: 't1', pathId: 'p1' }).state
    expect(s.combat).not.toBeNull()
    for (let i = 0; i < 100 && s.combat; i++) s = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.attack' }).state
    expect(['resolved', 'failed', 'open']).toContain(s.threads[0]!.status)
    expect(s.threads[0]!.pendingFight).toBeUndefined()
    expect(s.threads[0]!.steps![0]!.paths[0]!.status).not.toBe('open')
  })
  it('deadlines: when the date passes, the job is gone', () => {
    let { state: s } = run(createInitialState('d', 4), { type: 'thread.add', title: 'Rush job' })
    s = run(s, { type: 'thread.plan', id: 't1', plan: { deadlineDays: 2, steps: [{ title: 'do it', critical: true, paths: [{ text: 'do it', kind: 'check', skill: 'Athletics', difficulty: 'everyday' }] }] } }).state
    s = run(s, { type: 'rest', days: 5 }).state
    expect(s.threads[0]!.status).toBe('failed')
    expect(s.threads[0]!.deadEnd).toMatch(/time/)
  })
  it('narrative progress (the bookkeeper) completes the current step', () => {
    const r = run(withJob(), { type: 'thread.update', id: 't2', progressDelta: 1, note: 'the bartender spilled it' })
    expect(r.state.threads[0]!.steps![0]!.status).toBe('done')
    expect(r.state.threads[0]!.steps![0]!.outcome).toBe('the bartender spilled it')
  })
})

import { skillForText } from '../skills'
describe('plan clean-up', () => {
  it('fixes skills the model got wrong from the wording', () => {
    expect(skillForText('Negotiate with the nomads', 'Brawling')).toBe('Persuasion')
    expect(skillForText('Hack the neural grid', 'Perception')).toBe('Electronics/Security Tech')
    expect(skillForText('Sneak through the vents', 'Stealth')).toBe('Stealth')
    expect(skillForText('Hold the line', 'Handgun')).toBeUndefined()
  })
  it('all-optional plans become critical, the last step is always critical, junk requirements are replaced', () => {
    let { state: s } = run(createInitialState('c', 1), { type: 'thread.add', title: 'Job' })
    s = run(s, { type: 'thread.plan', id: 't1', plan: { requirement: 'THREAD_BREAKDOWN', steps: [
      { title: 'a', critical: false, paths: [{ text: 'talk them round', kind: 'check', skill: 'Brawling', difficulty: 'difficult' }] },
      { title: 'b', critical: false, paths: [{ text: 'x', kind: 'pay', cost: 10 }] },
    ] } }).state
    expect(s.threads[0]!.steps!.every(x => x.critical)).toBe(true)
    expect(s.threads[0]!.steps![0]!.paths[0]!.skill).toBe('Persuasion')
    expect(s.threads[0]!.requirement).toMatch(/^Done when/)
  })
})
