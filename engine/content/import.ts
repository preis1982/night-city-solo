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
