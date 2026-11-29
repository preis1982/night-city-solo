import { describe, expect, it } from 'vitest'
import { bandForDistance, buildMap, distance, freeCellAtBand, hasLineOfSight, inCover, MapInputSchema, nearestFree, stepAway, stepTo, stepToCover, stepToward, tileAt } from '../grid'
import { createRng } from '../rng'

// 12×8 room:   wall column at x=6 (rows 0-4), crates at (9,3) , door gap below the wall
const room = () => buildMap(MapInputSchema.parse({
  width: 12, height: 8,
  features: [
    { kind: 'wall', x: 6, y: 0, w: 1, h: 5, label: 'partition' },
    { kind: 'cover', x: 9, y: 3, w: 1, h: 1, label: 'crates' },
    { kind: 'hazard', x: 0, y: 7, w: 3, h: 1 },
  ],
  pc: { x: 1, y: 2 },
  npcs: [{ id: 'n1', x: 10, y: 3 }, { id: 'n2', x: 6, y: 2 }],
}))

describe('grid', () => {
  it('rasterizes features and clamps bad numbers instead of failing', () => {
    const m = room()
    expect(tileAt(m, { x: 6, y: 0 })).toBe('wall')
    expect(tileAt(m, { x: 9, y: 3 })).toBe('cover')
    expect(tileAt(m, { x: 50, y: 0 })).toBe('wall') // outside = wall
    const weird = MapInputSchema.parse({ width: 99, height: 1, features: [{ kind: 'wall', x: -3, y: 2, w: 500, h: 1 }], pc: { x: 0, y: 0 } })
    expect(weird.width).toBe(20)
    expect(weird.height).toBe(6)
    expect(buildMap(weird).tiles[2]).toBe('#'.repeat(20))
  })

  it('never places tokens inside walls or on top of each other', () => {
    const m = room()
    expect(m.tokens.n2).not.toEqual({ x: 6, y: 2 }) // requested a wall cell
    expect(tileAt(m, m.tokens.n2!)).not.toBe('wall')
    const cells = Object.values(m.tokens).map(p => `${p.x},${p.y}`)
    expect(new Set(cells).size).toBe(cells.length)
  })

  it('distance → range bands (2 m cells)', () => {
    expect([0, 1, 2, 6, 7, 12, 13].map(bandForDistance)).toEqual(['melee', 'melee', 'close', 'close', 'medium', 'medium', 'far'])
  })

  it('walls block sight; crates give cover but not concealment', () => {
    const m = room()
    expect(hasLineOfSight(m, { x: 1, y: 2 }, { x: 10, y: 2 })).toBe(false) // through the partition
    expect(hasLineOfSight(m, { x: 1, y: 6 }, { x: 10, y: 6 })).toBe(true) // below it
    expect(hasLineOfSight(m, { x: 7, y: 3 }, { x: 10, y: 3 })).toBe(true) // crates don't block sight
    expect(inCover(m, { x: 7, y: 3 }, { x: 10, y: 3 })).toBe(true) // …but give cover
    expect(inCover(m, { x: 10, y: 1 }, { x: 10, y: 3 })).toBe(false)
  })

  it('pathing goes around the wall and stops adjacent to the target', () => {
    const m = room()
    m.tokens = { pc: { x: 1, y: 2 }, n1: { x: 10, y: 2 } }
    let moves = 0
    while (distance(m.tokens.pc!, m.tokens.n1!) > 1 && moves < 10) { stepToward(m, 'pc', m.tokens.n1!, 3); moves++ }
    expect(distance(m.tokens.pc!, m.tokens.n1!)).toBe(1)
    expect(moves).toBeGreaterThan(2) // had to detour through the gap
  })

  it('retreat increases distance; seeking cover finds the crates', () => {
    const m = room()
    m.tokens = { pc: { x: 8, y: 5 }, n1: { x: 11, y: 0 } }
    const d0 = distance(m.tokens.pc!, m.tokens.n1!)
    stepAway(m, 'pc', m.tokens.n1!, 3)
    expect(distance(m.tokens.pc!, m.tokens.n1!)).toBeGreaterThan(d0)
    m.tokens = { pc: { x: 9, y: 6 }, n1: { x: 9, y: 0 } }
    const spot = stepToCover(m, 'pc', [m.tokens.n1!], 3)
    expect(spot).not.toBeNull()
    expect(inCover(m, m.tokens.n1!, m.tokens.pc!) || !hasLineOfSight(m, m.tokens.n1!, m.tokens.pc!)).toBe(true)
  })

  it('cover is never next to an enemy, and accounts for every shooter', () => {
    const m = room()
    // knife guy right below the crates, shooter far up-right: the cell behind the crates is adjacent to the knife guy
    m.tokens = { pc: { x: 8, y: 6 }, knife: { x: 10, y: 4 }, gun: { x: 11, y: 0 } }
    const spot = stepToCover(m, 'pc', [m.tokens.knife!, m.tokens.gun!], 3)
    if (spot) {
      expect(distance(spot, m.tokens.knife!)).toBeGreaterThan(1)
      expect(distance(spot, m.tokens.gun!)).toBeGreaterThan(1)
    }
  })

  it('stepTo respects movement allowance and blocked cells', () => {
    const m = room()
    m.tokens = { pc: { x: 1, y: 2 } }
    expect(stepTo(m, 'pc', { x: 3, y: 2 }, 3)).toEqual({ x: 3, y: 2 })
    expect(stepTo(m, 'pc', { x: 11, y: 2 }, 3)).toBeNull()
    expect(stepTo(m, 'pc', { x: 6, y: 1 }, 10)).toBeNull() // wall
  })

  it('arrivals are placed at the requested band', () => {
    const m = room()
    const rng = createRng(3)
    for (let i = 0; i < 20; i++) {
      const p = freeCellAtBand(m, rng, m.tokens.pc!, 'medium', 'x')!
      expect(bandForDistance(distance(p, m.tokens.pc!))).toBe('medium')
    }
    expect(nearestFree(m, { x: 6, y: 1 })).not.toEqual({ x: 6, y: 1 })
  })
})
