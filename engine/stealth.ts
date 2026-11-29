// Stealth infiltrations: a scene-level challenge driven by an alert clock (this app's own house rules).
// Stages are cleared by approaches (sneak, distract, hack cameras, bluff, bribe, pick a lock, climb);
// failures raise the alert; at 6 it becomes a fight on the same map.
import { z } from 'zod'
import { distance, hasLineOfSight, inCover, stepToward, type Pos, type SceneMap } from './grid'
import type { GameEvent, GameState } from './types'

export const SECURITY_DV = { lax: 13, standard: 15, tight: 17, fortress: 21 } as const
export type Security = keyof typeof SECURITY_DV
export const ALERT_MAX = 6
export const ALERT_LEVELS = [
  { min: 0, level: 'calm', dv: 0 },
  { min: 2, level: 'suspicious', dv: 2 },
  { min: 4, level: 'alarmed', dv: 4 },
  { min: ALERT_MAX, level: 'lockdown', dv: 4 },
] as const
export type AlertLevel = typeof ALERT_LEVELS[number]['level']

export const APPROACHES = {
  sneak: { skill: 'Stealth', label: 'Sneak past', verb: 'slips past' },
  distract: { skill: 'Acting', label: 'Create a distraction', verb: 'draws attention away' },
  hack: { skill: 'Electronics/Security Tech', label: 'Hack cameras & locks', verb: 'loops the cameras' },
  bluff: { skill: 'Persuasion', label: 'Talk your way through', verb: 'talks their way past' },
  bribe: { skill: 'Bribery', label: 'Bribe someone', verb: 'pays off the right person' },
  lockpick: { skill: 'Pick Lock', label: 'Pick a lock', verb: 'gets the lock open' },
  climb: { skill: 'Athletics', label: 'Climb / find another way', verb: 'finds another way in' },
} as const
export type Approach = keyof typeof APPROACHES
export const APPROACH_IDS = Object.keys(APPROACHES) as Approach[]
/** eddies a bribe costs, by security level */
export const BRIBE_COST: Record<Security, number> = { lax: 100, standard: 250, tight: 600, fortress: 1500 }
/** cameras down: every later stage is this much easier */
export const CAMERAS_DOWN_BONUS = 2
/** how far a guard watches, in cells */
export const GUARD_SIGHT = 5

export const InfiltrationInputSchema = z.object({
  objective: z.preprocess(v => (typeof v === 'string' ? v.slice(0, 200) : v), z.string().min(1)),
  security: z.enum(['lax', 'standard', 'tight', 'fortress']).catch('standard'),
  stages: z.array(z.object({
    title: z.preprocess(v => (typeof v === 'string' ? v.slice(0, 80) : v), z.string().min(1)),
    description: z.preprocess(v => (typeof v === 'string' ? v.slice(0, 300) : v), z.string()).default(''),
  })).min(2).max(5),
  guards: z.number().int().min(0).max(6).catch(2),
  cameras: z.boolean().catch(true),
  guardTemplate: z.string().default('corp-security'),
})
export type InfiltrationInput = z.infer<typeof InfiltrationInputSchema>

export interface Infiltration extends InfiltrationInput {
  /** tactical mode: one cell per turn on the scene map, guards with cones */
  tactical?: boolean
  guardState?: Record<string, import('./stealthgrid').GuardState>
  /** where a guard last saw (or thought they saw) the intruder: alarmed guards hunt here, not your real position */
  lastSeen?: { x: number, y: number }
  /** guards taken down (their tokens stay where they fell) */
  bodies?: string[]
  bodiesFound?: string[]
  turns?: number
  start?: Pos
  stage: number
  alert: number
  camerasDown: boolean
  status: 'active' | 'done' | 'aborted' | 'loud'
  guardIds: string[]
  /** where the objective is on the scene map (the PC creeps toward it stage by stage) */
  target?: Pos
  attempts: number
}

export const alertLevel = (alert: number): AlertLevel => [...ALERT_LEVELS].reverse().find(l => alert >= l.min)!.level
export const alertDv = (alert: number) => [...ALERT_LEVELS].reverse().find(l => alert >= l.min)!.dv

/** DV for the current stage: site security + alert − cameras-down bonus (hacking itself isn't helped by it). */
export function stageDv(inf: Infiltration, approach: Approach, night = false) {
  return SECURITY_DV[inf.security] + alertDv(inf.alert) - (inf.camerasDown && approach !== 'hack' ? CAMERAS_DOWN_BONUS : 0) - (night && (approach === 'sneak' || approach === 'climb') ? 2 : 0)
}

/** Where the objective sits: next to the map feature it mentions (e.g. "office"), else the far end of the map. */
export function objectivePoint(map: SceneMap, objective = ''): Pos {
  const pc = map.tokens.pc ?? { x: 0, y: 0 }
  const words = objective.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3)
  const feature = map.features.find(f => f.label && words.some(w => f.label!.toLowerCase().includes(w)))
  if (feature) {
    let best: Pos | null = null, bd = -1
    for (let y = feature.y - 1; y <= feature.y + feature.h; y++) {
      for (let x = feature.x - 1; x <= feature.x + feature.w; x++) {
        if (x < 0 || y < 0 || x >= map.w || y >= map.h || '#co~'.includes(map.tiles[y]![x]!)) continue
        const d = distance(pc, { x, y })
        if (d > bd) { bd = d; best = { x, y } }
      }
    }
    if (best) return best
  }
  let best = pc, d = -1
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
    if ('#co'.includes(map.tiles[y]![x]!)) continue
    const dd = distance(pc, { x, y })
    if (dd > d) { d = dd; best = { x, y } }
  }
  return best
}

/** Move the PC token part of the way toward the objective after clearing a stage. */
export function creepForward(map: SceneMap, inf: Infiltration) {
  if (!inf.target || !map.tokens.pc) return
  const left = inf.stages.length - inf.stage
  const steps = Math.max(1, Math.ceil(distance(map.tokens.pc, inf.target) / Math.max(1, left)))
  stepToward(map, 'pc', inf.target, steps)
}

/** Cells a guard can see (for the map overlay and for narration). */
export function guardSight(map: SceneMap, guard: Pos): Set<string> {
  const out = new Set<string>()
  for (let y = Math.max(0, guard.y - GUARD_SIGHT); y <= Math.min(map.h - 1, guard.y + GUARD_SIGHT); y++) {
    for (let x = Math.max(0, guard.x - GUARD_SIGHT); x <= Math.min(map.w - 1, guard.x + GUARD_SIGHT); x++) {
      if ('#o'.includes(map.tiles[y]![x]!)) continue
      const c = { x, y }
      // crouched behind cover = hidden from this guard; that's where the hiding spots are
      if (distance(guard, c) <= GUARD_SIGHT && hasLineOfSight(map, guard, c) && !inCover(map, guard, c)) out.add(`${x},${y}`)
    }
  }
  return out
}

export function alertEvent(events: GameEvent[], from: number, to: number, why: string) {
  if (from === to) return
  events.push({ type: 'AlertChanged', from, to, level: alertLevel(to), reason: why })
}

export function stealthSummary(s: GameState): string {
  const inf = s.stealth
  if (!inf || inf.status !== 'active') return ''
  const st = inf.stages[inf.stage]
  return `INFILTRATION: objective "${inf.objective}" (security ${inf.security}). Stage ${inf.stage + 1}/${inf.stages.length}: ${st?.title ?? '?'}${st?.description ? ` — ${st.description}` : ''}. Alert ${inf.alert}/${ALERT_MAX} (${alertLevel(inf.alert)})${inf.camerasDown ? ', cameras looped' : ''}. Guards are unaware of the character unless the alert says otherwise.`
}
