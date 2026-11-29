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

// ---- enemy stat blocks ----

export interface ParsedEnemy {
  name: string
  stats: Partial<Record<string, number>>
  hp?: number
  armor: { head?: number, body?: number }
  skills: Record<string, number>
  weapons: { name: string, skill: string, damage: string, rof: number }[]
  cyberware: string[]
  gear: string[]
  /** what the parser could not work out (shown to the player to fill in) */
  missing: string[]
}

const STAT_NAMES = ['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP']
const WEAPON_SKILL = (name: string) => /rifle|shotgun|carbine|smg|sub-?machine/i.test(name) ? (/smg|sub-?machine/i.test(name) ? 'Handgun' : 'Shoulder Arms') : /pistol|revolver|handgun/i.test(name) ? 'Handgun' : /knife|blade|sword|katana|axe|club|bat|baton|melee|claws?/i.test(name) ? 'Melee Weapon' : /fist|punch|brawl/i.test(name) ? 'Brawling' : /launcher|machine gun|heavy/i.test(name) ? 'Heavy Weapons' : 'Handgun'

/**
 * Read a pasted enemy stat block (the kind you'd copy out of a PDF). Tolerant of layout:
 * stats as "REF 8" / "REF: 8" / a header row followed by a value row; "HP 40"; "SP 11" or "Head 11 Body 11";
 * skills as "Handgun 14, Evasion 12" (known skill names); weapons as any line with damage dice ("Heavy Pistol 3d6 ROF 2").
 */
export function parseStatBlock(text: string, skillNames: string[]): ParsedEnemy {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const flat = lines.join(' \n ')
  const out: ParsedEnemy = { name: '', stats: {}, armor: {}, skills: {}, weapons: [], cyberware: [], gear: [], missing: [] }
  // name: the first line that isn't numbers/labels
  out.name = lines.find(l => !/\d/.test(l) && !STAT_NAMES.some(s => new RegExp(`\\b${s}\\b`).test(l)) && l.length <= 60)?.replace(/[:\-–]+$/, '') ?? ''
  // stats written inline
  for (const s of STAT_NAMES) {
    const m = flat.match(new RegExp(`\\b${s}\\b\\s*[:=]?\\s*(\\d{1,2})\\b`))
    if (m) out.stats[s] = Number(m[1])
  }
  // stats as a header row + a value row ("INT REF DEX …" then "5 7 6 …")
  if (Object.keys(out.stats).length < 5) {
    for (let i = 0; i < lines.length - 1; i++) {
      const heads = lines[i]!.match(new RegExp(`\\b(${STAT_NAMES.join('|')})\\b`, 'g'))
      const vals = lines[i + 1]!.match(/\b\d{1,2}\b/g)
      if (heads && heads.length >= 4 && vals && vals.length >= heads.length) heads.forEach((h, j) => { out.stats[h] = Number(vals[j]) })
    }
  }
  const hp = flat.match(/\b(?:HP|Hit Points|Health)\b\s*[:=]?\s*(\d{1,3})/i)
  if (hp) out.hp = Number(hp[1])
  const head = flat.match(/\bHead\b[^\d\n]{0,12}(\d{1,2})/i)
  const body = flat.match(/\bBody\b(?! *[:=]? *\d{1,2}\b(?=[^\n]*\b(?:INT|REF|DEX)\b))[^\d\n]{0,12}(\d{1,2})/i)
  const sp = flat.match(/\bSP\b\s*[:=]?\s*(\d{1,2})(?:\s*\/\s*(\d{1,2}))?/i)
  if (head) out.armor.head = Number(head[1])
  if (sp) { out.armor.body ??= Number(sp[2] ?? sp[1]); out.armor.head ??= Number(sp[1]) }
  if (body && out.armor.body === undefined && !/\bBODY\b/.test(body[0])) out.armor.body = Number(body[1])
  // skills: known names followed by a number
  for (const k of [...skillNames].sort((a, b) => b.length - a.length)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    const m = flat.match(new RegExp(`\\b${esc}\\b\\s*[:=(]?\\s*\\+?(\\d{1,2})\\b`, 'i'))
    if (m && out.skills[k] === undefined) out.skills[k] = Number(m[1])
  }
  // weapons: any line with damage dice
  for (const l of lines) {
    for (const m of l.matchAll(/([A-Za-z][A-Za-z .'-]{2,40}?)\s*[:(\-–]?\s*(\d{1,2}d\d{1,2}(?:[+-]\d+)?)(?:[^,;\n]*?\bROF\b\s*[:=]?\s*(\d))?/g)) {
      const name = m[1]!.replace(/\b(weapons?|damage|dmg)\b/ig, '').replace(/[:(\-–]+$/, '').trim()
      if (!name || out.weapons.some(w => w.name === name)) continue
      out.weapons.push({ name, skill: WEAPON_SKILL(name), damage: m[2]!.toLowerCase(), rof: Number(m[3] ?? (/(pistol|knife|blade|fist)/i.test(name) ? 2 : 1)) })
    }
  }
  const list = (label: RegExp) => { const m = flat.match(label); return m ? m[1]!.split(/[,;]| \n /).map(x => x.trim()).filter(x => x && x.length < 60) : [] }
  out.cyberware = list(/\bCyberware\b\s*[:\-–]\s*([^\n]+)/i)
  out.gear = list(/\b(?:Gear|Equipment)\b\s*[:\-–]\s*([^\n]+)/i)
  // what's still missing
  for (const s of STAT_NAMES) if (out.stats[s] === undefined) out.missing.push(s)
  if (!out.name) out.missing.push('name')
  if (out.hp === undefined) out.missing.push('HP')
  if (out.armor.body === undefined) out.missing.push('armor')
  if (!out.weapons.length) out.missing.push('weapons')
  if (!Object.keys(out.skills).length) out.missing.push('skills')
  return out
}

/** Guess a threat tier from HP and the best skill (the player can change it). */
export function guessTier(hp: number, best: number): 'mook' | 'lieutenant' | 'miniboss' | 'boss' {
  if (hp >= 50 || best >= 16) return 'boss'
  if (hp >= 45 || best >= 14) return 'miniboss'
  if (hp >= 35 || best >= 12) return 'lieutenant'
  return 'mook'
}
