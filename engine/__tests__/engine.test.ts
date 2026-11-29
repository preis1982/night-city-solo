import { describe, expect, it } from 'vitest'
import { roll, rollD10Exploding } from '../dice'
import { ActionError, alteredThreshold, dispatch, type Action } from '../dispatch'
import { createRng } from '../rng'
import { newShuffledDeck } from '../solo/deck'
import { createInitialState } from '../state'
import { loadContent } from '../content/load-node'
import { fileURLToPath } from 'node:url'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
import type { GameState } from '../types'

const run = (s: GameState, ...actions: Action[]) => {
  const events = []
  for (const a of actions) {
    const r = dispatch(s, a, content)
    s = r.state
    events.push(...r.events)
  }
  return { state: s, events }
}

describe('rng + dice', () => {
  it('is deterministic for a seed', () => {
    const a = createRng(42), b = createRng(42)
    expect(Array.from({ length: 20 }, () => a.die(10))).toEqual(Array.from({ length: 20 }, () => b.die(10)))
  })

  it('stays within bounds', () => {
    const r = createRng(1)
    for (let i = 0; i < 5000; i++) {
      const v = r.die(6)
      expect(v).toBeGreaterThanOrEqual(1)
      expect(v).toBeLessThanOrEqual(6)
    }
  })

  it('parses expressions', () => {
    const r = roll(createRng(7), '3d6+2')
    expect(r.rolls).toHaveLength(3)
    expect(r.total).toBe(r.rolls.reduce((a, b) => a + b, 0) + 2)
    expect(() => roll(createRng(1), 'banana')).toThrow()
  })

  it('d10 explodes on 10 and implodes on 1', () => {
    const r = createRng(123)
    let sawCrit = false, sawFumble = false
    for (let i = 0; i < 2000; i++) {
      const x = rollD10Exploding(r)
      if (x.rolls[0] === 10) { sawCrit = true; expect(x.total).toBe(10 + x.rolls[1]!); expect(x.crit).toBe('success') }
      else if (x.rolls[0] === 1) { sawFumble = true; expect(x.total).toBe(1 - x.rolls[1]!); expect(x.crit).toBe('failure') }
      else expect(x.rolls).toHaveLength(1)
    }
    expect(sawCrit && sawFumble).toBe(true)
  })
})

describe('deck', () => {
  it('has 54 unique cards', () => {
    const d = newShuffledDeck(createRng(9))
    expect(d).toHaveLength(54)
    expect(d.filter(c => c.joker)).toHaveLength(2)
    expect(new Set(d.map(c => JSON.stringify(c))).size).toBe(53) // 2 identical jokers
  })
})

describe('dispatch', () => {
  const fresh = () => createInitialState('test', 1234)

  it('is pure and replayable', () => {
    const s0 = fresh()
    const actions: Action[] = [
      { type: 'scene.open', title: 'Meet the fixer', intent: 'get the gig' },
      { type: 'oracle.ask', question: 'Is she alone?', likelihood: 'likely' },
      { type: 'oracle.focus', table: 'topic' },
      { type: 'gm.move', kind: 'pacing' },
    ]
    const a = run(s0, ...actions)
    const b = run(s0, ...actions)
    expect(a).toEqual(b)
    expect(s0.turn).toBe(0) // input untouched
    expect(a.state.turn).toBe(4)
  })

  it('yes/no respects likelihood threshold', () => {
    let s = fresh()
    for (let i = 0; i < 200; i++) {
      const r = dispatch(s, { type: 'oracle.ask', question: '', likelihood: 'unlikely', oracleId: 'opse.yesno' }, content)
      s = r.state
      const e = r.events[0]!
      if (e.type !== 'OracleAsked') throw new Error('wrong event')
      expect(e.answer).toBe(e.roll >= 5 ? 'yes' : 'no')
      expect(e.modifier).toBe(e.modifierRoll === 1 ? 'but…' : e.modifierRoll === 6 ? 'and…' : null)
    }
  })

  it('draws through the deck and reshuffles on jokers', () => {
    let s = fresh()
    let jokers = 0
    for (let i = 0; i < 300; i++) {
      const r = dispatch(s, { type: 'oracle.focus', table: 'action' }, content)
      s = r.state
      jokers += r.events.filter(e => e.type === 'JokerDrawn').length
      expect(r.events.some(e => e.type === 'TableRolled' && e.tableId === 'opse.action-focus')).toBe(true)
    }
    expect(jokers).toBeGreaterThan(0)
  })

  it('scene lifecycle adjusts chaos and clamps', () => {
    let { state } = run(fresh(), { type: 'scene.open', title: 'A', intent: '' })
    expect(state.scene?.no).toBe(1)
    expect(() => dispatch(state, { type: 'scene.open', title: 'B', intent: '' }, content)).toThrow(ActionError)
    ;({ state } = run(state, { type: 'scene.close', summary: 'went bad', chaosDelta: 1 }))
    expect(state.chaos).toBe(6)
    expect(state.scenes).toHaveLength(1)
    ;({ state } = run(state, { type: 'chaos.set', value: 9 }, { type: 'scene.open', title: 'C', intent: '' }, { type: 'scene.close', summary: '', chaosDelta: 1 }))
    expect(state.chaos).toBe(9)
  })

  it('threads and npcs get stable ids', () => {
    const { state } = run(fresh(),
      { type: 'thread.add', title: 'Find the stolen chip' },
      { type: 'npc.add', name: 'Rogue', role: 'Fixer' },
      { type: 'thread.update', id: 't1', progressDelta: 2, note: 'chip went to the Tyger Claws' },
      { type: 'npc.note', id: 'n2', note: 'owes V a favour' },
    )
    expect(state.threads[0]).toMatchObject({ id: 't1', progress: 2 })
    expect(state.npcs[0]).toMatchObject({ id: 'n2', name: 'Rogue', notes: ['owes V a favour'] })
  })

  it('altered-scene threshold follows chaos', () => {
    expect([1, 3, 4, 6, 7, 9].map(alteredThreshold)).toEqual([6, 6, 5, 5, 4, 4])
  })
})

describe('checks', () => {
  it('adds STAT + skill + exploding d10 and must beat the DV', () => {
    let s = createInitialState('c', 77)
    for (let i = 0; i < 300; i++) {
      const r = dispatch(s, { type: 'check', skill: 'handgun', difficulty: 'professional', reason: 'test' }, content)
      s = r.state
      const e = r.events[0]!
      if (e.type !== 'CheckRolled') throw new Error('wrong event')
      expect(e.skill).toBe('Handgun')
      expect(e.statValue + e.skillLevel).toBe(7 + 6)
      expect(e.bonus).toBe(2) // Solo rank 4: Handgun is a signature skill
      expect(e.total).toBe(13 + 2 + e.d10)
      expect(e.dv).toBe(17)
      expect(e.success).toBe(e.total > 17)
    }
  })
  it('unskilled checks need a stat and use level 0', () => {
    const s = createInitialState('c', 1)
    expect(() => dispatch(s, { type: 'check', skill: 'Basket Weaving', difficulty: 'difficult' }, content)).toThrow(ActionError)
    const e = dispatch(s, { type: 'check', skill: 'Pilot Air Vehicle', stat: 'REF', difficulty: 'difficult' }, content).events[0]!
    expect(e).toMatchObject({ type: 'CheckRolled', skillLevel: 0, stat: 'REF', statValue: 7, dv: 15 })
  })
})

describe('untrained common skills', () => {
  it('uses the linked stat at level 0', () => {
    const e = dispatch(createInitialState('c', 3), { type: 'check', skill: 'Pick Lock', difficulty: 'difficult' }, content).events[0]!
    expect(e).toMatchObject({ type: 'CheckRolled', skill: 'Pick Lock', stat: 'TECH', statValue: 5, skillLevel: 0, dv: 15 })
  })
})

describe('scene summaries', () => {
  it('can be set on open or closed scenes', () => {
    let { state } = run(createInitialState('s', 1), { type: 'scene.open', title: 'A', intent: '' }, { type: 'scene.summarize', no: 1, summary: 'draft' })
    expect(state.scene?.summary).toBe('draft')
    ;({ state } = run(state, { type: 'scene.close', summary: 'final', chaosDelta: 0 }, { type: 'scene.summarize', no: 1, summary: 'edited' }))
    expect(state.scenes[0]!.summary).toBe('edited')
    expect(() => dispatch(state, { type: 'scene.summarize', no: 9, summary: 'x' }, content)).toThrow(ActionError)
  })
})
