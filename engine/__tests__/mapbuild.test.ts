import { describe, expect, it } from 'vitest'
import { tileAt } from '../grid'
import { ARCHETYPES, buildLayout, PROPS_MAX, layoutStats, LayoutSpecSchema, mapFromLayout, PERSON_SPOTS, PLACEMENTS, SIDES, type LayoutSpec } from '../mapbuild'
import { createRng } from '../rng'

/** Random but valid descriptions, the kind of thing the GM might send. */
function randomSpec(r: ReturnType<typeof createRng>): LayoutSpec {
  const pick = <T>(a: readonly T[]) => a[Math.floor(r.next() * a.length)]!
  const exits = Array.from({ length: 1 + Math.floor(r.next() * 3) }, () => ({ side: pick(SIDES), kind: pick(['door', 'gap', 'stairs', 'loading'] as const), label: 'way out' }))
  return LayoutSpecSchema.parse({
    archetype: pick(ARCHETYPES), size: pick(['small', 'medium', 'large'] as const), enclosure: pick(['indoors', 'partly', 'open'] as const),
    exits, entry: Math.floor(r.next() * exits.length),
    props: Array.from({ length: 3 + Math.floor(r.next() * 10) }, (_, i) => ({ kind: pick(['cover', 'obstacle', 'hazard'] as const), size: pick(['small', 'long', 'big'] as const), place: pick(PLACEMENTS), label: `prop ${i}` })),
    people: Array.from({ length: Math.floor(r.next() * 5) }, (_, i) => ({ id: `n${i}`, spot: pick(PERSON_SPOTS) })),
  })
}

describe('layered map builder', () => {
  it('300 random places × 3 seeds: connected, not cramped, doors clear, people on floor', () => {
    const meta = createRng(42)
    let removedTotal = 0
    for (let i = 0; i < 300; i++) {
      const spec = randomSpec(meta)
      for (let seed = 1; seed <= 3; seed++) {
        const { map, notes } = buildLayout(spec, createRng(i * 10 + seed))
        removedTotal += notes.length
        const st = layoutStats(map)
        const where = `${spec.archetype}/${spec.size}/${spec.enclosure} seed ${seed}`
        expect(st.reachable, `unreachable floor in ${where}`).toBe(st.open)
        expect(st.propRatio, `too cluttered: ${where}`).toBeLessThanOrEqual(PROPS_MAX)
        for (const [id, p] of Object.entries(map.tokens)) expect(['#', 'c', 'o'].includes(map.tiles[p.y]![p.x]!), `${id} inside a wall in ${where}`).toBe(false)
        const cells = Object.values(map.tokens).map(p => `${p.x},${p.y}`)
        expect(new Set(cells).size, `two people on one cell in ${where}`).toBe(cells.length)
        for (const f of map.features.filter(f => f.kind === 'door')) {
          // no prop may sit on a doorway cell
          for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) expect(tileAt(map, { x, y })).toBe('door')
        }
      }
    }
    expect(removedTotal).toBeGreaterThan(0) // the repair step actually does something
  })

  it('walls are one cell thick and only where the place is enclosed', () => {
    const base = { exits: [{ side: 'south', kind: 'door', label: 'door' }], props: [], people: [] }
    const indoor = buildLayout(LayoutSpecSchema.parse({ ...base, archetype: 'bar', size: 'medium', enclosure: 'indoors' }), createRng(1)).map
    expect(indoor.tiles[0]).toMatch(/^#+$/)
    expect(indoor.tiles[1]![1]).not.toBe('#') // second ring is open: walls are 1 thick
    const open = buildLayout(LayoutSpecSchema.parse({ ...base, archetype: 'plaza', size: 'medium', enclosure: 'open' }), createRng(1)).map
    expect(open.tiles.join('')).not.toContain('#')
  })

  it('archetypes bring their own structure', () => {
    const spec = (archetype: string) => LayoutSpecSchema.parse({ archetype, size: 'medium', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'x' }], props: [], people: [] })
    expect(buildLayout(spec('bar'), createRng(2)).map.features.some(f => f.label === 'bar counter')).toBe(true)
    expect(buildLayout(spec('warehouse'), createRng(2)).map.features.some(f => f.label === 'shelving')).toBe(true)
    expect(buildLayout(spec('dock'), createRng(2)).map.features.some(f => f.label === 'water edge' && f.kind === 'hazard')).toBe(true)
  })

  it('placement hints are respected', () => {
    const s = LayoutSpecSchema.parse({ archetype: 'garage', size: 'large', enclosure: 'indoors', exits: [{ side: 'south', kind: 'loading', label: 'shutter' }], props: [{ kind: 'cover', size: 'long', place: 'back-wall', label: 'workbench' }], people: [] })
    for (let seed = 1; seed < 20; seed++) {
      const bench = buildLayout(s, createRng(seed)).map.features.find(f => f.label === 'workbench')!
      expect(bench.y).toBeLessThanOrEqual(2) // against the back (north) wall
    }
  })

  it('same seed → same layout; saved layouts reproduce exactly', () => {
    const s = randomSpec(createRng(5))
    const a = buildLayout(s, createRng(77)), b = buildLayout(s, createRng(77))
    expect(a.map).toEqual(b.map)
    const again = mapFromLayout(a.layout)
    expect(again.tiles).toEqual(a.map.tiles)
    expect(again.tokens.pc).toEqual(a.layout.entry)
  })

  it('bad GM output is coerced, not rejected', () => {
    const s = LayoutSpecSchema.parse({ archetype: 'spaceship', size: 'huge', enclosure: '?', exits: [], props: [{ kind: 'laser', size: 'x', place: 'ceiling', label: 'a very long label that goes on and on and on forever' }] })
    expect(s.archetype).toBe('street')
    expect(s.exits).toHaveLength(1)
    expect(s.props[0]).toMatchObject({ kind: 'cover', size: 'small', place: 'scattered' })
    expect(() => buildLayout(s, createRng(1))).not.toThrow()
  })
})

import { fileURLToPath } from 'node:url'
import { loadContent } from '../content/load-node'
import { dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
const run = (s: GameState, ...as: Action[]) => as.reduce((st, a) => dispatch(st, a, content).state, s)
const SPEC = { archetype: 'bar', size: 'medium', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'front door' }], props: [{ kind: 'cover', size: 'small', place: 'corner', label: 'booth' }], people: [] }

describe('maps are saved per place', () => {
  it('build saves on the place; leaving clears; coming back restores the same layout', () => {
    let s = run(createInitialState('m', 1),
      { type: 'location.add', name: 'The Rusty Socket', enter: true },
      { type: 'location.add', name: 'Back alley', enter: false })
    const bar = s.locations[0]!.id, alley = s.locations[1]!.id
    s = run(s, { type: 'scene.open', title: 'Drinks', intent: '', locationId: bar }, { type: 'map.build', spec: LayoutSpecSchema.parse(SPEC) })
    const tiles = s.scene!.map!.tiles
    expect(s.locations[0]!.mapLayout!.tiles).toEqual(tiles)
    s = run(s, { type: 'location.enter', id: alley })
    expect(s.scene!.map).toBeUndefined() // no saved map for the alley: no wrong map
    s = run(s, { type: 'location.enter', id: bar })
    expect(s.scene!.map!.tiles).toEqual(tiles) // same bar as before
    s = run(s, { type: 'scene.close', summary: '', chaosDelta: 0 }, { type: 'scene.open', title: 'Next night', intent: '', locationId: bar })
    expect(s.scene!.map!.tiles).toEqual(tiles) // new scene at the same place reuses it
  })

  it('people in the scene are put on a reused map', () => {
    let s = run(createInitialState('m', 2), { type: 'location.add', name: 'Bar', enter: true })
    s = run(s, { type: 'scene.open', title: 'x', intent: '', locationId: s.locations[0]!.id }, { type: 'map.build', spec: LayoutSpecSchema.parse(SPEC) })
    s = run(s, { type: 'npc.spawn', template: 'street-punk', count: 2 }, { type: 'map.reuse' })
    for (const n of s.npcs) expect(s.scene!.map!.tokens[n.id]).toBeDefined()
  })
})

describe('small rooms keep their furniture', () => {
  it('a small indoor bar keeps its counter and some props', () => {
    const spec = LayoutSpecSchema.parse({
      archetype: 'bar', size: 'small', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'front door' }],
      props: [
        { kind: 'cover', size: 'long', place: 'left-wall', label: 'booth seats' },
        { kind: 'obstacle', size: 'small', place: 'back-wall', label: 'kitchen pass' },
        { kind: 'cover', size: 'small', place: 'corner', label: 'stools' },
      ], people: [],
    })
    for (let seed = 1; seed <= 20; seed++) {
      const { map } = buildLayout(spec, createRng(seed))
      const labels = map.features.map(f => f.label)
      expect(labels).toContain('bar counter')
      expect(map.features.filter(f => f.kind === 'cover' || f.kind === 'obstacle').length).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('hazards are seasoning', () => {
  it('at most two hazards are placed, and a map without any is fine', () => {
    const spec = LayoutSpecSchema.parse({
      archetype: 'garage', size: 'large', enclosure: 'indoors', exits: [{ side: 'south', kind: 'loading', label: 'shutter' }],
      props: Array.from({ length: 6 }, (_, i) => ({ kind: 'hazard', size: 'small', place: 'scattered', label: `spill ${i}` })),
    })
    for (let seed = 1; seed <= 10; seed++) {
      const { map } = buildLayout(spec, createRng(seed))
      expect(map.features.filter(f => f.kind === 'hazard').length).toBeLessThanOrEqual(2)
    }
    const none = buildLayout(LayoutSpecSchema.parse({ archetype: 'office', size: 'medium', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'door' }], props: [{ kind: 'cover', size: 'long', place: 'center', label: 'desks' }] }), createRng(1))
    expect(none.map.features.some(f => f.kind === 'hazard')).toBe(false)
  })
})
