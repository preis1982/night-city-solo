import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Back to the house rules: removes your rules file. */
export default defineEventHandler(() => {
  const path = join(resolve(useRuntimeConfig().contentDir), 'private', 'homebrew', 'rules.yaml')
  if (existsSync(path)) rmSync(path)
  return { ok: true, rules: useContent(true).rules }
})
