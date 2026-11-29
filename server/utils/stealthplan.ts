import { InfiltrationInputSchema, type InfiltrationInput } from '~~/engine/stealth'
import type { GameState } from '~~/engine/types'
import { assemble, recordContext } from './context'

// The GM turns a place + an objective into an infiltration plan; the engine runs it (engine/stealth.ts).

const SCHEMA = {
  type: 'object',
  properties: {
    objective: { type: 'string', description: 'what the character must achieve, concretely (steal X, plant Y, reach Z)' },
    security: { type: 'string', enum: ['lax', 'standard', 'tight', 'fortress'] },
    stages: {
      type: 'array', minItems: 2, maxItems: 4,
      items: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' } }, required: ['title', 'description'] },
    },
    guards: { type: 'integer', minimum: 0, maximum: 5 },
    cameras: { type: 'boolean' },
    guard_kind: { type: 'string', enum: ['corp-security', 'gang-enforcer', 'street-punk', 'dirty-cop'] },
  },
  required: ['objective', 'security', 'stages', 'guards', 'cameras', 'guard_kind'],
}

const SYSTEM = `You plan a stealth infiltration for a cyberpunk tabletop game. Output JSON.
- objective: one concrete goal inside this place.
- security: lax (a dive, a squat), standard (a shop, a gang den), tight (a corp office, a clinic vault), fortress (a corp tower floor, a military site).
- stages: 2-4 obstacles in order from the way in to the objective, each a short title and one sentence (e.g. "The loading bay": "Two workers on a smoke break by the shutter").
- guards: how many people are watching (0-5); cameras: whether there are cameras; guard_kind: who they are.
Base it on the place and the story so far; keep it grounded and playable.`

export async function planInfiltration(id: string, state: GameState, objective?: string): Promise<InfiltrationInput> {
  const place = state.locations.find(l => l.id === (state.scene?.locationId ?? state.locationId))
  const built = assemble('planner', SYSTEM, [
    { key: 'place', priority: 10, required: true, text: `PLACE: ${place ? `${place.name} (${place.district}) — ${place.description}` : 'unspecified'}` },
    { key: 'scene', priority: 9, required: true, text: `SCENE: ${state.scene?.title ?? '?'} — ${state.scene?.intent ?? ''}` },
    { key: 'objective', priority: 10, required: true, text: objective ? `THE PLAYER WANTS: ${objective}` : 'Pick an objective that fits the scene.' },
    { key: 'story', priority: 6, text: state.scene?.digest ? `SO FAR: ${state.scene.digest}` : '' },
  ], 1500)
  const out = await ollamaChat(built.messages, { format: SCHEMA, temperature: 0.7 })
  recordContext(id, { ...built.report, call: 'planner' }, out)
  let raw: Record<string, unknown>
  try { raw = JSON.parse(out.text) }
  catch { throw createError({ statusCode: 502, statusMessage: 'The GM returned a malformed infiltration plan; try again' }) }
  return InfiltrationInputSchema.parse({ ...raw, guardTemplate: raw.guard_kind })
}

/** Plan (LLM), make sure there's a map, then start the infiltration. */
export async function startInfiltration(id: string, objective?: string) {
  let { state } = getCampaign(id)
  if (!state.scene) throw createError({ statusCode: 400, statusMessage: 'Open a scene first' })
  if (!state.scene.map) {
    try { state = (await drawSceneMap(id, 'auto')).state }
    catch { /* stealth works without a map too */ }
  }
  const plan = await planInfiltration(id, state, objective)
  return applyAction(id, { type: 'stealth.start', plan })
}
