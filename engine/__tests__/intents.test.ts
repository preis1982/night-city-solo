import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { inventoryIntents } from '../intents'
import { createInitialState } from '../state'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
const s = () => {
  const st = createInitialState('i', 1)
  st.pc.inventory!.push({ id: 'i9', itemId: 'stim', name: 'Combat Stim', kind: 'consumable', qty: 2, equipped: false })
  return st
}
const intents = (t: string, st = s()) => inventoryIntents(t, st, content)

describe('inventory intents', () => {
  it('buying: item + quantity from plain words', () => {
    expect(intents('I buy two combat stims from the vending wall.')).toEqual([{ type: 'item.buy', itemId: 'stim', qty: 2 }])
    expect(intents('I purchase a med kit')).toEqual([{ type: 'item.buy', itemId: 'med-kit', qty: 1 }])
    expect(intents('I buy 3 boxes of pistol ammo')).toEqual([{ type: 'item.buy', itemId: 'ammo-pistol', qty: 3 }])
    expect(intents('I buy a lockpick set')).toEqual([{ type: 'item.buy', itemId: 'lockpick-set', qty: 1 }])
  })

  it('using: matches what is in the bag', () => {
    expect(intents('I crack open my med kit and patch up the cut on my side.')).toEqual([{ type: 'item.use', invId: 'start-medkit' }])
    expect(intents('I pop a stim')).toEqual([{ type: 'item.use', invId: 'i9' }])
  })

  it('stays out of the way when nothing matches or it is ambiguous', () => {
    expect(intents('I ask Vex about the job')).toEqual([])
    expect(intents('I buy a drink at the bar')).toEqual([]) // not in the catalog: the GM handles it
    expect(intents('I use my wits')).toEqual([])
    expect(intents('I buy a kit')).toEqual([]) // med kit? disguise kit? ambiguous
  })

  it('no shopping mid-fight', () => {
    const st = s(); st.combat = { round: 1, order: [], turn: 0, log: [] }
    expect(intents('I buy a med kit', st)).toEqual([])
    expect(intents('I pop a stim', st)).toEqual([{ type: 'item.use', invId: 'i9' }])
  })
})

import { stealthIntents } from '../intents'
describe('tactical stealth intents', () => {
  const sneaking = () => {
    const st = s()
    st.scene = { no: 1, title: 'x', intent: '', openedAtTurn: 0, map: { w: 10, h: 8, features: [], tiles: Array(8).fill('.'.repeat(10)), tokens: { pc: { x: 2, y: 2 }, g1: { x: 3, y: 2 }, g2: { x: 8, y: 6 } } } }
    st.npcs.push({ id: 'g1', name: 'Guard A', notes: [], status: 'active' }, { id: 'g2', name: 'Guard B', notes: [], status: 'active' })
    st.stealth = { objective: 'x', security: 'standard', stages: [{ title: 'a', description: '' }, { title: 'b', description: '' }], guards: 2, cameras: true, guardTemplate: 'corp-security', stage: 0, alert: 0, camerasDown: false, status: 'active', guardIds: ['g1', 'g2'], attempts: 0, tactical: true }
    return st
  }
  it('maps plain verbs to one clear action', () => {
    expect(stealthIntents('I wait in the shadows for the guard to turn around.', sneaking())).toEqual([{ type: 'stealth.wait' }])
    expect(stealthIntents('I throw an empty can down the corridor', sneaking())).toEqual([{ type: 'stealth.distract' }])
    expect(stealthIntents('I creep closer, keeping low', sneaking())).toEqual([{ type: 'stealth.advance' }])
  })
  it('takedowns only target an adjacent guard; kill words make it lethal', () => {
    expect(stealthIntents('I choke him out', sneaking())).toEqual([{ type: 'stealth.takedown', target: 'g1', lethal: false }])
    expect(stealthIntents('I knife the guard', sneaking())).toEqual([])
    expect(stealthIntents('I grab the guard and slit his throat', sneaking())).toEqual([{ type: 'stealth.takedown', target: 'g1', lethal: true }])
    const far = sneaking(); far.scene!.map!.tokens.g1 = { x: 7, y: 7 }
    expect(stealthIntents('I choke him out', far)).toEqual([])
  })
  it('does nothing outside tactical stealth', () => {
    expect(stealthIntents('I wait', s())).toEqual([])
  })
})

import { workIntent } from '../intents'
describe('work intent', () => {
  it('asking for work opens the gig board', () => {
    const s = createInitialState('w', 1)
    expect(workIntent('I check in with my fixer to see if there is any work going.', s)).toEqual([{ type: 'gig.board' }])
    expect(workIntent('I shoot the guard', s)).toEqual([])
  })
})

import { pathIntent } from '../intents'
describe('path intent', () => {
  it('matches what the player wrote to a listed way', () => {
    const s = createInitialState('p', 1)
    s.threads.push({ id: 't1', title: 'Deep Dive', status: 'open', progress: 0, notes: [], known: true, steps: [{ id: 's1', title: 'Infiltrate', critical: true, status: 'open', paths: [
      { id: 'p1', text: 'Hack the outer perimeter firewall to bypass biometric scanners.', kind: 'check', skill: 'Electronics/Security Tech', difficulty: 'professional', status: 'open' },
      { id: 'p2', text: 'Sneak through maintenance tunnels and disable motion sensors.', kind: 'check', skill: 'Stealth', difficulty: 'difficult', status: 'open' },
    ] }] })
    expect(pathIntent('I sneak through the maintenance tunnels into the Net Cave, avoiding the motion sensors.', s)).toEqual({ type: 'thread.attempt', id: 't1', stepId: 's1', pathId: 'p2' })
    expect(pathIntent('I order a drink', s)).toBeNull()
  })
})

import { situationTables, tableIntents } from '../intents'
describe('table cues', () => {
  const s = createInitialState('t', 1)
  it('the player\'s words roll the matching table', () => {
    expect(tableIntents('I go through his pockets for anything useful', s, content)[0]).toMatchObject({ tableId: 'street.pockets', by: 'cue' })
    expect(tableIntents('I look around the bar', s, content)[0]).toMatchObject({ tableId: 'street.scene-detail' })
    expect(tableIntents('How much is the bounty worth?', s, content)[0]).toMatchObject({ tableId: 'opse.how' })
    expect(tableIntents('I order a drink', s, content)).toEqual([])
  })
  it('a first visit rolls the arrival table', () => {
    expect(situationTables(content, 'arrive', 'first time here')[0]).toMatchObject({ tableId: 'street.scene-detail' })
  })
})
