import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

// vue-tsc doesn't fail on every malformed template; the browser does. Parse every SFC here.
const root = fileURLToPath(new URL('../../', import.meta.url))
const vueFiles = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? (f === 'node_modules' ? [] : vueFiles(p)) : f.endsWith('.vue') ? [p] : []
})

describe('vue templates', () => {
  for (const file of vueFiles(root)) {
    it(`${file.slice(root.length)} parses`, () => {
      const { errors } = parse(readFileSync(file, 'utf8'), { filename: file })
      expect(errors.map(e => `${e.message}${'loc' in e && e.loc ? ` (line ${e.loc.start.line})` : ''}`)).toEqual([])
    })
  }
})
