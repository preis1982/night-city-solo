import { z } from 'zod'
import { ATTITUDES, type PlayerCharacter } from '~~/engine/types'
import { WorldInputSchema, type WorldInput } from '~~/engine/world'

// Two-step world generation for a small local model:
//   1) premise, factions, locations, people, big bad
//   2) main plot + side threads + opening scene, constrained to reference only what step 1 created.

const str = (extra: object = {}) => ({ type: 'string', ...extra })
const arr = (items: object, min: number, max: number) => ({ type: 'array', items, minItems: min, maxItems: max })
const keyPattern = { pattern: '^[a-z][a-z0-9-]{1,20}$' }

const STYLE = `Setting: a gritty cyberpunk city in the 2040s, a few years after a devastating corporate war. Street-level stories: fixers, gangs, ripperdocs, corp agents, nomads, netrunners, cops on the take.
Invent ORIGINAL names for every person, gang, corporation and venue (no names from existing games, books or films). Districts can be generic (docks, old downtown, combat zone, corporate plaza, suburbs, badlands).
Keep everything concrete and playable: each person wants something, each place is somewhere a scene can happen.`

function step1Schema() {
  return {
    type: 'object',
    properties: {
      premise: str({ description: 'YOUR OWN 2-3 full sentences describing the situation: who did what to whom, what is at stake, why it is dangerous. Not a list of keywords.' }),
      tone: str(),
      factions: arr({
        type: 'object',
        properties: { key: str(keyPattern), name: str(), kind: str({ enum: ['gang', 'corp', 'cops', 'nomads', 'cult', 'fixers', 'media', 'other'] }), goal: str(), attitude: str({ enum: ATTITUDES }), secret: str() },
        required: ['key', 'name', 'kind', 'goal', 'attitude', 'secret'],
      }, 2, 3),
      locations: arr({
        type: 'object',
        properties: { key: str(keyPattern), name: str(), district: str(), description: str() },
        required: ['key', 'name', 'district', 'description'],
      }, 4, 6),
      npcs: arr({
        type: 'object',
        properties: {
          key: str(keyPattern), name: str(), role: str({ description: 'their JOB in the city (fixer, bartender, ripperdoc, corp exec, gang lieutenant, cop…), never their plot role' }), description: str({ description: 'one vivid physical/behavioural detail' }),
          plotRole: str({ enum: ['key', 'big-bad', 'contact', 'minor'] }), faction: str({ description: 'faction key or empty' }), location: str({ description: 'location key where they can usually be found' }),
          attitude: str({ enum: ATTITUDES }), secret: str({ description: 'something the player does not know yet' }),
        },
        required: ['key', 'name', 'role', 'description', 'plotRole', 'faction', 'location', 'attitude', 'secret'],
      }, 4, 6),
      bigBad: { type: 'object', properties: { kind: str({ enum: ['npc', 'faction'] }), key: str() }, required: ['kind', 'key'] },
    },
    required: ['premise', 'tone', 'factions', 'locations', 'npcs', 'bigBad'],
  }
}

type Step1 = Pick<WorldInput, 'premise' | 'tone' | 'factions' | 'locations' | 'npcs' | 'bigBad'>

function step2Schema(s1: Step1) {
  const npcKeys = s1.npcs.map(n => n.key)
  const locKeys = s1.locations.map(l => l.key)
  const facKeys = s1.factions.map(f => f.key)
  const keys = (list: string[], max: number) => arr(str({ enum: list }), 0, max)
  return {
    type: 'object',
    properties: {
      plot: {
        type: 'object',
        properties: {
          title: str(), summary: str(), goal: str({ description: 'what ending the main plot looks like' }),
          stages: arr({
            type: 'object',
            properties: { title: str({ description: 'short beat name' }), what_happens: str({ description: 'one or two sentences' }) },
            required: ['title', 'what_happens'],
          }, 3, 4),
          npcs: keys(npcKeys, 4), locations: keys(locKeys, 4), factions: keys(facKeys, 3),
        },
        required: ['title', 'summary', 'goal', 'stages', 'npcs', 'locations', 'factions'],
      },
      sideThreads: arr({
        type: 'object',
        properties: {
          title: str(), summary: str(), goal: str({ description: 'concrete: what to do and where' }), reward: str(),
          plotLink: str({ description: 'how this side job secretly connects to the main plot' }),
          giver: str({ enum: npcKeys }), npcs: keys(npcKeys, 3), locations: keys(locKeys, 2), factions: keys(facKeys, 2),
        },
        required: ['title', 'summary', 'goal', 'reward', 'plotLink', 'giver', 'npcs', 'locations', 'factions'],
      }, 2, 3),
      opening: {
        type: 'object',
        properties: { title: str(), intent: str({ description: "the CHARACTER's immediate goal, written in-world, e.g. 'Find out why Moss called me in at 3am'. No GM instructions." }), location: str({ enum: locKeys }) },
        required: ['title', 'intent', 'location'],
      },
    },
    required: ['plot', 'sideThreads', 'opening'],
  }
}

async function jsonCall<T>(system: string, user: string, format: Record<string, unknown>): Promise<T> {
  const out = await ollamaChat([{ role: 'system', content: system }, { role: 'user', content: user }], { format, temperature: 0.9 })
  try { return JSON.parse(out.text) as T }
  catch { throw createError({ statusCode: 502, statusMessage: 'The GM returned malformed JSON while building the world; try again' }) }
}

export async function generateWorld(pc: PlayerCharacter, pitch: string): Promise<{ world: WorldInput, warnings: string[], dead: string[] }> {
  const past = pc.lifepath?.length ? ` Their past: ${pc.lifepath.map(e => `${e.label.toLowerCase()}: ${e.text}`).join('; ')}. Weave one or two of these people or the goal into the plot or a side thread (use the same names; don't add them as new NPCs).` : ''
  const who = `The player character: ${pc.name}, a ${pc.role}.${past}`
  const s1 = await jsonCall<Step1>(
    `You are a game master designing a new solo campaign. ${STYLE}
Create the cast and map. Do NOT include the player character in the npcs list. Everyone in the npcs list is alive and can be met (mention dead people only in the premise or secrets). Exactly one big bad (an npc with plotRole "big-bad", or a faction) who stays mostly in the shadows. Include 1-2 "key" npcs who drive the plot, and 1-2 "contact" npcs who give work (a fixer is a good choice). Most npcs should belong to a faction or a location.
Use short lowercase keys (e.g. "vex", "rust-docks") so later steps can reference them.`,
    `${who}\n${pitch ? `The player's pitch: ${pitch}` : 'No pitch given: surprise them.'}\nDesign the cast and map.`,
    step1Schema(),
  )
  type Step2 = Omit<Pick<WorldInput, 'plot' | 'sideThreads' | 'opening'>, 'plot'> & { plot: Omit<WorldInput['plot'], 'stages'> & { stages: { title: string, what_happens: string }[] } }
  const s2raw = await jsonCall<Step2>(
    `You are a game master designing a new solo campaign. ${STYLE}
Now write the story. The main plot has 3-4 stages that build toward confronting the big bad. Side threads are standalone gigs or favours that are worth doing on their own, but each one secretly connects to the main plot (plotLink).
The opening scene drops the player character into a situation tied to one side thread or the main plot, at a specific location, with a clear immediate goal.
Only reference people, places and factions by the keys given.`,
    `${who}\nPREMISE: ${s1.premise} (tone: ${s1.tone})
BIG BAD: ${s1.bigBad.kind} ${s1.bigBad.key}
FACTIONS:\n${s1.factions.map(f => `- ${f.key}: ${f.name} (${f.kind}) wants ${f.goal}`).join('\n')}
PEOPLE:\n${s1.npcs.map(n => `- ${n.key}: ${n.name}, ${n.role} [${n.plotRole}]${n.faction ? `, ${n.faction}` : ''}, at ${n.location}. Secret: ${n.secret}`).join('\n')}
PLACES:\n${s1.locations.map(l => `- ${l.key}: ${l.name} (${l.district}) — ${l.description}`).join('\n')}
Write the plot, side threads and opening scene.`,
    step2Schema(s1),
  )

  const s2 = { ...s2raw, plot: { ...s2raw.plot, stages: s2raw.plot.stages.map(st => `${st.title.replace(/^stage\s*\d+\s*[:.-]\s*/i, '')}: ${st.what_happens}`) } }
  // normalise: empty strings → undefined refs; contacts and the opening location's regulars are known up front
  const warnings: string[] = []
  const JUNK_ROLES = /^(npc|player|pc|key|key-npc|contact|minor|big-?bad|villain|dead|deceased|none|unknown)$/i
  const isBigBadKey = (k: string) => s1.bigBad.kind === 'npc' && s1.bigBad.key === k
  const npcs = s1.npcs
    // the model sometimes lists the player character as an NPC
    .filter(n => n.name.trim().toLowerCase() !== pc.name.trim().toLowerCase() && !/^(player|pc)$/i.test(n.role.trim()))
    .map(n => ({
      ...n,
      role: JUNK_ROLES.test(n.role.trim()) ? '' : n.role,
      faction: n.faction && s1.factions.some(f => f.key === n.faction) ? n.faction : undefined,
      location: n.location && s1.locations.some(l => l.key === n.location) ? n.location : undefined,
      dead: /^(dead|deceased)$/i.test(n.role.trim()),
      known: !isBigBadKey(n.key) && n.plotRole !== 'big-bad' && !/^(dead|deceased)$/i.test(n.role.trim())
        && (n.plotRole === 'contact' || n.location === s2.opening.location),
    }))
  const factions = s1.factions.map(f => ({ ...f, known: f.key !== (s1.bigBad.kind === 'faction' ? s1.bigBad.key : ''), leader: undefined }))
  const sideThreads = s2.sideThreads.map((t, i) => ({ ...t, known: i === 0 || npcs.find(n => n.key === t.giver)?.known === true }))
  let bigBad = s1.bigBad
  const exists = bigBad.kind === 'npc' ? npcs.some(n => n.key === bigBad.key) : factions.some(f => f.key === bigBad.key)
  if (!exists) {
    const fallback = npcs.find(n => n.plotRole === 'big-bad') ?? npcs.find(n => n.plotRole === 'key')
    if (!fallback) throw createError({ statusCode: 502, statusMessage: 'The generated world has no usable big bad; try again' })
    warnings.push(`big bad "${bigBad.key}" not found; using ${fallback.name}`)
    bigBad = { kind: 'npc', key: fallback.key }
  }

  // the opening goal should be one in-world sentence, not a paragraph of narration
  const firstSentence = (t: string) => (t.match(/^.{20,220}?[.!?](\s|$)/)?.[0] ?? t.slice(0, 220)).trim()
  // the 9B model sometimes writes GM instructions here ("Drop the player into…"); fall back to an in-world goal
  const meta = /\b(player|the gm|game master|scene|drop (them|the)|start the game|introduce)\b/i
  const side0 = s2.sideThreads[0]
  const intent = meta.test(s2.opening.intent)
    ? (side0 && s1.npcs.find(n => n.key === side0.giver) ? `Hear ${s1.npcs.find(n => n.key === side0.giver)!.name} out about ${side0.title.toLowerCase()}` : firstSentence(s2.plot.goal))
    : firstSentence(s2.opening.intent)
  const opening = { ...s2.opening, intent }
  const dead = npcs.filter(n => n.dead).map(n => n.key)
  const parsed = WorldInputSchema.safeParse({ ...s1, npcs: npcs.map(({ dead: _d, ...n }) => n), factions, bigBad, ...s2, opening, sideThreads })
  if (!parsed.success) {
    throw createError({ statusCode: 502, statusMessage: `Generated world failed validation: ${parsed.error.issues.slice(0, 3).map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}` })
  }
  return { world: parsed.data, warnings, dead }
}

export const PitchSchema = z.object({ pitch: z.string().max(600).default('') })
