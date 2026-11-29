// Tactical stealth on the map (house rules): one cell per turn, guards with facing cones that patrol,
// investigate and hunt; takedowns that nearby guards can see or hear; bodies that get found.
import { distance, hasLineOfSight, inCover, isFree, stepToward, type Pos, type SceneMap } from './grid'
import type { Rng } from './rng'
import { ALERT_MAX, alertLevel, type Infiltration } from './stealth'

export const CONE_RANGE = 5
/** half-angle of a guard's view cone, degrees */
export const CONE_HALF_ANGLE = 60
export const HEARING_RANGE = 4
export const INVESTIGATE_TURNS = 4
export const DISTRACT_TURNS = 3
export const CONVINCED_TURNS = 4

export interface GuardState {
  facing: [number, number]
  route: Pos[]
  idx: number
  /** a point the guard is walking to (noise, body, last sighting) */
  investigate?: Pos
  investigateTurns: number
  /** talked down / paid off: ignores the intruder for a while */
  ignoreTurns: number
  /** standing at a waypoint, looking around (turns left) */
  lookTurns?: number
  /** searching around a point after investigating it (turns left) */
  searchTurns?: number
  searchAt?: Pos
}

export const RADIO_RANGE = 8
export const SEARCH_TURNS = 3

const DIRS: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0)
const key = (p: Pos) => `${p.x},${p.y}`

/**
 * Give each guard a facing and a patrol route with purpose: from their post through doors, past the objective
 * and out to a far corner of their area, then back. Guards share the site, so they spread over different points.
 */
export function initGuards(map: SceneMap, rng: Rng, ids: string[], target?: Pos): Record<string, GuardState> {
  const out: Record<string, GuardState> = {}
  const claimed = new Set<string>()
  const doors: Pos[] = []
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (map.tiles[y]![x] === 'd') doors.push({ x, y })
  for (const id of ids) {
    const post = map.tokens[id]
    if (!post) continue
    const near = (p: Pos, r: number) => distance(p, post) <= r
    const stand = (p: Pos) => {
      // a free cell next to a point of interest (doors themselves block the way)
      for (const [dx, dy] of [[0, 0], ...DIRS]) { const q = { x: p.x + dx!, y: p.y + dy! }; if (q.x >= 0 && q.y >= 0 && q.x < map.w && q.y < map.h && isFree(map, q, id)) return q }
      return null
    }
    const points: Pos[] = []
    const door = doors.filter(d => near(d, 9) && !claimed.has(key(d))).sort(() => rng.next() - 0.5)[0]
    if (door) { const q = stand(door); if (q) { points.push(q); claimed.add(key(door)) } }
    if (target && near(target, 10) && !claimed.has('target')) { const q = stand(target); if (q) { points.push(q); claimed.add('target') } }
    // a far corner of their beat
    let far: Pos | null = null, fd = -1
    for (let y = post.y - 6; y <= post.y + 6; y++) for (let x = post.x - 6; x <= post.x + 6; x++) {
      const p = { x, y }
      if (x < 0 || y < 0 || x >= map.w || y >= map.h || !isFree(map, p, id) || claimed.has(key(p))) continue
      const d = distance(p, post) + rng.next()
      if (d > fd) { fd = d; far = p }
    }
    if (far) { points.push(far); claimed.add(key(far)) }
    // walk them as a loop, ordered by angle around the post
    points.sort((p, q) => Math.atan2(p.y - post.y, p.x - post.x) - Math.atan2(q.y - post.y, q.x - post.x))
    const route = [post, ...points.filter(p => distance(p, post) >= 2)]
    out[id] = { facing: DIRS[Math.floor(rng.next() * DIRS.length)]!, route, idx: 1 % route.length, investigateTurns: 0, ignoreTurns: 0 }
  }
  return out
}

/** Is the direction to `cell` within `halfAngle` degrees of where the guard is facing? */
export function withinAngle(guard: Pos, g: GuardState, cell: Pos, halfAngle: number) {
  const vx = cell.x - guard.x, vy = cell.y - guard.y
  if (!vx && !vy) return false
  const [fx, fy] = g.facing
  const cos = (vx * fx + vy * fy) / (Math.hypot(vx, vy) * Math.hypot(fx, fy))
  return cos >= Math.cos((halfAngle * Math.PI) / 180) - 1e-9
}

/**
 * Is `cell` inside this guard's view? Within the cone (range 5, in sight, not hidden behind cover),
 * or right next to him in front or at his sides. Directly behind him is a blind spot: that's where takedowns come from.
 */
export function sees(map: SceneMap, guard: Pos, g: GuardState, cell: Pos): boolean {
  const d = distance(guard, cell)
  if (d === 0) return false
  if (d <= 1) return withinAngle(guard, g, cell, 90)
  if (d > CONE_RANGE || !hasLineOfSight(map, guard, cell) || inCover(map, guard, cell)) return false
  return withinAngle(guard, g, cell, CONE_HALF_ANGLE)
}

/** Cells watched by any active, unaware guard (red on the map); everything else open is a blind spot (green). */
export function detectionZones(map: SceneMap, inf: Infiltration, activeGuards: string[]): Set<string> {
  const out = new Set<string>()
  for (const id of activeGuards) {
    const g = inf.guardState?.[id]
    const p = map.tokens[id]
    if (!g || !p || g.ignoreTurns > 0) continue
    for (let y = Math.max(0, p.y - CONE_RANGE); y <= Math.min(map.h - 1, p.y + CONE_RANGE); y++) {
      for (let x = Math.max(0, p.x - CONE_RANGE); x <= Math.min(map.w - 1, p.x + CONE_RANGE); x++) {
        if ('#co'.includes(map.tiles[y]![x]!)) continue
        if (sees(map, p, g, { x, y })) out.add(`${x},${y}`)
      }
    }
  }
  return out
}

/** Guards who can see this cell right now, closest first. */
export function watchers(map: SceneMap, inf: Infiltration, activeGuards: string[], cell: Pos): string[] {
  return activeGuards
    .filter(id => inf.guardState?.[id] && map.tokens[id] && inf.guardState[id]!.ignoreTurns <= 0 && sees(map, map.tokens[id]!, inf.guardState[id]!, cell))
    .sort((a, b) => distance(map.tokens[a]!, cell) - distance(map.tokens[b]!, cell))
}

function face(g: GuardState, from: Pos, to: Pos) {
  const f: [number, number] = [sign(to.x - from.x), sign(to.y - from.y)]
  if (f[0] || f[1]) g.facing = f
}

const turn90 = (f: [number, number]): [number, number] => [-f[1] as number, f[0]] as [number, number]

/**
 * Every guard takes a step:
 * - alarmed: hunt the intruder's LAST KNOWN position (not where they really are), then search around it;
 * - investigating: walk to the point, then search around it for a few turns;
 * - patrolling: walk the route, stopping to look around at each waypoint.
 */
export function guardsAct(map: SceneMap, inf: Infiltration, activeGuards: string[], rng: Rng) {
  const level = alertLevel(inf.alert)
  for (const id of activeGuards) {
    const g = inf.guardState?.[id]
    const p = map.tokens[id]
    if (!g || !p) continue
    if (g.ignoreTurns > 0) { g.ignoreTurns -= 1; continue }
    if (level === 'alarmed' && inf.lastSeen && !(g.investigate && g.investigateTurns > 0) && !(g.searchTurns && g.searchTurns > 0)) {
      g.investigate = { ...inf.lastSeen }
      g.investigateTurns = 4
    }
    let goal: Pos | undefined
    if (g.investigate && g.investigateTurns > 0) {
      goal = g.investigate
      g.investigateTurns -= 1
      if (distance(p, goal) <= 1) {
        face(g, p, goal)
        g.searchAt = { ...goal }
        g.searchTurns = SEARCH_TURNS
        g.investigate = undefined
        g.investigateTurns = 0
        continue
      }
    }
    else if (g.searchTurns && g.searchTurns > 0 && g.searchAt) {
      // poke around the spot: a step to a nearby cell, eyes in a new direction
      g.searchTurns -= 1
      const options = DIRS.map(([dx, dy]) => ({ x: g.searchAt!.x + dx * 2, y: g.searchAt!.y + dy * 2 })).filter(q => q.x >= 0 && q.y >= 0 && q.x < map.w && q.y < map.h && isFree(map, q, id))
      const q = options[Math.floor(rng.next() * options.length)]
      if (q) { const from = { ...p }; const to = stepToward(map, id, q, 1); if (to) face(g, from, to) }
      else g.facing = DIRS[Math.floor(rng.next() * DIRS.length)]!
      if (!g.searchTurns) g.searchAt = undefined
      continue
    }
    else {
      g.investigate = undefined
      if (g.lookTurns && g.lookTurns > 0) { g.lookTurns -= 1; g.facing = turn90(g.facing); continue }
      const wp = g.route[g.idx]
      if (!wp) continue
      if (distance(p, wp) === 0) { g.idx = (g.idx + 1) % g.route.length; g.lookTurns = 1; g.facing = turn90(g.facing); continue }
      goal = wp
    }
    const from = { ...p }
    const to = stepToward(map, id, goal, 1)
    if (to) face(g, from, to)
    else g.facing = DIRS[Math.floor(rng.next() * DIRS.length)]! // blocked: look around
  }
}

/** A guard who found something calls it in: others within radio range come to check (if not busy). */
export function radio(map: SceneMap, inf: Infiltration, activeGuards: string[], from: string[], at: Pos): string[] {
  const called: string[] = []
  for (const id of activeGuards) {
    if (from.includes(id)) continue
    const g = inf.guardState?.[id]
    const p = map.tokens[id]
    if (!g || !p || g.ignoreTurns > 0 || (g.investigate && g.investigateTurns > 0)) continue
    if (from.some(f => map.tokens[f] && distance(map.tokens[f]!, p) <= RADIO_RANGE)) {
      g.investigate = { ...at }
      g.investigateTurns = INVESTIGATE_TURNS
      called.push(id)
    }
  }
  return called
}

/** Send guards to look at a point (noise, body, a sighting). */
export function investigate(inf: Infiltration, ids: string[], at: Pos, turns = INVESTIGATE_TURNS) {
  for (const id of ids) {
    const g = inf.guardState?.[id]
    if (g) { g.investigate = { ...at }; g.investigateTurns = Math.max(g.investigateTurns, turns) }
  }
}

/** Guards who would notice something at `at`: those who see it, and those within earshot. */
export function noticers(map: SceneMap, inf: Infiltration, activeGuards: string[], at: Pos) {
  const saw: string[] = [], heard: string[] = []
  for (const id of activeGuards) {
    const p = map.tokens[id]
    const g = inf.guardState?.[id]
    if (!p || !g) continue
    if (sees(map, p, g, at) || (distance(p, at) <= CONE_RANGE && hasLineOfSight(map, p, at) && distance(p, at) <= 2)) saw.push(id)
    else if (distance(p, at) <= HEARING_RANGE) heard.push(id)
  }
  return { saw, heard }
}

/** Bodies (downed/dead guards) newly spotted by a patrolling guard. */
export function bodiesSpotted(map: SceneMap, inf: Infiltration, activeGuards: string[]): { body: string, by: string }[] {
  const out: { body: string, by: string }[] = []
  for (const body of inf.bodies ?? []) {
    if ((inf.bodiesFound ?? []).includes(body)) continue
    const at = map.tokens[body]
    if (!at) continue
    const by = activeGuards.find(id => map.tokens[id] && inf.guardState?.[id] && sees(map, map.tokens[id]!, inf.guardState[id]!, at))
    if (by) out.push({ body, by })
  }
  return out
}

/** Adjacent free cells the PC can step to this turn. */
export function stealthMoves(map: SceneMap): Set<string> {
  const pc = map.tokens.pc
  const out = new Set<string>()
  if (!pc) return out
  for (const [dx, dy] of DIRS) {
    const p = { x: pc.x + dx, y: pc.y + dy }
    if (p.x >= 0 && p.y >= 0 && p.x < map.w && p.y < map.h && isFree(map, p, 'pc')) out.add(key(p))
  }
  return out
}

export const clampAlert = (n: number) => Math.max(0, Math.min(ALERT_MAX, n))
