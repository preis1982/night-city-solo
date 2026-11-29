import { ARCHETYPES, LayoutSpecSchema, PERSON_SPOTS, PLACEMENTS, SIDES, type LayoutSpec } from '~~/engine/mapbuild'
import type { GameState } from '~~/engine/types'
import { assemble, recordContext, scenePresence } from './context'

// The GM describes a place in words; the engine (engine/mapbuild.ts) builds the grid in layers and saves it on the place.

/** Who should be drawn: people in the scene plus anyone fighting. */
export function presentNpcs(state: GameState) {
  const { present } = scenePresence(state)
  return present.filter(n => n.status === 'active' || n.status === 'down')
}

function schema(ids: string[]) {
  const str = (extra: object = {}) => ({ type: 'string', ...extra })
  return {
    type: 'object',
    properties: {
      archetype: str({ enum: [...ARCHETYPES] }),
      size: str({ enum: ['small', 'medium', 'large'] }),
      enclosure: str({ enum: ['indoors', 'partly', 'open'] }),
      exits: {
        type: 'array', minItems: 1, maxItems: 3,
        items: { type: 'object', properties: { side: str({ enum: [...SIDES] }), kind: str({ enum: ['door', 'gap', 'stairs', 'loading'] }), label: str() }, required: ['side', 'kind', 'label'] },
      },
      entry: { type: 'integer', minimum: 0, maximum: 2 },
      props: {
        type: 'array', minItems: 3, maxItems: 10,
        items: {
          type: 'object',
          properties: { kind: str({ enum: ['cover', 'obstacle', 'hazard'] }), size: str({ enum: ['small', 'long', 'big'] }), place: str({ enum: [...PLACEMENTS] }), label: str() },
          required: ['kind', 'size', 'place', 'label'],
        },
      },
      people: {
        type: 'array', maxItems: Math.max(1, ids.length),
        items: { type: 'object', properties: { id: str({ enum: ids.length ? ids : ['none'] }), spot: str({ enum: [...PERSON_SPOTS] }) }, required: ['id', 'spot'] },
      },
    },
    required: ['archetype', 'size', 'enclosure', 'exits', 'entry', 'props', 'people'],
  }
}

const SYSTEM = `You describe a place for a top-down tactical map in a cyberpunk tabletop game. You do NOT draw coordinates: a builder lays it out from your description.
- archetype: the closest kind of place. size: small (a room, a narrow alley), medium (a bar, a yard), large (a warehouse floor, a plaza).
- enclosure: indoors (walls all round), partly (some walls, e.g. a yard or an alley), open (a street or rooftop with no walls).
- exits: the ways in and out, on which side (north is the back, south is the front). entry = the index of the exit the player came in through.
- props: the physical things that matter in a fight or a sneak, 3-8 of them:
  cover = waist-high things to hide behind (crates, counters, cars, barrels, low walls); obstacle = big solid things that block sight (pillars, machinery, shipping containers, vending walls); hazard = dangerous ground (fire, live cables, a flooded floor). Hazards are OPTIONAL and usually absent: include one only if the place clearly has one; most places have none.
  size: small (one crate), long (a counter, a row of barrels), big (a car, a container stack). place: where it sits.
  Give each a short label as it appears in the story.
- people: where each listed person is right now. Hostiles usually behind-cover; a bartender behind the counter is "back".
Base everything on the place description and on what the story has established; don't contradict it.`

export async function describePlace(id: string, state: GameState, recentNarration: string): Promise<LayoutSpec> {
  const scene = state.scene
  const here = state.locations.find(l => l.id === (scene?.locationId ?? state.locationId))
  const people = presentNpcs(state)
  const built = assemble('planner', SYSTEM, [
    { key: 'place', priority: 10, required: true, text: `PLACE: ${here ? `${here.name} (${here.district}) — ${here.description}${here.notes.length ? `\nKnown about it: ${here.notes.slice(-4).join('; ')}` : ''}` : 'unspecified'}` },
    { key: 'scene', priority: 9, required: true, text: `SCENE: ${scene?.title ?? '?'} — ${scene?.intent ?? ''}` },
    { key: 'people', priority: 9, required: true, text: `PEOPLE TO PLACE: ${people.map(n => `${n.id} = ${n.name}${n.role ? ` (${n.role})` : ''}${n.hostile ? ', hostile' : ''}`).join('; ') || 'nobody but the player'}` },
    { key: 'story', priority: 7, text: recentNarration ? `WHAT THE STORY SAYS (keep it consistent):\n${recentNarration.slice(-1200)}` : '' },
  ], 1800)
  const out = await ollamaChat(built.messages, { format: schema(people.map(n => n.id)), temperature: 0.6 })
  recordContext(id, { ...built.report, call: 'planner' }, out)
  let raw: unknown
  try { raw = JSON.parse(out.text) }
  catch { throw createError({ statusCode: 502, statusMessage: 'The GM returned a malformed place description; try again' }) }
  const spec = LayoutSpecSchema.parse(raw)
  return { ...spec, people: spec.people.filter(p => people.some(n => n.id === p.id)) }
}

export type MapMode = 'auto' | 'reseed' | 'resketch'

/**
 * auto: reuse the place's saved map if it has one, else sketch + build (saved on the place).
 * reseed: same description, new random layout (instant, no LLM).
 * resketch: ask the GM to describe the place again.
 */
export async function drawSceneMap(id: string, mode: MapMode = 'auto') {
  const { state } = getCampaign(id)
  if (!state.scene) throw createError({ statusCode: 400, statusMessage: 'Open a scene first' })
  const place = state.locations.find(l => l.id === (state.scene!.locationId ?? state.locationId))
  if (mode === 'auto' && place?.mapLayout) return applyAction(id, { type: 'map.reuse' })
  if (mode === 'reseed' && place?.mapSpec) return applyAction(id, { type: 'map.build', spec: place.mapSpec })
  const narration = getLog(id, Math.max(0, state.turn - 6)).flatMap(t => t.narration).slice(-2).join('\n')
  const spec = await describePlace(id, state, narration)
  return applyAction(id, { type: 'map.build', spec })
}
