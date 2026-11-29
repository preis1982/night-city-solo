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
  dryRun: z.boolean().default(false),
})

/** Save a pasted table into content/private/homebrew (never committed, never baked into the image). */
export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, Body.parse)
  const { table, errors } = parsePastedTable(body)
  if (!table) return { ok: false, errors }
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
