import { z } from 'zod'
import { parseStatBlock } from '~~/engine/content/import'
import { R } from '~~/engine/rules'

const STATS = ['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP']

/**
 * Read a pasted enemy stat block. Code first (instant, exact); if things are missing and you allow it,
 * your local model fills ONLY the missing fields from the same text. Nothing is saved here.
 */
export default defineEventHandler(async (event) => {
  const { text, useLlm } = await readValidatedBody(event, z.object({ text: z.string().min(5).max(8000), useLlm: z.boolean().default(false) }).parse)
  const skillNames = R().skills.list.map(s => s.name)
  const parsed = parseStatBlock(text, skillNames)
  let llmFilled: string[] = []
  if (useLlm && parsed.missing.length) {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        stats: { type: 'object', properties: Object.fromEntries(STATS.map(s => [s, { type: 'integer', minimum: 0, maximum: 20 }])) },
        hp: { type: 'integer', minimum: 1, maximum: 300 },
        armor_head: { type: 'integer', minimum: 0, maximum: 30 },
        armor_body: { type: 'integer', minimum: 0, maximum: 30 },
        skills: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', enum: skillNames }, value: { type: 'integer', minimum: 0, maximum: 30 } }, required: ['name', 'value'] } },
        weapons: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, damage: { type: 'string' }, rof: { type: 'integer', minimum: 1, maximum: 5 } }, required: ['name', 'damage', 'rof'] } },
      },
      required: ['name'],
    }
    try {
      const out = await ollamaChat([
        { role: 'system', content: 'Extract an enemy stat block into JSON. Copy numbers exactly as written; leave out anything that is not in the text. Damage like "3d6".' },
        { role: 'user', content: `STAT BLOCK:\n${text}\n\nOnly these are still needed: ${parsed.missing.join(', ')}` },
      ], { format: schema, temperature: 0 })
      const o = JSON.parse(out.text) as { name?: string, stats?: Record<string, number>, hp?: number, armor_head?: number, armor_body?: number, skills?: { name: string, value: number }[], weapons?: { name: string, damage: string, rof: number }[] }
      // only fill what the code couldn't read, and only values that actually appear in the text
      const inText = (n: number) => new RegExp(`\\b${n}\\b`).test(text)
      if (!parsed.name && o.name) { parsed.name = o.name.slice(0, 60); llmFilled.push('name') }
      for (const s of STATS) if (parsed.stats[s] === undefined && o.stats?.[s] !== undefined && inText(o.stats[s]!)) { parsed.stats[s] = o.stats[s]; llmFilled.push(s) }
      if (parsed.hp === undefined && o.hp && inText(o.hp)) { parsed.hp = o.hp; llmFilled.push('HP') }
      if (parsed.armor.body === undefined && o.armor_body !== undefined && inText(o.armor_body)) { parsed.armor.body = o.armor_body; parsed.armor.head ??= o.armor_head; llmFilled.push('armor') }
      if (!Object.keys(parsed.skills).length) for (const k of o.skills ?? []) if (inText(k.value)) parsed.skills[k.name] = k.value
      if (!parsed.weapons.length) for (const w of o.weapons ?? []) if (/^\d*d\d+([+-]\d+)?$/.test(w.damage)) parsed.weapons.push({ name: w.name.slice(0, 60), skill: 'Handgun', damage: w.damage, rof: w.rof })
      parsed.missing = parsed.missing.filter(m => !llmFilled.includes(m) && !(m === 'skills' && Object.keys(parsed.skills).length) && !(m === 'weapons' && parsed.weapons.length))
    }
    catch (e) { llmFilled = [`(model failed: ${(e as Error).message})`] }
  }
  return { parsed, llmFilled }
})
