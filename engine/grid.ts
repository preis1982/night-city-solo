// Tactical grid: the GM draws terrain as rectangles; the engine owns positions, distance, sight, cover and movement.
// 1 cell = 2 m. Chebyshev distance (diagonals count as 1).
import { z } from 'zod'
import type { Rng } from './rng'
import type { RangeBand } from './types'

export type TileKind = 'floor' | 'wall' | 'cover' | 'door' | 'hazard' | 'obstacle'
export const FEATURE_KINDS = ['wall', 'cover', 'door', 'hazard', 'obstacle'] as const
export type FeatureKind = typeof FEATURE_KINDS[number]

const CH: Record<TileKind, string> = { floor: '.', wall: '#', cover: 'c', door: 'd', hazard: '~', obstacle: 'o' }
const KIND: Record<string, TileKind> = Object.fromEntries(Object.entries(CH).map(([k, v]) => [v, k as TileKind]))

export interface Pos { x: number, y: number }
export interface MapFeature { kind: FeatureKind, x: number, y: number, w: number, h: number, label?: string }
export interface SceneMap {
  w: number
  h: number
  features: MapFeature[]
  /** rasterized rows, one char per cell: . # c d ~ o */
  tiles: string[]
  tokens: Record<string, Pos>
}

export const METERS_PER_CELL = 2
export const MIN_W = 8, MAX_W = 20, MIN_H = 6, MAX_H = 14

const clampInt = (lo: number, hi: number) => (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : v)
const Coord = (max: number) => z.preprocess(clampInt(0, max), z.number().int())

/** What the GM outputs. Out-of-range numbers are clamped, never rejected. */
export const MapInputSchema = z.object({
  width: z.preprocess(clampInt(MIN_W, MAX_W), z.number().int()),
  height: z.preprocess(clampInt(MIN_H, MAX_H), z.number().int()),
  features: z.array(z.object({
    kind: z.enum(FEATURE_KINDS),
    x: Coord(MAX_W - 1), y: Coord(MAX_H - 1),
    w: z.preprocess(clampInt(1, MAX_W), z.number().int()), h: z.preprocess(clampInt(1, MAX_H), z.number().int()),
    label: z.string().max(40).optional(),
  })).max(40).default([]),
  pc: z.object({ x: Coord(MAX_W - 1), y: Coord(MAX_H - 1) }),
  npcs: z.array(z.object({ id: z.string(), x: Coord(MAX_W - 1), y: Coord(MAX_H - 1) })).max(20).default([]),
})
export type MapInput = z.infer<typeof MapInputSchema>

// ---------- building ----------

export function buildMap(input: MapInput): SceneMap {
  const w = input.width, h = input.height
  const grid: TileKind[][] = Array.from({ length: h }, () => Array.from({ length: w }, () => 'floor' as TileKind))
  const features: MapFeature[] = []
  for (const f of input.features) {
    const x0 = Math.min(f.x, w - 1), y0 = Math.min(f.y, h - 1)
    const x1 = Math.min(w - 1, x0 + f.w - 1), y1 = Math.min(h - 1, y0 + f.h - 1)
    features.push({ kind: f.kind, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, label: f.label })
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y]![x] = f.kind
  }
  const map: SceneMap = { w, h, features, tiles: grid.map(r => r.map(k => CH[k]).join('')), tokens: {} }
  placeToken(map, 'pc', { x: input.pc.x, y: input.pc.y })
  for (const n of input.npcs) placeToken(map, n.id, { x: n.x, y: n.y })
  return map
}

export function tileAt(map: SceneMap, p: Pos): TileKind {
  if (p.x < 0 || p.y < 0 || p.x >= map.w || p.y >= map.h) return 'wall'
  return KIND[map.tiles[p.y]![p.x]!] ?? 'floor'
}
const blocksMove = (k: TileKind) => k === 'wall' || k === 'cover' || k === 'obstacle'
const blocksSight = (k: TileKind) => k === 'wall' || k === 'obstacle'
const givesCover = (k: TileKind) => k === 'cover' || k === 'obstacle'

const key = (p: Pos) => `${p.x},${p.y}`
function occupied(map: SceneMap, except?: string) {
  return new Set(Object.entries(map.tokens).filter(([id]) => id !== except).map(([, p]) => key(p)))
}
export const isFree = (map: SceneMap, p: Pos, except?: string) => !blocksMove(tileAt(map, p)) && !occupied(map, except).has(key(p))

/** Put a token on the requested cell, or the nearest free one. */
export function placeToken(map: SceneMap, id: string, want: Pos): Pos {
  const p = nearestFree(map, want, id) ?? want
  map.tokens[id] = p
  return p
}

export function nearestFree(map: SceneMap, from: Pos, except?: string): Pos | null {
  const start = { x: Math.max(0, Math.min(map.w - 1, from.x)), y: Math.max(0, Math.min(map.h - 1, from.y)) }
  const seen = new Set([key(start)])
  const q = [start]
  while (q.length) {
    const p = q.shift()!
    if (isFree(map, p, except)) return p
    for (const n of neighbours(map, p)) if (!seen.has(key(n))) { seen.add(key(n)); q.push(n) }
  }
  return null
}

// ---------- geometry ----------

export const distance = (a: Pos, b: Pos) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
export function bandForDistance(cells: number): RangeBand {
  return cells <= 1 ? 'melee' : cells <= 6 ? 'close' : cells <= 12 ? 'medium' : 'far'
}

function neighbours(map: SceneMap, p: Pos): Pos[] {
  const out: Pos[] = []
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue
    const n = { x: p.x + dx, y: p.y + dy }
    if (n.x >= 0 && n.y >= 0 && n.x < map.w && n.y < map.h) out.push(n)
  }
  return out
}

/** Bresenham line between two cells, inclusive. */
export function line(a: Pos, b: Pos): Pos[] {
  const out: Pos[] = []
  let { x, y } = a
  const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y)
  const sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1
  let err = dx + dy
  for (;;) {
    out.push({ x, y })
    if (x === b.x && y === b.y) break
    const e2 = 2 * err
    if (e2 >= dy) { err += dy; x += sx }
    if (e2 <= dx) { err += dx; y += sy }
  }
  return out
}

/** Walls and big obstacles between the two cells block sight. */
export function hasLineOfSight(map: SceneMap, a: Pos, b: Pos) {
  return line(a, b).slice(1, -1).every(p => !blocksSight(tileAt(map, p)))
}

/** Target is in cover against the attacker if a cover/obstacle cell sits on the line of fire next to the target. */
export function inCover(map: SceneMap, attacker: Pos, target: Pos) {
  if (distance(attacker, target) <= 1) return false
  return line(attacker, target).slice(1, -1).some(p => distance(p, target) <= 1 && givesCover(tileAt(map, p)))
}

// ---------- movement ----------

/** Breadth-first search over free cells (8 directions). Returns the cells reachable within `steps` and how to get there. */
function reach(map: SceneMap, from: Pos, steps: number, self: string) {
  const prev = new Map<string, string | null>([[key(from), null]])
  const depth = new Map<string, number>([[key(from), 0]])
  const q = [from]
  while (q.length) {
    const p = q.shift()!
    const d = depth.get(key(p))!
    if (d >= steps) continue
    for (const n of neighbours(map, p)) {
      if (prev.has(key(n)) || !isFree(map, n, self)) continue
      prev.set(key(n), key(p))
      depth.set(key(n), d + 1)
      q.push(n)
    }
  }
  const cells = [...depth.keys()].map((k) => { const [x, y] = k.split(',').map(Number); return { x: x!, y: y! } })
  return { cells, depth, prev }
}

function pathTo(map: SceneMap, from: Pos, goal: (p: Pos) => boolean, self: string, limit = 400): Pos[] | null {
  const prev = new Map<string, Pos | null>([[key(from), null]])
  const q = [from]
  while (q.length && prev.size < limit * 4) {
    const p = q.shift()!
    if (goal(p) && (p.x !== from.x || p.y !== from.y)) {
      const out: Pos[] = []
      for (let c: Pos | null = p; c && key(c) !== key(from); c = prev.get(key(c)) ?? null) out.unshift(c)
      return out
    }
    for (const n of neighbours(map, p)) {
      if (prev.has(key(n)) || !isFree(map, n, self)) continue
      prev.set(key(n), p)
      q.push(n)
    }
  }
  return null
}

/** Move up to `steps` cells toward `target` (stopping adjacent to it). Returns the new position, or null if no progress is possible. */
export function stepToward(map: SceneMap, id: string, target: Pos, steps: number): Pos | null {
  const from = map.tokens[id]!
  if (distance(from, target) <= 1) return null
  const path = pathTo(map, from, p => distance(p, target) <= 1, id)
  if (!path?.length) return null
  const to = path[Math.min(steps, path.length) - 1]!
  map.tokens[id] = to
  return to
}

/** Move up to `steps` cells to wherever is farthest from `threat` (prefer cells in cover). */
export function stepAway(map: SceneMap, id: string, threat: Pos, steps: number): Pos | null {
  const from = map.tokens[id]!
  const { cells } = reach(map, from, steps, id)
  const score = (p: Pos) => distance(p, threat) * 10 + (inCover(map, threat, p) ? 5 : 0)
  const best = cells.sort((a, b) => score(b) - score(a))[0]
  if (!best || (best.x === from.x && best.y === from.y)) return null
  map.tokens[id] = best
  return best
}

/**
 * Best reachable cell (within `steps`) that is protected from the threats: each threat must be either
 * blocked from seeing it or have cover in the way. Never next to a threat (that's knife range, not cover).
 * Prefers protection from more threats, then fewer steps, then more distance.
 */
export function stepToCover(map: SceneMap, id: string, threats: Pos[], steps: number): Pos | null {
  const from = map.tokens[id]!
  if (!threats.length) return null
  const { cells, depth } = reach(map, from, steps, id)
  const protectedFrom = (p: Pos) => threats.filter(t => !hasLineOfSight(map, t, p) || inCover(map, t, p)).length
  const nearestThreat = (p: Pos) => Math.min(...threats.map(t => distance(p, t)))
  const options = cells.filter(p => nearestThreat(p) > 1 && protectedFrom(p) > 0)
  if (!options.length) return null
  const score = (p: Pos) => protectedFrom(p) * 100 - depth.get(key(p))! * 3 + Math.min(nearestThreat(p), 8)
  const best = options.sort((a, b) => score(b) - score(a))[0]!
  map.tokens[id] = best
  return best
}

/** Move to a specific cell if it's reachable within `steps`. */
export function stepTo(map: SceneMap, id: string, to: Pos, steps: number): Pos | null {
  const { depth } = reach(map, map.tokens[id]!, steps, id)
  if (!depth.has(key(to))) return null
  map.tokens[id] = to
  return to
}

/** A random free cell at roughly the given range band from `from` (used to place arrivals). */
export function freeCellAtBand(map: SceneMap, rng: Rng, from: Pos, band: RangeBand, self: string): Pos | null {
  const all: Pos[] = []
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (isFree(map, { x, y }, self)) all.push({ x, y })
  const wanted = all.filter(p => bandForDistance(distance(p, from)) === band)
  const pool = wanted.length ? wanted : all.filter(p => distance(p, from) >= 2)
  if (!pool.length) return null
  return pool[Math.floor(rng.next() * pool.length)]!
}

/** Short text for the narrator/GM: where everyone stands. */
export function mapSummary(map: SceneMap, names: (id: string) => string): string {
  const pc = map.tokens.pc
  const labelled = map.features.filter(f => f.label).map(f => `${f.label} (${f.kind})`)
  const lines = Object.entries(map.tokens).filter(([id]) => id !== 'pc').map(([id, p]) => {
    if (!pc) return `${names(id)}`
    const d = distance(pc, p)
    return `${names(id)} ${d * METERS_PER_CELL} m away${hasLineOfSight(map, pc, p) ? '' : ', out of sight'}${inCover(map, pc, p) ? ', behind cover' : ''}`
  })
  return `MAP ${map.w}×${map.h} (2 m cells)${labelled.length ? `; features: ${labelled.join(', ')}` : ''}${lines.length ? `\nPOSITIONS: ${lines.join('; ')}` : ''}`
}
