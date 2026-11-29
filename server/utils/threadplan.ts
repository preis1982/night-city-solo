import type { Action } from '~~/engine/dispatch'
import { COMMON_SKILLS } from '~~/engine/skills'
import { MAX_PATHS, MAX_STEPS, PATH_KINDS } from '~~/engine/threads'
import { DIFFICULTY_DV, type GameState, type Thread } from '~~/engine/types'
import { assemble, recordContext } from './context'

// Turns a thread (a job, a lead, the main plot) into ordered steps with several ways through each.
// The engine validates everything; this call only proposes. Runs in the background.

const running = new Set<string>()

function schema(state: GameState, content: ReturnType<typeof useContent>, t: Thread) {
  const str = (extra: object = {}) => ({ type: 'string', ...extra })
  const skills = [...new Set([...state.pc.skills.map(s => s.name), ...Object.keys(COMMON_SKILLS)])]
  const steps = t.kind === 'main' && t.stages?.length ? t.stages.length : undefined
  return {
    type: 'object',
    properties: {
      requirement: str({ description: 'one sentence: what finishes this thread' }),
      steps: {
        type: 'array', minItems: steps ?? 2, maxItems: steps ?? Math.min(4, MAX_STEPS),
        items: {
          type: 'object',
          properties: {
            title: str({ description: 'short, 3-8 words' }),
            critical: { type: 'boolean' },
            paths: {
              type: 'array', minItems: 2, maxItems: MAX_PATHS,
              items: {
                type: 'object',
                properties: {
                  text: str({ description: 'what the character does, 3-10 words' }),
                  kind: str({ enum: [...PATH_KINDS] }),
                  skill: str({ enum: skills }),
                  difficulty: str({ enum: Object.keys(DIFFICULTY_DV) }),
                  cost: { type: 'integer', minimum: 0, maximum: 5000 },
                  item: str(),
                  enemy: str({ enum: ['none', ...[...content.npcs.values()].map(n => n.item.id)] }),
                  count: { type: 'integer', minimum: 1, maximum: 4 },
                  place: str({ enum: ['none', ...state.locations.map(l => l.id)] }),
                },
                required: ['text', 'kind', 'skill', 'difficulty', 'cost', 'item', 'enemy', 'count', 'place'],
              },
            },
          },
          required: ['title', 'critical', 'paths'],
        },
      },
      fallout: { type: 'object', properties: { title: str(), summary: str(), goal: str() }, required: ['title', 'summary', 'goal'] },
      deadline_days: { type: 'integer', minimum: 0, maximum: 30 },
    },
    required: ['requirement', 'steps', 'fallout', 'deadline_days'],
  }
}

const SYSTEM = `You design how a solo cyberpunk tabletop thread can be completed, for a game engine. Output JSON.
Break the thread into 2-4 ordered STEPS (concrete obstacles: find someone, get inside, get the thing, get out, deliver).
Give EVERY step 2-3 different PATHS, so the player can choose their style:
- kind "check": a skill check (talk, lie, sneak, hack, climb, search, threaten). Pick the skill that fits and a difficulty (everyday 13, difficult 15, professional 17, heroic 21). Most are difficult or professional.
- kind "pay": bribe or buy your way through; set cost in eddies (50-1500).
- kind "item": hand over or use a specific thing the character could have or get (a keycard, a data chip); set item.
- kind "fight": shoot your way through; set enemy (a template) and count (1-3).
- kind "go": simply getting to a known place completes it; set place.
At least one path per step must be non-violent. Mix social, stealthy, technical and violent options. Unused fields: skill any, difficulty "difficult", cost 0, item "", enemy "none", count 1, place "none".
critical=true for every step that must happen; critical=false ONLY for a side step that merely makes things easier (most threads have none).
fallout: what happens if this thread hits a dead end (a new problem it causes), as a short new thread title, summary and goal.
deadline_days: 0 unless the thread is clearly urgent (then 2-10).
Stay consistent with the thread's people, places and facts. Never resolve the thread in the steps' titles.`

function threadText(state: GameState, t: Thread) {
  const name = (id?: string) => state.npcs.find(n => n.id === id)?.name
  const places = state.locations.map(l => `${l.id}=${l.name}${l.district ? ` (${l.district})` : ''}`).join('; ')
  return [
    `THREAD: "${t.title}" (${t.kind === 'main' ? 'MAIN PLOT' : 'side'})`,
    t.summary ? `SUMMARY: ${t.summary}` : '',
    t.goal ? `GOAL: ${t.goal}` : '',
    t.kind === 'main' && t.stages?.length ? `STEPS MUST BE EXACTLY THESE BEATS, IN ORDER:\n${t.stages.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '',
    t.giverId ? `GIVEN BY: ${name(t.giverId)}` : '',
    t.npcIds?.length ? `PEOPLE: ${t.npcIds.map(name).filter(Boolean).join(', ')}` : '',
    `KNOWN PLACES: ${places || 'none'}`,
    t.notes.length ? `SO FAR: ${t.notes.slice(-3).join('; ')}` : '',
    `CHARACTER: ${state.pc.name}, ${state.pc.role}; best skills: ${[...state.pc.skills].sort((a, b) => b.level - a.level).slice(0, 8).map(s => s.name).join(', ')}; ${state.pc.eddies ?? 0}eb`,
  ].filter(Boolean).join('\n')
}

interface Raw { requirement?: string, steps?: { title: string, critical?: boolean, paths?: Record<string, unknown>[] }[], fallout?: { title?: string, summary?: string, goal?: string }, deadline_days?: number }

const URGENT = /\b(tonight|tomorrow|before (dawn|morning|midnight|the|it|they)|hours?|deadline|urgent|quick(ly)?|asap|running out|days? left|by (dawn|morning|friday|the end))\b/i
/** The model puts a deadline on everything; only keep one when the thread itself sounds urgent, and never less than 3 days. */
function deadline(t: Thread, days?: number) {
  if (!days || days <= 0 || t.kind === 'main') return undefined
  if (!URGENT.test(`${t.title} ${t.summary ?? ''} ${t.goal ?? ''}`)) return undefined
  return Math.min(Math.max(days, 3), 30)
}

export function toPlanAction(t: Thread, o: Raw): Action {
  const steps = (o.steps ?? []).map(st => ({
    title: String(st.title ?? '').slice(0, 200) || 'Next step',
    critical: st.critical !== false,
    paths: (st.paths ?? []).map((p) => {
      const kind = String(p.kind)
      return {
        text: String(p.text ?? '').slice(0, 200) || kind,
        kind,
        skill: kind === 'check' ? String(p.skill ?? '') : undefined,
        difficulty: kind === 'check' ? String(p.difficulty ?? 'difficult') : undefined,
        cost: kind === 'pay' ? Math.max(1, Number(p.cost) || 100) : undefined,
        item: kind === 'item' ? String(p.item ?? '') || undefined : undefined,
        enemy: kind === 'fight' && p.enemy !== 'none' ? String(p.enemy) : undefined,
        count: kind === 'fight' ? Math.min(Math.max(Number(p.count) || 2, 1), 4) : undefined,
        locationId: kind === 'go' && p.place !== 'none' ? String(p.place) : undefined,
      }
    }).filter(p => p.kind !== 'item' || p.item).filter(p => p.kind !== 'fight' || p.enemy).filter(p => p.kind !== 'go' || p.locationId).slice(0, MAX_PATHS),
  })).filter(st => st.paths.length)
  const fallout = o.fallout?.title?.trim() && t.kind !== 'main' ? { title: o.fallout.title.trim().slice(0, 120), summary: (o.fallout.summary ?? '').slice(0, 400), goal: (o.fallout.goal ?? '').slice(0, 300) } : null
  return { type: 'thread.plan', id: t.id, plan: { requirement: (o.requirement ?? '').slice(0, 300), steps, fallout, deadlineDays: deadline(t, o.deadline_days) } } as Action
}

/** Plan one thread now (awaits the LLM). */
export async function planThread(id: string, threadId: string) {
  const content = useContent()
  const { state } = getCampaign(id)
  const t = state.threads.find(x => x.id === threadId)
  if (!t) throw createError({ statusCode: 404, statusMessage: `No thread ${threadId}` })
  if (t.status !== 'open') throw createError({ statusCode: 400, statusMessage: `"${t.title}" is ${t.status}` })
  const built = assemble('threadplan', SYSTEM, [{ key: 'thread', priority: 10, required: true, text: threadText(state, t) }])
  const out = await ollamaChat(built.messages, { format: schema(state, content, t), temperature: 0.5 })
  recordContext(id, built.report, out)
  const action = toPlanAction(t, JSON.parse(out.text) as Raw)
  return applyAction(id, action)
}

/** Background: give every open thread without steps its steps, one at a time. Never throws. */
export async function planOpenThreads(id: string) {
  if (running.has(id)) return
  running.add(id)
  try {
    for (let i = 0; i < 8; i++) {
      const t = getCampaign(id).state.threads.find(x => x.status === 'open' && !x.steps?.length && !x.planFailed)
      if (!t) break
      try { await planThread(id, t.id) }
      catch (e) {
        console.warn(`[threadplan] ${id}/${t.id}: ${(e as Error).message}`)
        applyAction(id, { type: 'thread.planFailed', id: t.id })
      }
    }
  }
  finally { running.delete(id) }
}
