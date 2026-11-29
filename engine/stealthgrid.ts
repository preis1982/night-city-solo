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
}

const DIRS: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0)
const key = (p: Pos) => `${p.x},${p.y}`

/** Give each guard a facing and a short patrol route around their post. */
export function initGuards(map: SceneMap, rng: Rng, ids: string[]): Record<string, GuardState> {
  const out: Record<string, GuardState> = {}
  for (const id of ids) {
    const post = map.tokens[id]
    if (!post) continue
    const nearby: Pos[] = []
    for (let y = post.y - 4; y <= post.y + 4; y++) for (let x = post.x - 4; x <= post.x + 4; x++) {
      const p = { x, y }
      if (distance(p, post) >= 2 && isFree(map, p, id)) nearby.push(p)
    }
    const route = [post]
    for (let i = 0; i < 2 && nearby.length; i++) route.push(nearby.splice(Math.floor(rng.next() * nearby.length), 1)[0]!)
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

/**
 * Every guard takes a step: hunting (alarmed), investigating, or patrolling.
 * Returns ids of guards who are now looking toward something new (for narration).
 */
export function guardsAct(map: SceneMap, inf: Infiltration, activeGuards: string[], rng: Rng) {
  const pc = map.tokens.pc
  const level = alertLevel(inf.alert)
  for (const id of activeGuards) {
    const g = inf.guardState?.[id]
    const p = map.tokens[id]
    if (!g || !p) continue
    if (g.ignoreTurns > 0) { g.ignoreTurns -= 1; continue }
    // alarmed guards hunt the intruder's real position
    if (level === 'alarmed' && pc) { g.investigate = { ...pc }; g.investigateTurns = Math.max(g.investigateTurns, 1) }
    let goal: Pos | undefined
    if (g.investigate && g.investigateTurns > 0) {
      goal = g.investigate
      g.investigateTurns -= 1
      if (distance(p, goal) <= 1) { face(g, p, goal); g.investigate = undefined; g.investigateTurns = 0; continue }
    }
    else {
      g.investigate = undefined
      const wp = g.route[g.idx]
      if (!wp) continue
      if (distance(p, wp) === 0) { g.idx = (g.idx + 1) % g.route.length; continue }
      goal = wp
    }
    const from = { ...p }
    const to = stepToward(map, id, goal, 1)
    if (to) face(g, from, to)
    else g.facing = DIRS[Math.floor(rng.next() * DIRS.length)]! // blocked: look around
  }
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
