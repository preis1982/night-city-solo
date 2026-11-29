import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ContentRegistry } from '../content/registry'
import { askOracle, coverageErrors, rollTable } from '../content/roller'
import { dispatch } from '../dispatch'
import { createRng } from '../rng'
import { newShuffledDeck, SUIT_DOMAIN } from '../solo/deck'
import { createInitialState } from '../state'

const root = fileURLToPath(new URL('../../content', import.meta.url))
const content = loadContent(root)

function deps(seed = 1) {
  const rng = createRng(seed)
  let deck = newShuffledDeck(rng)
  return {
    rng, content, suitDomain: (c: any) => SUIT_DOMAIN[c.suit as keyof typeof SUIT_DOMAIN],
    drawCard: () => {
      for (;;) {
        if (!deck.length) deck = newShuffledDeck(rng)
        const c = deck.pop()!
        if (!c.joker) return c
      }
    },
  }
}

describe('content packs', () => {
  it('core pack loads with no errors (schema, refs, dice coverage)', () => {
    expect(content.errors).toEqual([])
    expect(content.packs.has('core')).toBe(true)
    expect(content.table('opse.action-focus')).toBeDefined()
    expect(content.oracle('street.oracle')).toBeDefined()
    expect(content.npc('cyberpsycho')?.tier).toBe('boss')
  })

  it('every table rolls cleanly many times', () => {
    const d = deps(7)
    for (const id of content.tables.keys()) {
      for (let i = 0; i < 50; i++) {
        const r = rollTable(d, id)
        expect(r.text).not.toMatch(/\{\{/)
      }
    }
  })

  it('every oracle likelihood answers', () => {
    const rng = createRng(3)
    for (const { item: o } of content.oracles.values()) {
      for (const l of o.likelihoods) {
        for (let i = 0; i < 100; i++) expect(['yes', 'no']).toContain(askOracle(rng, o, l.id).answer)
      }
    }
  })

  it('likelihood actually shifts the odds', () => {
    const rng = createRng(11)
    const o = content.oracle('street.oracle')!
    const yes = (l: string) => Array.from({ length: 4000 }, () => askOracle(rng, o, l).answer === 'yes').filter(Boolean).length
    expect(yes('certain')).toBeGreaterThan(yes('likely'))
    expect(yes('likely')).toBeGreaterThan(yes('even'))
    expect(yes('even')).toBeGreaterThan(yes('unlikely'))
    expect(yes('unlikely')).toBeGreaterThan(yes('longshot'))
  })

  it('nested refs and spawn suggestions resolve', () => {
    const d = deps(99)
    let sawSpawn = false
    for (let i = 0; i < 300; i++) {
      const r = rollTable(d, 'street.encounter')
      for (const s of r.spawns) {
        sawSpawn = true
        expect(content.npc(s.template)).toBeDefined()
        expect(s.count).toBeGreaterThanOrEqual(1)
      }
    }
    expect(sawSpawn).toBe(true)
  })

  it('reports bad content instead of crashing', () => {
    const reg = new ContentRegistry()
    const pack = reg.addPack({ id: 'bad', name: 'Bad' }, 'pack.yaml')!
    reg.addFile(pack, { tables: [
      { id: 'gap', name: 'Gap', roll: 'd6', entries: [{ range: [1, 3], text: 'a' }, { range: [5, 6], text: 'b' }] },
      { id: 'dangling', name: 'Dangling', roll: 'd6', entries: [{ range: [1, 6], text: '{{table:nope}}' }] },
      { id: 'BAD ID', name: 'x', roll: 'd6', entries: [] },
    ] }, 'bad.yaml')
    reg.checkRefs()
    const errs = [...reg.errors, ...coverageErrors(reg)].join('\n')
    expect(errs).toMatch(/BAD ID|ids are lowercase/)
    expect(errs).toMatch(/unknown table "nope"/)
    expect(errs).toMatch(/table gap: value 4 matched 0/)
  })

  it('higher-priority packs override ids', () => {
    const reg = new ContentRegistry()
    const lo = reg.addPack({ id: 'lo', name: 'lo', priority: 0 }, 'a')!
    const hi = reg.addPack({ id: 'hi', name: 'hi', priority: 10 }, 'b')!
    const t = (text: string) => ({ tables: [{ id: 'x', name: 'x', roll: 'd6', entries: [{ range: [1, 6], text }] }] })
    reg.addFile(hi, t('high'), 'b')
    reg.addFile(lo, t('low'), 'a')
    expect(reg.tables.get('x')?.pack).toBe('hi')
  })

  it('npc.spawn copies template HP and numbers duplicates', () => {
    let s = createInitialState('t', 5)
    s = dispatch(s, { type: 'npc.spawn', template: 'gang-enforcer', count: 3 }, content).state
    expect(s.npcs.map(n => n.name)).toEqual(['Gang Enforcer #1', 'Gang Enforcer #2', 'Gang Enforcer #3'])
    expect(s.npcs.every(n => n.hp === 30 && n.maxHp === 30 && n.status === 'active')).toBe(true)
  })
})

import { parsePastedTable } from '../content/import'

describe('paste importer', () => {
  it('parses ranges, singles, wrapped lines and 00', () => {
    const r = parsePastedTable({ id: 'my.t', name: 'T', roll: 'd100', text: '01-50 Calm night\n51–99: Trouble\n  brewing downtown\n00 Disaster' })
    expect(r.errors).toEqual([])
    expect(r.table!.entries.map((e: any) => [e.range, e.text])).toEqual([[[1, 50], 'Calm night'], [[51, 99], 'Trouble brewing downtown'], [[100, 100], 'Disaster']])
  })
  it('reports gaps', () => {
    const r = parsePastedTable({ id: 'my.t', name: 'T', roll: 'd6', text: '1-2 a\n4-6 b' })
    expect(r.errors.join()).toMatch(/value 3 matched 0/)
  })
})

import { parseSkillList } from '../content/import'
describe('skill list paste', () => {
  it('reads headings, stats and cost multipliers', () => {
    const r = parseSkillList('FIGHTING SKILLS\nBrawling (DEX)\nEvasion DEX\nNET\nInterface INT x2\nBasic Tech - TECH\nnonsense line that is far too long to be a category heading here\n')
    expect(r.skills).toEqual([
      { name: 'Brawling', stat: 'DEX', category: 'Fighting', cost: 1 },
      { name: 'Evasion', stat: 'DEX', category: 'Fighting', cost: 1 },
      { name: 'Interface', stat: 'INT', category: 'Net', cost: 2 },
      { name: 'Basic Tech', stat: 'TECH', category: 'Net', cost: 1 },
    ])
    expect(r.errors).toHaveLength(1)
  })
})

import { guessTier, parseStatBlock } from '../content/import'
import { COMMON_SKILLS } from '../skills'
describe('enemy stat block paste', () => {
  const names = Object.keys(COMMON_SKILLS)
  it('reads an inline block', () => {
    const r = parseStatBlock(`Dock Boss
INT 6 REF 7 DEX 6 TECH 4 COOL 8 WILL 7 LUCK 5 MOVE 6 BODY 8 EMP 3
HP 50  SP 11/13
Skills: Handgun 14, Evasion 12, Intimidation 15, Brawling 13
Weapons: Very Heavy Pistol 4d6 ROF 1, Combat Knife 1d6 ROF 2
Cyberware: Subdermal plating, Targeting optics`, names)
    expect(r.name).toBe('Dock Boss')
    expect(r.stats.REF).toBe(7)
    expect(r.stats.EMP).toBe(3)
    expect(r.hp).toBe(50)
    expect(r.armor).toEqual({ head: 11, body: 13 })
    expect(r.skills).toMatchObject({ Handgun: 14, Evasion: 12, Intimidation: 15, Brawling: 13 })
    expect(r.weapons.map(w => [w.name, w.damage, w.rof, w.skill])).toEqual([['Very Heavy Pistol', '4d6', 1, 'Handgun'], ['Combat Knife', '1d6', 2, 'Melee Weapon']])
    expect(r.cyberware).toEqual(['Subdermal plating', 'Targeting optics'])
    expect(r.missing).toEqual([])
    expect(guessTier(r.hp!, 15)).toBe('boss')
  })
  it('reads a header row of stats with a value row underneath, and reports what is missing', () => {
    const r = parseStatBlock(`Street Ganger\nINT REF DEX TECH COOL WILL LUCK MOVE BODY EMP\n3 6 6 3 4 4 3 5 5 3\nShotgun 5d6`, names)
    expect(r.stats).toMatchObject({ INT: 3, REF: 6, BODY: 5, EMP: 3 })
    expect(r.weapons[0]).toMatchObject({ name: 'Shotgun', skill: 'Shoulder Arms' })
    expect(r.missing).toEqual(['HP', 'armor', 'skills'])
  })
})
