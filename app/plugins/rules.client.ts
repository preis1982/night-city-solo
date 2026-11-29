import type { Rules } from '~~/engine/rules'
import { setRules } from '~~/engine/rules'

// The engine runs in the browser too (character creator, action menus): give it the same rules as the server.
export default defineNuxtPlugin(async () => {
  try { setRules((await $fetch<{ rules: Rules }>('/api/content/rules')).rules) }
  catch { /* house defaults */ }
})
