// Node-only loader: reads content packs from disk into a ContentRegistry.
// Layout: <root>/<pack>/pack.yaml (+ any *.yaml below it), and <root>/private/<pack>/pack.yaml.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'yaml'
import { ContentRegistry } from './registry'
import { coverageErrors } from './roller'

function yamlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return existsSync(join(p, 'pack.yaml')) ? [] : yamlFiles(p) // nested pack = separate
    return /\.ya?ml$/.test(f) && f !== 'pack.yaml' ? [p] : []
  })
}

function packDirs(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root).flatMap((f) => {
    const p = join(root, f)
    if (!statSync(p).isDirectory()) return []
    if (existsSync(join(p, 'pack.yaml'))) return [p]
    return packDirs(p) // e.g. private/<pack>
  })
}

export function loadContent(root: string): ContentRegistry {
  const reg = new ContentRegistry()
  const dirs = packDirs(root)
  // load lower-priority packs first so higher priority overrides
  const packs = dirs.map((dir) => {
    const where = relative(root, join(dir, 'pack.yaml'))
    let raw: unknown
    try { raw = parse(readFileSync(join(dir, 'pack.yaml'), 'utf8')) }
    catch (e) { reg.errors.push(`${where}: ${(e as Error).message}`); return null }
    const pack = reg.addPack(raw, where)
    return pack ? { pack, dir } : null
  }).filter(x => x !== null).sort((a, b) => a.pack.priority - b.pack.priority)

  for (const { pack, dir } of packs) {
    for (const file of yamlFiles(dir)) {
      const where = relative(root, file)
      try { reg.addFile(pack, parse(readFileSync(file, 'utf8')), where) }
      catch (e) { reg.errors.push(`${where}: ${(e as Error).message}`) }
    }
  }
  reg.checkRefs()
  reg.errors.push(...coverageErrors(reg))
  return reg
}
