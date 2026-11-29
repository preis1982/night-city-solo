import { ContentRegistry } from './registry'
import { coverageErrors } from './roller'
import { TableSchema, type Table } from './schema'

/**
 * Turn pasted lines into a range table.
 * Accepts "3 text", "1-3 text", "1–3: text", "01-05 text", "4. text", and "11-14, text".
 * Lines that don't start with a number are appended to the previous entry (wrapped text).
 */
export function parsePastedTable(input: { id: string, name: string, roll: string, category?: string, text: string }): { table?: Table, errors: string[] } {
  const entries: { range: [number, number], text: string }[] = []
  const errors: string[] = []
  for (const raw of input.text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*[:.,)]?\s+(.+)$/.exec(line)
    if (m) {
      const lo = Number(m[1]), hi = m[2] ? Number(m[2]) : lo
      // "00" commonly means 100 on d100 tables
      const fix = (n: number, s: string) => (n === 0 && s === '00' ? 100 : n)
      entries.push({ range: [fix(lo, m[1]!), fix(hi, m[2] ?? m[1]!)], text: m[3]!.trim() })
    }
    else if (entries.length) entries.at(-1)!.text += ` ${line}`
    else errors.push(`Line doesn't start with a number: "${line.slice(0, 60)}"`)
  }
  const candidate = { id: input.id, name: input.name, category: input.category || 'homebrew', roll: input.roll, entries }
  const parsed = TableSchema.safeParse(candidate)
  if (!parsed.success) {
    errors.push(...parsed.error.issues.map(i => `${i.path.join('.') || 'table'}: ${i.message}`))
    return { errors }
  }
  const reg = new ContentRegistry()
  const pack = reg.addPack({ id: 'tmp', name: 'tmp' }, 'tmp')!
  reg.addFile(pack, { tables: [parsed.data] }, 'tmp')
  errors.push(...coverageErrors(reg))
  return errors.length ? { errors } : { table: parsed.data, errors }
}

/**
 * Parse a pasted skill list. One skill per line, with its stat; an optional cost multiplier ("x2", "(x2)", "2x").
 * Lines without a stat are taken as category headings. Examples:
 *   FIGHTING SKILLS            → category
 *   Brawling (DEX)
 *   Interface INT x2
 *   Basic Tech - TECH
 */
export function parseSkillList(text: string): { skills: { name: string, stat: string, category?: string, cost: number }[], errors: string[] } {
  const STATS = ['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP']
  const skills: { name: string, stat: string, category?: string, cost: number }[] = []
  const errors: string[] = []
  let category: string | undefined
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue
    // stats are printed in capitals; take the last one on the line ("Basic Tech - TECH" → TECH), else any case
    const all = [...line.matchAll(new RegExp(`\\b(${STATS.join('|')})\\b`, 'g'))]
    const statM = all.at(-1) ?? [...line.matchAll(new RegExp(`\\b(${STATS.join('|')})\\b`, 'gi'))].at(-1)
    if (!statM) {
      if (line.length <= 40) category = line.replace(/[:\-–]+$/, '').replace(/\bskills?\b/i, '').trim().replace(/\b\w/g, c => c.toUpperCase()).replace(/\B\w+/g, w => w.toLowerCase()) || category
      else errors.push(`no stat on "${line.slice(0, 50)}"`)
      continue
    }
    const cost = Number(line.match(/(?:x\s*(\d))|(?:(\d)\s*x)\b/i)?.slice(1).find(Boolean) ?? 1)
    const name = line.slice(0, statM.index).replace(/[(\[\-–:,]+\s*$/, '').replace(/\s*\(.*$/, '').trim()
    if (!name) { errors.push(`no skill name on "${line}"`); continue }
    if (skills.some(s => s.name.toLowerCase() === name.toLowerCase())) { errors.push(`${name} listed twice`); continue }
    skills.push({ name, stat: statM[1]!.toUpperCase(), category, cost: Math.min(Math.max(cost, 1), 4) })
  }
  return { skills, errors }
}
