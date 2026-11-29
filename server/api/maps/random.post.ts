import { z } from 'zod'
import { ARCHETYPES, LayoutSpecSchema, PERSON_SPOTS, PLACEMENTS, SIDES } from '~~/engine/mapbuild'

// Map lab: the GM invents a place and a scene; the client builds the layout (engine/mapbuild.ts) so reshuffles are instant.

const Body = z.object({ hint: z.string().max(300).default('') })

const str = (extra: object = {}) => ({ type: 'string', ...extra })
const SCHEMA = {
  type: 'object',
  properties: {
    name: str({ description: 'an original name for the place' }),
    district: str(),
    description: str({ description: 'one sentence: what the place looks like' }),
    scene: str({ description: '2-3 sentences: what is happening here right now, a situation the player walks into' }),
    archetype: str({ enum: [...ARCHETYPES] }),
    size: str({ enum: ['small', 'medium', 'large'] }),
    enclosure: str({ enum: ['indoors', 'partly', 'open'] }),
    exits: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { side: str({ enum: [...SIDES] }), kind: str({ enum: ['door', 'gap', 'stairs', 'loading'] }), label: str() }, required: ['side', 'kind', 'label'] } },
    entry: { type: 'integer', minimum: 0, maximum: 2 },
    props: { type: 'array', minItems: 3, maxItems: 9, items: { type: 'object', properties: { kind: str({ enum: ['cover', 'obstacle', 'hazard'] }), size: str({ enum: ['small', 'long', 'big'] }), place: str({ enum: [...PLACEMENTS] }), label: str() }, required: ['kind', 'size', 'place', 'label'] } },
    people: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'object', properties: { name: str(), role: str(), hostile: { type: 'boolean' }, spot: str({ enum: [...PERSON_SPOTS] }) }, required: ['name', 'role', 'hostile', 'spot'] } },
  },
  required: ['name', 'district', 'description', 'scene', 'archetype', 'size', 'enclosure', 'exits', 'entry', 'props', 'people'],
}

const SYSTEM = `You invent one location and the situation unfolding in it, for a gritty cyberpunk tabletop game set in a sprawling city in the 2040s.
Use ORIGINAL names (no places or people from existing games, books or films). Make it specific and playable: something is about to happen, and the layout matters for a fight or a sneak.
Describe the layout in words only: archetype, size, enclosure, exits (north is the back, south is the front), and 3-8 props:
cover = waist-high things to hide behind; obstacle = big solid things that block sight; hazard = dangerous ground (fire, live cables, a flooded floor). Hazards are OPTIONAL and usually absent: include one only if the place clearly has one; most places have none. Each with a size, a placement and a short label.
People: 1-5 named people, their role, whether they're hostile to a newcomer, and where they are.`

export default defineEventHandler(async (event) => {
  const { hint } = await readValidatedBody(event, b => Body.parse(b ?? {}))
  const out = await ollamaChat([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: hint ? `The player asks for: ${hint}` : 'Surprise me: pick any kind of place in the city.' },
  ], { format: SCHEMA, temperature: 1.0 })
  let raw: Record<string, unknown>
  try { raw = JSON.parse(out.text) }
  catch { throw createError({ statusCode: 502, statusMessage: 'The GM returned malformed JSON; try again' }) }
  const people = (Array.isArray(raw.people) ? raw.people : []).slice(0, 5).map((p: any, i: number) => ({
    id: `p${i + 1}`, name: String(p?.name ?? `Stranger ${i + 1}`).slice(0, 40), role: String(p?.role ?? '').slice(0, 40), hostile: !!p?.hostile, spot: p?.spot,
  }))
  const spec = LayoutSpecSchema.parse({ ...raw, people: people.map(p => ({ id: p.id, spot: p.spot })) })
  return {
    place: { name: String(raw.name ?? 'Somewhere').slice(0, 60), district: String(raw.district ?? '').slice(0, 40), description: String(raw.description ?? '').slice(0, 300) },
    scene: String(raw.scene ?? '').slice(0, 600),
    people: people.map(({ spot: _s, ...p }) => p),
    spec,
    ms: out.ms,
  }
})
