// Threads with steps and alternative paths (this app's own design).
//
// A thread is finished by completing its steps in order. Each step can be done in several ways (paths):
// a skill check, paying someone, handing over an item, a fight, or simply getting somewhere.
// A failed path is burned (the guard won't fall for the same lie twice). Each step also allows ONE improvised
// plan B that the player invents. When every path of a CRITICAL step has failed, a side thread hits a dead end
// (and may leave fallout: a new thread). The main plot never dies: it falls back to "the hard way" once.
import { z } from 'zod'
import { addDays } from './healing'
import { recoverGear } from './takenout'
import { addHeat, COPS, heatOf } from './heat'
import { skillForText, statForSkill } from './skills'
import type { ContentRegistry } from './content/registry'
import { DIFFICULTY_DV, type Difficulty, type GameEvent, type GameState, type StepPath, type Thread, type ThreadStep } from './types'

export const PATH_KINDS = ['check', 'pay', 'item', 'fight', 'go'] as const
export const MAX_STEPS = 6
export const MAX_PATHS = 4

const clip = (max: number) => (v: unknown) => (typeof v === 'string' && v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v)
const Txt = (max: number) => z.preprocess(clip(max), z.string().max(max))
const DifficultySchema = z.enum(Object.keys(DIFFICULTY_DV) as [Difficulty, ...Difficulty[]])

export const PathInputSchema = z.object({
  text: Txt(200).pipe(z.string().min(1)),
  kind: z.enum(PATH_KINDS),
  skill: z.string().max(40).optional(),
  difficulty: DifficultySchema.optional(),
  cost: z.number().int().min(1).max(50_000).optional(),
  item: z.string().max(80).optional(),
  enemy: z.string().max(60).optional(),
  count: z.number().int().min(1).max(6).optional(),
  locationId: z.string().max(60).optional(),
})
export const StepInputSchema = z.object({
  title: Txt(200).pipe(z.string().min(1)),
  critical: z.boolean().default(true),
  paths: z.array(PathInputSchema).min(1).max(MAX_PATHS),
})
export const ThreadPlanSchema = z.object({
  requirement: Txt(300).default(''),
  steps: z.array(StepInputSchema).min(1).max(MAX_STEPS),
  fallout: z.object({ title: Txt(120).pipe(z.string().min(1)), summary: Txt(400).default(''), goal: Txt(300).default('') }).nullable().optional(),
  pay: z.number().int().min(0).max(50_000).optional(),
  deadlineDays: z.number().int().min(1).max(60).optional(),
})
export type ThreadPlan = z.infer<typeof ThreadPlanSchema>
export type PathInput = z.infer<typeof PathInputSchema>

export class ThreadError extends Error {}

export interface ThreadCtx {
  s: GameState
  content: ContentRegistry
  events: GameEvent[]
}

/** What the engine lends the thread rules: dice, money, items, fights. */
export interface ThreadDeps {
  /** a gig was completed: reputation, maybe the client stiffs you; returns what is actually paid */
  settleGig?: (t: Thread) => number
  /** a gig dead-ended: reputation suffers */
  gigFailed?: (t: Thread) => void
  check: (skill: string, difficulty: Difficulty, reason: string) => boolean
  pay: (amount: number, reason: string) => void
  takeItem: (name: string) => boolean
  fight: (template: string, count: number, reason: string) => void
  newThread: (title: string, summary: string, goal: string) => string
  awardIp: (amount: number, reason: string) => void
  payReward: (amount: number, reason: string) => void
}

export const currentStep = (t: Thread): ThreadStep | undefined => t.steps?.find(st => st.status === 'open')
export const openPaths = (st: ThreadStep) => st.paths.filter(p => p.status === 'open')

/** Turn a validated plan into steps, dropping references that don't exist (an unknown enemy, a place that isn't there). */
export function applyPlan(ctx: ThreadCtx, t: Thread, plan: ThreadPlan): string[] {
  const warnings: string[] = []
  const steps: ThreadStep[] = []
  // the main plot's beats are fixed by the world: keep their titles in order
  const beats = t.kind === 'main' && t.stages?.length ? t.stages : undefined
  const tidy = (s: string) => s.replace(/^\s*(step|act|stage|part)\s*[\divx]+\s*[:.\-–]\s*/i, '').trim()
  const short = (s: string) => (s.length > 90 ? `${s.slice(0, s.lastIndexOf(' ', 88) > 30 ? s.lastIndexOf(' ', 88) : 88)}…` : s)
  const inputs = beats
    ? beats.map((beat, i) => {
        const st = plan.steps[i] ?? { title: '', critical: true, paths: [] }
        // the plot beat stays as the detail; the step gets a short title
        const title = st.title && st.title.length <= 90 && st.title !== beat ? tidy(st.title) : short(tidy(beat).split(/[.:;]/)[0] || beat)
        return { ...st, title, detail: beat }
      })
    : plan.steps.map(st => ({ ...st, title: short(tidy(st.title)), detail: undefined as string | undefined }))
  // models like to mark everything optional; a thread needs at least its last step to matter
  const anyCritical = inputs.some(st => st.critical !== false)
  inputs.forEach((st, i) => {
    const paths: StepPath[] = []
    for (const p of st.paths ?? []) {
      const path = toPath(ctx, p, `p${paths.length + 1}`, warnings)
      if (path) paths.push(path)
    }
    if (!paths.length) paths.push({ id: 'p1', text: 'find a way (talk, look around, lean on someone)', kind: 'check', skill: 'Streetwise', difficulty: 'difficult', status: 'open' })
    const critical = t.kind === 'main' || !anyCritical || i === inputs.length - 1 || st.critical !== false
    steps.push({ id: `s${i + 1}`, title: st.title, detail: st.detail, critical, status: i < (t.kind === 'main' ? t.progress : 0) ? 'done' : 'open', paths })
  })
  t.steps = steps
  // junk like "THREAD_BREAKDOWN" or the title again: write our own
  const req = (plan.requirement ?? '').trim()
  const useful = req.length >= 10 && req.length <= 200 && !/contradict|the provided|as an ai|thread summary|^(complete|finish|resolve)( the)? (thread|quest|job|mission)\b/i.test(req) && req.includes(' ') && req.toLowerCase() !== t.title.toLowerCase() && !/^[A-Z_]+$/.test(req)
  t.requirement = useful ? req : `Done when: ${steps.filter(x => x.critical).map(x => x.title).join(' → ')}`
  // a re-plan replaces everything (a deadline from the old plan doesn't linger)
  t.fallout = plan.fallout && t.kind !== 'main' ? { title: plan.fallout.title, summary: plan.fallout.summary ?? '', goal: plan.fallout.goal ?? '' } : undefined
  if (plan.pay !== undefined) t.pay = plan.pay || undefined
  t.deadline = plan.deadlineDays && t.kind !== 'main' ? addDays(ctx.s.date, plan.deadlineDays) : undefined
  t.progress = steps.filter(x => x.status === 'done').length
  ctx.events.push({ type: 'ThreadPlanned', id: t.id, title: t.title, steps: steps.map(x => x.title), requirement: t.requirement })
  return warnings
}

function toPath(ctx: ThreadCtx, p: PathInput, id: string, warnings: string[]): StepPath | undefined {
  // "Social Engineering: approach Vex…" → "approach Vex…"
  const label = p.text.replace(/^\s*[A-Z][\w/&' -]{2,30}:\s+(?=\S)/, '').replace(/^./, c => c.toUpperCase())
  // one sentence is enough for a button; the full text isn't needed by anyone
  const first = label.match(/^.{12,}?[.!?](?=\s|$)/)?.[0] ?? label
  const text = first.length > 110 ? `${first.slice(0, first.lastIndexOf(' ', 106))}…` : first
  const base = { id, text, kind: p.kind, status: 'open' as const }
  switch (p.kind) {
    case 'check': {
      // the wording decides when it's clear ("hack the cameras" is never Brawling)
      const skill = skillForText(text, p.skill?.trim()) ?? p.skill?.trim()
      const known = skill && (ctx.s.pc.skills.some(k => k.name.toLowerCase() === skill.toLowerCase()) || statForSkill(skill))
      if (!known) { warnings.push(`path "${p.text}": unknown skill ${skill}`); return { ...base, skill: 'Streetwise', difficulty: p.difficulty ?? 'difficult' } }
      return { ...base, skill, difficulty: p.difficulty ?? 'difficult' }
    }
    case 'pay': return p.cost ? { ...base, cost: p.cost } : (warnings.push(`path "${p.text}": no cost`), undefined)
    case 'item': return p.item ? { ...base, item: p.item } : (warnings.push(`path "${p.text}": no item`), undefined)
    case 'fight': {
      const tpl = p.enemy ? ctx.content.npc(p.enemy) : undefined
      if (!tpl) { warnings.push(`path "${p.text}": unknown enemy ${p.enemy}`); return undefined }
      // one boss is plenty; lieutenants come with at most one friend
      const cap = tpl.tier === 'boss' || tpl.tier === 'miniboss' ? 1 : tpl.tier === 'lieutenant' ? 2 : 4
      return { ...base, enemy: p.enemy, count: Math.min(p.count ?? 2, cap) }
    }
    case 'go': {
      if (!p.locationId || !ctx.s.locations.some(l => l.id === p.locationId)) { warnings.push(`path "${p.text}": unknown place ${p.locationId}`); return undefined }
      return { ...base, locationId: p.locationId }
    }
  }
}

function find(ctx: ThreadCtx, threadId: string, stepId?: string) {
  const t = ctx.s.threads.find(x => x.id === threadId)
  if (!t) throw new ThreadError(`No thread ${threadId}`)
  if (t.status !== 'open') throw new ThreadError(`"${t.title}" is ${t.status}`)
  const st = stepId ? t.steps?.find(x => x.id === stepId) : currentStep(t)
  if (!st) throw new ThreadError(`"${t.title}" has no open step${stepId ? ` ${stepId}` : ''}`)
  if (st.status !== 'open') throw new ThreadError(`"${st.title}" is already ${st.status}`)
  if (st !== currentStep(t)) throw new ThreadError(`First: ${currentStep(t)?.title}`)
  return { t, st }
}

/** Try one path of the current step. Fights resolve later (when the fight ends). */
export function attemptPath(ctx: ThreadCtx, deps: ThreadDeps, threadId: string, stepId: string | undefined, pathId: string) {
  const { t, st } = find(ctx, threadId, stepId)
  const p = st.paths.find(x => x.id === pathId)
  if (!p) throw new ThreadError(`No path ${pathId} on "${st.title}"`)
  if (p.status !== 'open') throw new ThreadError(`"${p.text}" already ${p.status === 'failed' ? 'failed: that door is closed' : 'worked'}`)
  if (t.pendingFight) throw new ThreadError('Finish the fight first')
  switch (p.kind) {
    case 'check': {
      const ok = deps.check(p.skill ?? 'Streetwise', p.difficulty ?? 'difficult', `${t.title}: ${p.text}`)
      return ok ? stepDone(ctx, deps, t, st, p) : pathFailed(ctx, deps, t, st, p)
    }
    case 'pay': {
      if ((ctx.s.pc.eddies ?? 0) < (p.cost ?? 0)) throw new ThreadError(`That takes ${p.cost}eb; you have ${ctx.s.pc.eddies ?? 0}eb`)
      deps.pay(p.cost ?? 0, `${t.title}: ${p.text}`)
      return stepDone(ctx, deps, t, st, p)
    }
    case 'item': {
      if (!deps.takeItem(p.item ?? '')) throw new ThreadError(`You need ${p.item}`)
      return stepDone(ctx, deps, t, st, p)
    }
    case 'fight': {
      if (ctx.s.combat) throw new ThreadError('Already fighting')
      t.pendingFight = { stepId: st.id, pathId: p.id }
      deps.fight(p.enemy!, p.count ?? 2, `${t.title}: ${p.text}`)
      return
    }
    case 'go': {
      if (ctx.s.locationId !== p.locationId) throw new ThreadError(`Get to ${ctx.s.locations.find(l => l.id === p.locationId)?.name ?? 'the place'} first`)
      return stepDone(ctx, deps, t, st, p)
    }
  }
}

/** The player's own plan for a step: one per step, always a skill check the GM picked. */
export function improvise(ctx: ThreadCtx, deps: ThreadDeps, threadId: string, stepId: string | undefined, text: string, skill: string, difficulty: Difficulty) {
  const { t, st } = find(ctx, threadId, stepId)
  if (st.paths.some(p => p.improvised)) throw new ThreadError(`You already tried your own plan on "${st.title}"`)
  if (!ctx.s.pc.skills.some(k => k.name.toLowerCase() === skill.toLowerCase()) && !statForSkill(skill)) throw new ThreadError(`Unknown skill ${skill}`)
  const p: StepPath = { id: `p${st.paths.length + 1}`, text: text.slice(0, 200), kind: 'check', skill, difficulty, status: 'open', improvised: true }
  st.paths.push(p)
  return attemptPath(ctx, deps, t.id, st.id, p.id)
}

/** The story completed the step without a listed path (the bookkeeper saw it happen, or the player marked it). */
export function markStepDone(ctx: ThreadCtx, deps: ThreadDeps, threadId: string, note: string) {
  const { t, st } = find(ctx, threadId)
  stepDone(ctx, deps, t, st, undefined, note)
}

function stepDone(ctx: ThreadCtx, deps: ThreadDeps, t: Thread, st: ThreadStep, p: StepPath | undefined, note?: string) {
  st.status = 'done'
  if (p) p.status = 'done'
  st.outcome = p ? p.text : note
  t.progress = (t.steps ?? []).filter(x => x.status === 'done').length
  ctx.events.push({ type: 'ThreadStepDone', id: t.id, title: t.title, step: st.title, how: st.outcome ?? '', left: (t.steps ?? []).filter(x => x.status === 'open').length })
  if (st.effect === 'recover-gear') ctx.events.push({ type: 'GearRecovered', items: recoverGear(ctx.s) })
  if (st.effect === 'clear-heat') addHeat(ctx.s, ctx.events, COPS, 2 - heatOf(ctx.s, COPS), 'the police lose interest')
  if (t.kind === 'main') deps.awardIp(5, `main plot advanced: ${st.title}`)
  if (!currentStep(t)) completeThread(ctx, deps, t)
}

function pathFailed(ctx: ThreadCtx, deps: ThreadDeps, t: Thread, st: ThreadStep, p: StepPath) {
  p.status = 'failed'
  const left = openPaths(st).length
  const canImprovise = !st.paths.some(x => x.improvised)
  ctx.events.push({ type: 'ThreadPathFailed', id: t.id, title: t.title, step: st.title, path: p.text, pathsLeft: left, canImprovise })
  if (left > 0 || canImprovise) return
  // every way through this step is gone
  if (!st.critical) {
    st.status = 'failed'
    st.outcome = 'botched; you move on without it'
    ctx.events.push({ type: 'ThreadStepFailed', id: t.id, title: t.title, step: st.title })
    if (!currentStep(t)) completeThread(ctx, deps, t)
    return
  }
  if (t.kind === 'main') {
    // the plot never dies: there's always the hard way, once
    if (!st.paths.some(x => x.hardWay)) {
      st.paths.push({ id: `p${st.paths.length + 1}`, text: 'the hard way: force it, whatever it costs', kind: 'check', skill: st.paths[0]?.skill ?? 'Athletics', difficulty: 'heroic', status: 'open', hardWay: true })
      ctx.events.push({ type: 'ThreadSetback', id: t.id, title: t.title, step: st.title })
      return
    }
  }
  deadEnd(ctx, deps, t, `every way through "${st.title}" failed`)
}

export function deadEnd(ctx: ThreadCtx, deps: Pick<ThreadDeps, 'newThread' | 'gigFailed'>, t: Thread, why: string) {
  t.status = 'failed'
  if (t.gig) deps.gigFailed?.(t)
  t.deadEnd = why
  let falloutId: string | undefined
  if (t.fallout) falloutId = deps.newThread(t.fallout.title, t.fallout.summary, t.fallout.goal)
  ctx.events.push({ type: 'ThreadDeadEnd', id: t.id, title: t.title, why, fallout: t.fallout?.title, falloutId })
}

function completeThread(ctx: ThreadCtx, deps: ThreadDeps, t: Thread) {
  t.status = 'resolved'
  ctx.events.push({ type: 'ThreadUpdated', id: t.id, status: 'resolved', progress: t.progress, note: 'all steps done' })
  const pay = t.gig && deps.settleGig ? deps.settleGig(t) : (t.pay ?? 0)
  if (pay) deps.payReward(pay, `${t.title}: paid on completion`)
  deps.awardIp(t.kind === 'main' ? 30 : 10, `resolved: ${t.title}`)
}

/** A fight started by a thread path just ended: victory completes the step, anything else burns the path. */
export function resolvePendingFights(ctx: ThreadCtx, deps: ThreadDeps) {
  if (ctx.s.combat) return
  for (const t of ctx.s.threads) {
    if (!t.pendingFight || t.status !== 'open') continue
    const pend = t.pendingFight
    t.pendingFight = undefined
    const st = t.steps?.find(x => x.id === pend.stepId)
    const p = st?.paths.find(x => x.id === pend.pathId)
    if (!st || !p) continue
    const end = [...ctx.events].reverse().find(e => e.type === 'CombatEnded') as Extract<GameEvent, { type: 'CombatEnded' }> | undefined
    if (end?.outcome === 'victory') stepDone(ctx, deps, t, st, p)
    else pathFailed(ctx, deps, t, st, p)
  }
}

/** Arriving somewhere completes "get to X" paths. */
export function arrivedAt(ctx: ThreadCtx, deps: ThreadDeps, locationId: string) {
  for (const t of ctx.s.threads) {
    if (t.status !== 'open') continue
    const st = currentStep(t)
    const p = st && openPaths(st).find(x => x.kind === 'go' && x.locationId === locationId)
    if (st && p) stepDone(ctx, deps, t, st, p)
  }
}

/** Deadlines: once the date passes, the job is gone. */
export function checkDeadlines(ctx: ThreadCtx, deps: Pick<ThreadDeps, 'newThread' | 'gigFailed'>) {
  for (const t of ctx.s.threads) {
    if (t.status === 'open' && t.deadline && ctx.s.date > t.deadline) deadEnd(ctx, deps, t, `ran out of time (due ${t.deadline})`)
  }
}

/** A compact description of a thread's current step and its open paths, for the GM and the UI. */
export function stepBrief(t: Thread): string {
  const st = currentStep(t)
  if (!st) return ''
  const paths = st.paths.map(p => `${p.id}${p.status !== 'open' ? `(${p.status})` : ''}: ${pathLabel(p)}`).join('; ')
  const plusB = st.paths.some(p => p.improvised) ? '' : ' | or the player\'s own plan (once)'
  return `NOW: "${st.title}"${st.critical ? '' : ' (optional)'} — ways: ${paths}${plusB}`
}

export function pathLabel(p: StepPath): string {
  switch (p.kind) {
    case 'check': return `${p.text} [${p.skill}, ${p.difficulty}]`
    case 'pay': return `${p.text} [pay ${p.cost}eb]`
    case 'item': return `${p.text} [needs ${p.item}]`
    case 'fight': return `${p.text} [fight ${p.count}× ${p.enemy}]`
    case 'go': return `${p.text} [go there]`
  }
}
