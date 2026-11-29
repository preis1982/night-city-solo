// Layered map builder. The GM describes a place in words (archetype, exits, props with placement hints);
// the engine turns that into a grid, layer by layer, then validates and repairs it.
//   1 canvas → 2 boundary walls → 3 exits → 4 archetype structure → 5 obstacles → 6 cover → 7 hazards → 8 people
//   → checks: everything reachable, blocked area 12–42%, doorways clear.
import { z } from 'zod'
import { buildMap, distance, MAX_H, MAX_W, type MapFeature, type Pos, type SceneMap } from './grid'
import type { Rng } from './rng'

export const ARCHETYPES = ['alley', 'street', 'bar', 'club', 'warehouse', 'dock', 'apartment', 'office', 'clinic', 'shop', 'garage', 'rooftop', 'plaza', 'market', 'lab'] as const
export const PLACEMENTS = ['center', 'back-wall', 'left-wall', 'right-wall', 'near-entrance', 'corner', 'scattered'] as const
export const SIDES = ['north', 'south', 'east', 'west'] as const
export const PERSON_SPOTS = ['near-entrance', 'center', 'behind-cover', 'back', 'corner', 'near-player'] as const
type Side = typeof SIDES[number]
type Placement = typeof PLACEMENTS[number]

const Label = z.preprocess(v => (typeof v === 'string' ? v.slice(0, 40) : v), z.string()).default('')

export const LayoutSpecSchema = z.object({
  archetype: z.enum(ARCHETYPES).catch('street'),
  size: z.enum(['small', 'medium', 'large']).catch('medium'),
  enclosure: z.enum(['indoors', 'partly', 'open']).catch('partly'),
  exits: z.array(z.object({
    side: z.enum(SIDES).catch('south'),
    kind: z.enum(['door', 'gap', 'stairs', 'loading']).catch('door'),
    label: Label,
  })).min(1).max(4).catch([{ side: 'south', kind: 'door', label: 'entrance' }]),
  /** which exit the player came in through (index into exits) */
  entry: z.number().int().min(0).max(3).catch(0),
  props: z.array(z.object({
    kind: z.enum(['cover', 'obstacle', 'hazard']).catch('cover'),
    size: z.enum(['small', 'long', 'big']).catch('small'),
    place: z.enum(PLACEMENTS).catch('scattered'),
    label: Label,
  })).max(14).default([]),
  people: z.array(z.object({ id: z.string(), spot: z.enum(PERSON_SPOTS).catch('center') })).max(20).default([]),
})
export type LayoutSpec = z.infer<typeof LayoutSpecSchema>

export interface SavedLayout { w: number, h: number, features: MapFeature[], tiles: string[], entry: Pos }

/** props (cover + obstacles) as a share of the floor inside the walls: walls themselves don't count as clutter */
export const PROPS_MAX = 0.3
/** hazards are seasoning: at most this many per map, whatever the GM sends */
export const MAX_HAZARDS = 2

// ---------- canvas ----------

function canvasSize(spec: LayoutSpec): { w: number, h: number } {
  const base = { small: [12, 9], medium: [15, 10], large: [19, 13] }[spec.size]!
  let [w, h] = base as [number, number]
  if (spec.archetype === 'alley') { w = Math.min(MAX_W, w + 3); h = Math.max(7, h - 3) } // long and narrow
  if (spec.archetype === 'street' || spec.archetype === 'plaza') { w = Math.min(MAX_W, w + 2) }
  return { w: Math.min(MAX_W, w), h: Math.min(MAX_H, h) }
}

/** Which sides get a boundary wall. South is where people usually come in from. */
function walledSides(spec: LayoutSpec): Side[] {
  if (spec.enclosure === 'indoors') return [...SIDES]
  if (spec.enclosure === 'open') return []
  if (spec.archetype === 'alley') return ['north', 'south'] // long walls, open ends
  if (spec.archetype === 'street' || spec.archetype === 'market') return ['north']
  return ['north', 'east', 'west']
}

// ---------- the grid we paint on ----------

type Kind = 'floor' | 'wall' | 'cover' | 'obstacle' | 'door' | 'hazard'
class Canvas {
  cells: Kind[][]
  reserved = new Set<string>()
  features: MapFeature[] = []
  constructor(public w: number, public h: number) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => 'floor' as Kind))
  }

  in = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h
  at = (x: number, y: number) => (this.in(x, y) ? this.cells[y]![x]! : 'wall')
  blocks = (k: Kind) => k === 'wall' || k === 'cover' || k === 'obstacle'
  paint(f: MapFeature) {
    this.features.push(f)
    for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) if (this.in(x, y)) this.cells[y]![x] = f.kind as Kind
  }

  /** Can a rectangle go here without touching walls, doors, other props or reserved cells? */
  fits(x: number, y: number, w: number, h: number, kind: Kind, margin = 1) {
    if (x < 0 || y < 0 || x + w > this.w || y + h > this.h) return false
    for (let yy = y - margin; yy < y + h + margin; yy++) {
      for (let xx = x - margin; xx < x + w + margin; xx++) {
        const inside = xx >= x && xx < x + w && yy >= y && yy < y + h
        if (!this.in(xx, yy)) { if (inside) return false; continue }
        const c = this.cells[yy]![xx]!
        if (inside) {
          if (c !== 'floor' || this.reserved.has(`${xx},${yy}`)) return false
        }
        else if (kind !== 'hazard' && (c === 'cover' || c === 'obstacle' || c === 'door')) return false // keep a gap between props
      }
    }
    return true
  }

  /** cover + obstacle cells as a share of all non-wall cells */
  propRatio() {
    let props = 0, floor = 0
    for (const r of this.cells) for (const c of r) {
      if (c === 'wall') continue
      floor++
      if (c === 'cover' || c === 'obstacle') props++
    }
    return floor ? props / floor : 0
  }
}

// ---------- layers ----------

function boundary(cv: Canvas, sides: Side[]) {
  const { w, h } = cv
  if (sides.includes('north')) cv.paint({ kind: 'wall', x: 0, y: 0, w, h: 1, label: '' })
  if (sides.includes('south')) cv.paint({ kind: 'wall', x: 0, y: h - 1, w, h: 1, label: '' })
  if (sides.includes('west')) cv.paint({ kind: 'wall', x: 0, y: 0, w: 1, h, label: '' })
  if (sides.includes('east')) cv.paint({ kind: 'wall', x: w - 1, y: 0, w: 1, h, label: '' })
}

/** Carve exits into the boundary; keep the cell inside each one clear. Returns where each exit is (inside cell). */
function exits(cv: Canvas, rng: Rng, spec: LayoutSpec): Pos[] {
  const out: Pos[] = []
  for (const ex of spec.exits) {
    const width = ex.kind === 'loading' ? 3 : ex.kind === 'gap' ? 2 : 1
    const horizontal = ex.side === 'north' || ex.side === 'south'
    const len = horizontal ? cv.w : cv.h
    const at = 2 + Math.floor(rng.next() * Math.max(1, len - 4 - width))
    const edge = ex.side === 'north' ? 0 : ex.side === 'south' ? cv.h - 1 : ex.side === 'west' ? 0 : cv.w - 1
    const rect = horizontal ? { x: at, y: edge, w: width, h: 1 } : { x: edge, y: at, w: 1, h: width }
    const walled = horizontal ? cv.at(at, edge) === 'wall' : cv.at(edge, at) === 'wall'
    if (walled) cv.paint({ kind: 'door', ...rect, label: ex.label || ex.kind })
    // clearance: the doorway cells and two cells inward stay free of props
    const inward = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[ex.side] as [number, number]
    for (let i = 0; i < width; i++) {
      const bx = horizontal ? at + i : edge, by = horizontal ? edge : at + i
      for (let d = 0; d <= 2; d++) cv.reserved.add(`${bx + inward[0] * d},${by + inward[1] * d}`)
    }
    const mid = Math.floor(width / 2)
    out.push(horizontal ? { x: at + mid, y: edge + inward[1] } : { x: edge + inward[0], y: at + mid })
  }
  return out
}

/** Things every place of this kind has. */
function structure(cv: Canvas, rng: Rng, spec: LayoutSpec) {
  const { w, h } = cv
  const inner = (x: number, y: number, ww: number, hh: number, kind: Kind, label: string) => {
    if (cv.fits(x, y, ww, hh, kind, 0)) cv.paint({ kind: kind as MapFeature['kind'], x, y, w: ww, h: hh, label })
  }
  switch (spec.archetype) {
    case 'bar':
    case 'club':
      inner(Math.floor(w * 0.25), 2, Math.max(3, Math.floor(w * 0.5)), 1, 'cover', spec.archetype === 'bar' ? 'bar counter' : 'DJ booth')
      break
    case 'warehouse':
      for (let x = 3; x < w - 3; x += 4) inner(x, 2, 1, Math.max(2, h - 5), 'obstacle', 'shelving')
      break
    case 'dock': {
      // water along the back edge, in segments so doorways stay open
      let start = -1
      for (let x = 0; x <= w; x++) {
        const free = x < w && cv.at(x, 0) !== 'door' && !cv.reserved.has(`${x},0`)
        if (free && start < 0) start = x
        if (!free && start >= 0) { cv.paint({ kind: 'hazard', x: start, y: 0, w: x - start, h: 1, label: start === 0 ? 'water edge' : '' }); start = -1 }
      }
      break
    }
    case 'apartment':
    case 'office':
    case 'clinic': {
      const px = Math.floor(w * (0.45 + rng.next() * 0.15))
      inner(px, 1, 1, Math.max(2, Math.floor(h / 2) - 1), 'wall', 'partition')
      break
    }
    case 'shop':
    case 'market':
      inner(2, 2, Math.max(2, Math.floor(w / 3)), 1, 'cover', spec.archetype === 'shop' ? 'shop counter' : 'stalls')
      break
  }
}

function dims(kind: Kind, size: 'small' | 'long' | 'big', horizontal: boolean): [number, number] {
  if (size === 'long') return horizontal ? [4, 1] : [1, 4]
  if (size === 'big') return kind === 'obstacle' ? [3, 2] : [2, 2]
  return kind === 'cover' ? (horizontal ? [2, 1] : [1, 2]) : [1, 1]
}

/** Candidate top-left corners for a placement hint, best first. */
function candidates(cv: Canvas, rng: Rng, place: Placement, ww: number, hh: number, entry: Pos): Pos[] {
  const { w, h } = cv
  const all: Pos[] = []
  for (let y = 0; y <= h - hh; y++) for (let x = 0; x <= w - ww; x++) all.push({ x, y })
  const cx = (p: Pos) => p.x + ww / 2, cy = (p: Pos) => p.y + hh / 2
  const score: Record<Placement, (p: Pos) => number> = {
    'center': p => -Math.hypot(cx(p) - w / 2, cy(p) - h / 2),
    'back-wall': p => -(p.y) * 3 - Math.abs(cx(p) - w / 2) * 0.3,
    'left-wall': p => -(p.x) * 3,
    'right-wall': p => -(w - p.x - ww) * 3,
    'near-entrance': p => -Math.hypot(cx(p) - entry.x, cy(p) - entry.y) + (Math.hypot(cx(p) - entry.x, cy(p) - entry.y) < 2.5 ? -20 : 0),
    'corner': p => -Math.min(Math.hypot(p.x, p.y), Math.hypot(w - p.x - ww, p.y), Math.hypot(p.x, h - p.y - hh), Math.hypot(w - p.x - ww, h - p.y - hh)),
    'scattered': () => 0,
  }
  // a little noise so the same spec with another seed gives another layout
  return all.map(p => ({ p, s: score[place](p) + rng.next() * (place === 'scattered' ? 100 : 2.5) })).sort((a, b) => b.s - a.s).map(x => x.p)
}

function placeProps(cv: Canvas, rng: Rng, spec: LayoutSpec, entry: Pos, kind: 'obstacle' | 'cover' | 'hazard') {
  const wanted = spec.props.filter(p => p.kind === kind)
  for (const pr of kind === 'hazard' ? wanted.slice(0, MAX_HAZARDS) : wanted) {
    const along = pr.place === 'back-wall' ? true : pr.place === 'left-wall' || pr.place === 'right-wall' ? false : rng.next() < 0.5
    const [ww, hh] = dims(kind, pr.size, along)
    const spot = candidates(cv, rng, pr.place, ww, hh, entry).find(p => cv.fits(p.x, p.y, ww, hh, kind))
    if (spot) cv.paint({ kind, x: spot.x, y: spot.y, w: ww, h: hh, label: pr.label })
  }
}

// ---------- validation & repair ----------

function reachable(cv: Canvas, from: Pos) {
  const seen = new Set([`${from.x},${from.y}`])
  const q = [from]
  while (q.length) {
    const p = q.shift()!
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = { x: p.x + dx, y: p.y + dy }
      const k = `${n.x},${n.y}`
      if ((dx || dy) && cv.in(n.x, n.y) && !seen.has(k) && !cv.blocks(cv.at(n.x, n.y))) { seen.add(k); q.push(n) }
    }
  }
  return seen
}

/** Remove props (last placed first) until every open cell is reachable and the map isn't too cramped. */
function repair(cv: Canvas, entry: Pos): string[] {
  const notes: string[] = []
  const repaint = () => {
    const keep = cv.features
    cv.cells = Array.from({ length: cv.h }, () => Array.from({ length: cv.w }, () => 'floor' as Kind))
    cv.features = []
    for (const f of keep) cv.paint(f)
  }
  const isProp = (f: MapFeature) => f.kind === 'cover' || f.kind === 'obstacle'
  for (let guard = 0; guard < 40; guard++) {
    const seen = reachable(cv, entry)
    let open = 0
    for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) if (!cv.blocks(cv.at(x, y))) open++
    const cut = seen.size < open
    const cramped = cv.propRatio() > PROPS_MAX
    if (!cut && !cramped) break
    const idx = cv.features.map((f, i) => [f, i] as const).filter(([f]) => isProp(f)).at(-1)?.[1]
    if (idx === undefined) break
    notes.push(`removed ${cv.features[idx]!.label || cv.features[idx]!.kind} (${cut ? 'blocked a path' : 'too cramped'})`)
    cv.features.splice(idx, 1)
    repaint()
  }
  return notes
}

// ---------- people ----------

function personSpot(cv: Canvas, rng: Rng, spot: typeof PERSON_SPOTS[number], entry: Pos, taken: Set<string>): Pos {
  const free: Pos[] = []
  for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) if (!cv.blocks(cv.at(x, y)) && !taken.has(`${x},${y}`)) free.push({ x, y })
  const nextToCover = (p: Pos) => [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => cv.at(p.x + dx, p.y + dy) === 'cover' || cv.at(p.x + dx, p.y + dy) === 'obstacle'))
  const d = (p: Pos) => distance(p, entry)
  const score: Record<typeof PERSON_SPOTS[number], (p: Pos) => number> = {
    'near-entrance': p => -Math.abs(d(p) - 3),
    'near-player': p => -Math.abs(d(p) - 2),
    'center': p => -Math.hypot(p.x - cv.w / 2, p.y - cv.h / 2),
    'behind-cover': p => (nextToCover(p) ? 20 : 0) + Math.min(d(p), 9),
    'back': p => d(p),
    'corner': p => -Math.min(p.x + p.y, cv.w - p.x + p.y, p.x + cv.h - p.y, cv.w - p.x + cv.h - p.y),
  }
  const best = free.map(p => ({ p, s: score[spot](p) + rng.next() })).sort((a, b) => b.s - a.s)[0]
  return best?.p ?? entry
}

// ---------- entry point ----------

export interface BuildResult { map: SceneMap, layout: SavedLayout, notes: string[] }

export function buildLayout(spec: LayoutSpec, rng: Rng): BuildResult {
  const { w, h } = canvasSize(spec)
  const cv = new Canvas(w, h)
  boundary(cv, walledSides(spec))
  const doors = exits(cv, rng, spec)
  const entry = doors[Math.min(spec.entry, doors.length - 1)] ?? { x: Math.floor(w / 2), y: h - 2 }
  structure(cv, rng, spec)
  placeProps(cv, rng, spec, entry, 'obstacle')
  placeProps(cv, rng, spec, entry, 'cover')
  placeProps(cv, rng, spec, entry, 'hazard')
  const notes = repair(cv, entry)
  const map = buildMap({
    width: w, height: h,
    features: cv.features.map(f => ({ ...f, label: f.label || undefined })),
    pc: entry,
    npcs: [],
  })
  // buildMap clamps sizes; keep its rasterization as the source of truth
  const taken = new Set([`${entry.x},${entry.y}`])
  for (const p of spec.people) {
    const pos = personSpot(cv, rng, p.spot, entry, taken)
    taken.add(`${pos.x},${pos.y}`)
    map.tokens[p.id] = pos
  }
  return { map, layout: { w: map.w, h: map.h, features: map.features, tiles: map.tiles, entry }, notes }
}

/** A scene map from a saved layout: same walls and props, fresh token positions. */
export function mapFromLayout(layout: SavedLayout): SceneMap {
  return { w: layout.w, h: layout.h, features: layout.features, tiles: [...layout.tiles], tokens: { pc: { ...layout.entry } } }
}

/** Quality numbers used by tests and the inspector. */
export function layoutStats(map: SceneMap) {
  let blocked = 0, open = 0, props = 0, floor = 0
  for (const r of map.tiles) for (const c of r) {
    if ('#co'.includes(c)) blocked++; else open++
    if (c !== '#') { floor++; if (c === 'c' || c === 'o') props++ }
  }
  const pc = map.tokens.pc!
  const seen = new Set([`${pc.x},${pc.y}`])
  const q = [pc]
  while (q.length) {
    const p = q.shift()!
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = { x: p.x + dx, y: p.y + dy }
      if ((dx || dy) && n.x >= 0 && n.y >= 0 && n.x < map.w && n.y < map.h && !seen.has(`${n.x},${n.y}`) && !'#co'.includes(map.tiles[n.y]![n.x]!)) { seen.add(`${n.x},${n.y}`); q.push(n) }
    }
  }
  return { blockedRatio: blocked / (map.w * map.h), propRatio: floor ? props / floor : 0, open, reachable: seen.size }
}
