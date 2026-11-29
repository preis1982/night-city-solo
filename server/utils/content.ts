import { resolve } from 'node:path'
import { loadContent } from '~~/engine/content/load-node'
import type { ContentRegistry } from '~~/engine/content/registry'
import { setRules } from '~~/engine/rules'

let _content: ContentRegistry | null = null

export function useContent(reload = false) {
  if (_content && !reload) return _content
  const { contentDir } = useRuntimeConfig()
  _content = loadContent(resolve(contentDir))
  setRules(_content.rules)
  if (_content.errors.length) console.warn(`[content] ${_content.errors.length} problem(s):\n  ${_content.errors.join('\n  ')}`)
  console.info(`[content] ${_content.packs.size} packs, ${_content.tables.size} tables, ${_content.oracles.size} oracles, ${_content.npcs.size} npcs`)
  return _content
}
