import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { parsePastedTable } from '~~/engine/content/import'

const Body = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/).max(80),
  name: z.string().min(1).max(120),
  roll: z.string().regex(/^\d*d\d+$/),
  category: z.string().max(40).optional(),
  text: z.string().min(1).max(50_000),
  /** when the GM should roll it (plain words) and words in your actions that roll it */
  when: z.string().max(200).optional(),
  triggers: z.string().max(400).optional(),
  dryRun: z.boolean().default(false),
})

/** Save a pasted table into content/private/homebrew (never committed, never baked into the image). */
export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, Body.parse)
  const { table, errors } = parsePastedTable(body)
  if (!table) return { ok: false, errors }
  if (body.when?.trim()) {
    const triggers = (body.triggers ?? '').split(',').map(t => t.trim().toLowerCase()).filter(t => t.length >= 3).slice(0, 12)
    Object.assign(table, { use: { when: body.when.trim(), ...(triggers.length ? { triggers } : {}) } })
  }
  if (body.dryRun) return { ok: true, table }

  const dir = join(resolve(useRuntimeConfig().contentDir), 'private', 'homebrew')
  mkdirSync(join(dir, 'tables'), { recursive: true })
  if (!existsSync(join(dir, 'pack.yaml'))) {
    writeFileSync(join(dir, 'pack.yaml'), stringify({ id: 'homebrew', name: 'Homebrew (your own tables)', priority: 5 }))
  }
  writeFileSync(join(dir, 'tables', `${table.id}.yaml`), stringify({ tables: [table] }))
  const content = useContent(true)
  return { ok: true, table, contentErrors: content.errors }
})
