import { DEFAULT_RULES } from '~~/engine/rules'

/** The rules in force (house defaults merged with any pack overrides), the defaults, and which packs changed them. */
export default defineEventHandler(() => {
  const c = useContent()
  return { rules: c.rules, defaults: DEFAULT_RULES, sources: c.ruleSources, errors: c.errors.filter(e => e.startsWith('rules')) }
})
