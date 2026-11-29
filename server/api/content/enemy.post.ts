import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { loadContent } from '~~/engine/content/load-node'
import { NpcTemplateSchema } from '~~/engine/content/schema'
import { setRules } from '~~/engine/rules'
import { fightStats } from '~~/engine/sim/balance'

const Body = z.object({ template: z.unknown(), dryRun: z.boolean().default(true), balance: z.boolean().default(false), overwrite: z.boolean().default(false) })

/** Check, preview and save an enemy you typed or pasted. Saved privately (content/private/homebrew/npcs). */
export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, Body.parse)
  const r = NpcTemplateSchema.safeParse(body.template)
  if (!r.success) return { ok: false, errors: r.error.issues.map(i => `${i.path.join('.') || 'enemy'}: ${i.message}`) }
  const t = r.data
  const content = useContent()
  const clash = content.npcs.get(t.id)
  const warnings: string[] = []
  if (clash && clash.pack !== 'homebrew') warnings.push(`"${t.id}" is also a ${clash.pack} enemy: yours would replace it in your games`)
  if (clash?.pack === 'homebrew' && !body.overwrite && !body.dryRun) return { ok: false, errors: [`You already saved an enemy "${t.id}": tick overwrite to replace it`] }

  let balance: { label: string, win: number, died: number, rounds: number }[] | undefined
  if (body.balance) {
    const trial = loadContent(resolve(useRuntimeConfig().contentDir))
    const pack = trial.addPack({ id: 'enemy-trial', name: 'trial', priority: 1000 }, 'trial')!
    trial.addFile(pack, { npcs: [t] }, 'trial')
    try {
      balance = [1, 2, 3].map((count) => {
        const s = fightStats({ label: `${count} × ${t.name}`, foes: [{ template: t.id, count }] }, 60, trial)
        return { label: `${count} × ${t.name}`, win: s.win, died: s.died, rounds: s.avgRounds }
      })
    }
    finally { setRules(useContent().rules) }
  }
  if (body.dryRun) return { ok: true, template: t, warnings, balance }

  const dir = join(resolve(useRuntimeConfig().contentDir), 'private', 'homebrew')
  mkdirSync(join(dir, 'npcs'), { recursive: true })
  if (!existsSync(join(dir, 'pack.yaml'))) writeFileSync(join(dir, 'pack.yaml'), stringify({ id: 'homebrew', name: 'Homebrew (your own content)', priority: 5 }))
  writeFileSync(join(dir, 'npcs', `${t.id}.yaml`), `# Your enemy (private, never committed). Edit in the app: Compendium → Import → Enemy.\n${stringify({ npcs: [t] })}`)
  const after = useContent(true)
  return { ok: true, template: t, warnings, balance, contentErrors: after.errors.filter(e => e.includes(t.id)) }
})
