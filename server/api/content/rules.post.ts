import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { loadContent } from '~~/engine/content/load-node'
import { checkFormulas, mergeRules, RulesSchema, setRules } from '~~/engine/rules'
import { fightStats, STANDARD_MATCHUPS } from '~~/engine/sim/balance'

const Body = z.object({
  /** only what differs from the house rules */
  overrides: z.record(z.string(), z.unknown()),
  dryRun: z.boolean().default(true),
  /** run a quick balance check with these rules (~5-10 s) */
  balance: z.boolean().default(false),
})

const file = () => join(resolve(useRuntimeConfig().contentDir), 'private', 'homebrew', 'rules.yaml')

/** Check (and optionally save) your rule overrides. Saved to content/private/homebrew/rules.yaml: opt-in, never committed. */
export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, Body.parse)
  const parsed = RulesSchema.safeParse(mergeRules({}, body.overrides))
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) }
  const bad = checkFormulas(parsed.data)
  if (bad.length) return { ok: false, errors: bad }

  let balance: { label: string, win: number, died: number, rounds: number }[] | undefined
  if (body.balance) {
    // play a handful of fights with these rules on a private copy of the content, then put the live rules back
    const trial = loadContent(resolve(useRuntimeConfig().contentDir))
    const pack = trial.addPack({ id: 'rules-trial', name: 'trial', priority: 1000 }, 'trial')!
    trial.addFile(pack, { rules: body.overrides }, 'trial')
    try {
      balance = ['1 street punk', '3 street punks', '2 corp security', 'lieutenant + 2 punks', 'chrome merc (miniboss)', 'cyberpsycho (boss)']
        .map(l => STANDARD_MATCHUPS.find(m => m.label === l)!)
        .map((m) => { const r = fightStats(m, 60, trial); return { label: m.label, win: r.win, died: r.died, rounds: r.avgRounds } })
    }
    finally { setRules(useContent().rules) }
  }
  if (body.dryRun) return { ok: true, rules: parsed.data, balance }

  const path = file()
  const dir = join(path, '..')
  mkdirSync(dir, { recursive: true })
  if (!existsSync(join(dir, 'pack.yaml'))) writeFileSync(join(dir, 'pack.yaml'), stringify({ id: 'homebrew', name: 'Homebrew (your own content)', priority: 5 }))
  if (Object.keys(body.overrides).length) writeFileSync(path, `# Your rule changes (only what differs from the house rules). Edit in the app: Compendium → Rules.\n${stringify({ rules: body.overrides })}`)
  else if (existsSync(path)) rmSync(path)
  const content = useContent(true)
  return { ok: true, rules: content.rules, balance, contentErrors: content.errors.filter(e => e.startsWith('rules')) }
})
