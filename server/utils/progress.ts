import type { Action } from '~~/engine/dispatch'

// What the server is doing for a campaign right now, so the app can show it ("rolling on Street Scene Detail")
// and recover if the phone dropped the request while the turn kept going.

export interface Progress {
  /** id of this run; the client sends it so it can tell its own turn from an older one */
  run: number
  stage: 'reading' | 'rolling' | 'map' | 'planning' | 'narrating' | 'recording' | 'done' | 'failed'
  detail: string
  /** everything done so far this turn, in order */
  steps: string[]
  startedAt: number
  at: number
  doneAt?: number
  error?: string
  /** the campaign turn when the run started (the client reloads the log from here when it recovers) */
  fromTurn: number
}

const runs = new Map<string, Progress>()
let counter = 0

export function startProgress(id: string, fromTurn: number, detail = 'the GM is reading what you did'): number {
  const run = ++counter
  runs.set(id, { run, stage: 'reading', detail, steps: [], startedAt: Date.now(), at: Date.now(), fromTurn })
  return run
}

export function setProgress(id: string, stage: Progress['stage'], detail: string) {
  const p = runs.get(id)
  if (!p || p.doneAt) return
  if (p.detail && p.stage !== 'reading') p.steps.push(p.detail)
  p.stage = stage
  p.detail = detail
  p.at = Date.now()
}

export function finishProgress(id: string, error?: string) {
  const p = runs.get(id)
  if (!p || p.doneAt) return
  if (p.detail) p.steps.push(p.detail)
  p.stage = error ? 'failed' : 'done'
  p.detail = error ? `something went wrong: ${error}` : 'done'
  p.error = error
  p.doneAt = Date.now()
}

export const getProgress = (id: string) => runs.get(id) ?? null

/** A short, player-facing description of what an action is about to do. */
export function describeAction(a: Action, content = useContent()): string {
  switch (a.type) {
    case 'table.roll': return `rolling on ${content.table(a.tableId)?.name ?? a.tableId}`
    case 'check': return `rolling a ${a.skill} check`
    case 'oracle.ask': return `asking the oracle: ${a.question || 'yes or no?'}`
    case 'npc.spawn': return `bringing in ${a.count ?? 1}× ${content.npc(a.template)?.name ?? a.template}`
    case 'combat.start': return 'a fight breaks out: rolling initiative'
    case 'combat.attack': return 'rolling your attack, then the enemies act'
    case 'combat.move': return 'moving, then the enemies act'
    case 'combat.cover': return 'diving into cover, then the enemies act'
    case 'combat.autofire': case 'combat.suppress': return 'spraying fire, then the enemies act'
    case 'combat.throw': return 'throwing a grenade'
    case 'combat.reload': return 'reloading'
    case 'thread.attempt': case 'thread.improvise': return 'working the thread'
    case 'location.enter': return 'on the move'
    case 'item.buy': return 'buying'
    case 'item.use': return 'using an item'
    case 'gig.board': return 'checking the gig board'
    case 'netrun.start': case 'netrun.act': return 'in the Net'
    case 'rest': return 'time passes'
    default: return a.type.startsWith('stealth.') ? 'sneaking: the guards move' : a.type.startsWith('heal.') ? 'patching up' : a.type.replace('.', ': ')
  }
}
