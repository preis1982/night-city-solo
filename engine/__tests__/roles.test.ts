import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}

describe('roles', () => {
  it('signature skills get +rank/2; others do not', () => {
    const s = createInitialState('r', 1)
    const hg = dispatch(s, { type: 'check', skill: 'Handgun', difficulty: 'difficult' }, content).events[0]!
    const pe = dispatch(s, { type: 'check', skill: 'Persuasion', difficulty: 'difficult' }, content).events[0]!
    expect(hg).toMatchObject({ bonus: 2, bonusFrom: 'Solo rank 4' })
    expect(pe).toMatchObject({ type: 'CheckRolled' })
    expect((pe as { bonus?: number }).bonus).toBeUndefined()
  })

  it('switching role changes the perks: fixer discount, tech repairs, exec stipend', () => {
    let { state } = run(createInitialState('r', 1), { type: 'role.set', roleId: 'fixer', rank: 5 })
    ;({ state } = run(state, { type: 'item.buy', itemId: 'med-kit', qty: 1 }))
    expect(state.pc.eddies).toBe(500 - 80) // 20% off
    const exec = run(createInitialState('r', 1), { type: 'role.set', roleId: 'exec', rank: 4 }).state
    exec.date = '2045-01-30'
    const r = run(exec, { type: 'rest', days: 3 })
    expect(r.events.some(e => e.type === 'MoneyChanged' && /expense account/.test(e.reason) && e.amount === 600)).toBe(true)
  })
})

describe('luck', () => {
  it('prepared luck is added to the next roll only, and spent from the pool', () => {
    let { state } = run(createInitialState('r', 1), { type: 'luck.prepare', points: 3 })
    const r = dispatch(state, { type: 'check', skill: 'Persuasion', difficulty: 'difficult' }, content)
    const c = r.events.find(e => e.type === 'CheckRolled')!
    expect(c).toMatchObject({ luck: 3 })
    expect(r.state.pc).toMatchObject({ luck: 2, luckPrepared: 0 })
    ;({ state } = run(r.state, { type: 'luck.refill' }))
    expect(state.pc.luck).toBe(5)
  })
})

describe('improvement points', () => {
  it('resolving threads awards IP; main-plot stages too', () => {
    const { state, events } = run(createInitialState('r', 1), { type: 'thread.add', title: 'Find the courier' }, { type: 'thread.update', id: 't1', status: 'resolved', progressDelta: 0 })
    expect(events.some(e => e.type === 'IpAwarded' && e.amount === 10)).toBe(true)
    expect(state.pc.ip).toBe(10)
  })

  it('skills cost new level × 10, rank new rank × 25; refuses without IP', () => {
    let { state } = run(createInitialState('r', 1), { type: 'ip.award', amount: 200, reason: 'test' })
    ;({ state } = run(state, { type: 'skill.improve', skill: 'Stealth' }))
    expect(state.pc.skills.find(k => k.name === 'Stealth')!.level).toBe(5)
    expect(state.pc.ip).toBe(150)
    ;({ state } = run(state, { type: 'skill.improve', skill: 'Pick Lock' })) // new skill from 0 → 1
    expect(state.pc.skills.find(k => k.name === 'Pick Lock')).toMatchObject({ level: 1, stat: 'TECH' })
    ;({ state } = run(state, { type: 'role.improve' }))
    expect(state.pc).toMatchObject({ roleRank: 5, ip: 150 - 10 - 125 })
    expect(() => dispatch(state, { type: 'role.improve' }, content)).toThrow(ActionError)
  })
})
