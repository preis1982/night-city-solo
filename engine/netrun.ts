// Netrunning (this app's own design): a building's network is a stack of floors. You go down one at a time.
// Passwords need breaking, files can be looted, control nodes hand you cameras / doors / turrets,
// ICE fights back (black ICE hurts your brain), and every mistake raises the trace. At 6 you're traced.
// Needs Neural Jacks (implant) and a cyberdeck (gear). The skill is Interface (INT).
import { rollD10Exploding, roll } from './dice'
import type { ContentRegistry } from './content/registry'
import type { Rng } from './rng'
import { gearBonus } from './economy'
import { roleSkillBonus } from './roles'
import { cyberSkillBonus } from './cyber'
import type { GameEvent, GameState } from './types'

export const TRACE_MAX = 6
export type NodeKind = 'password' | 'file' | 'control' | 'ice' | 'root'
export type ControlKind = 'cameras' | 'doors' | 'turrets'
export type NetAction = 'backdoor' | 'slide' | 'zap' | 'eyedee' | 'control' | 'jackout'

export interface NetNode {
  kind: NodeKind
  name: string
  dv: number
  /** ICE */
  hp?: number
  maxHp?: number
  attack?: number
  damage?: string
  /** black ICE damages the runner's body; white ICE only raises the trace */
  black?: boolean
  /** control node */
  control?: ControlKind
  /** file node: what's in it */
  loot?: 'paydata' | 'secret' | 'empty'
  done: boolean
}

export interface Netrun {
  target: string
  security: 'lax' | 'standard' | 'tight'
  floors: NetNode[]
  floor: number
  trace: number
  status: 'active' | 'done' | 'out' | 'traced'
  controls: ControlKind[]
}

export class NetError extends Error {}

const ICE = [
  { name: 'Wisp', black: false, hp: 12, attack: 10, damage: '1d6' },
  { name: 'Watchdog', black: true, hp: 18, attack: 12, damage: '2d6' },
  { name: 'Viper', black: true, hp: 20, attack: 13, damage: '3d6' },
  { name: 'Wall', black: false, hp: 25, attack: 9, damage: '1d6' },
]
const SEC = { lax: { floors: 3, dv: 15, ice: 1, trace: 1 }, standard: { floors: 4, dv: 22, ice: 2, trace: 1 }, tight: { floors: 5, dv: 22, ice: 3, trace: 2 } } as const

/** What's needed to jack in, or why you can't. */
export function canJackIn(s: GameState, content?: ContentRegistry): string | null {
  const jacks = (s.pc.cyberware ?? []).some(c => /neural/i.test(c.name) || c.itemId === 'cw-neural-jacks')
  if (!jacks) return 'You need Neural Jacks to jack in (a ripperdoc can install them)'
  const deck = (s.pc.inventory ?? []).some(i => i.qty > 0 && (i.itemId?.startsWith('cyberdeck') || /cyberdeck|deck/i.test(i.name)))
  if (!deck) return 'You need a cyberdeck'
  void content
  return null
}

export function buildArchitecture(rng: Rng, target: string, security: Netrun['security']): Netrun {
  const sec = SEC[security]
  const floors: NetNode[] = [{ kind: 'password', name: 'Login gate', dv: sec.dv, done: false }]
  const middle: NetNode[] = []
  const pickIce = () => { const t = ICE[Math.floor(rng.next() * ICE.length)]!; return { kind: 'ice' as const, name: t.name, dv: sec.dv, hp: t.hp, maxHp: t.hp, attack: t.attack + (security === 'tight' ? 6 : security === 'standard' ? 3 : 0), damage: t.damage, black: t.black, done: false } }
  for (let i = 0; i < sec.ice; i++) middle.push(pickIce())
  middle.push({ kind: 'control', name: 'Camera grid', dv: sec.dv, control: 'cameras', done: false })
  const extra = sec.floors - 1 - middle.length - 1
  const options: (() => NetNode)[] = [
    () => ({ kind: 'file', name: 'File store', dv: sec.dv - 2, loot: rng.next() < 0.5 ? 'paydata' : 'secret', done: false }),
    () => ({ kind: 'control', name: 'Door control', dv: sec.dv, control: 'doors', done: false }),
    () => ({ kind: 'control', name: 'Defence turrets', dv: sec.dv + 2, control: 'turrets', done: false }),
    () => ({ kind: 'password', name: 'Inner gate', dv: sec.dv + 2, done: false }),
  ]
  for (let i = 0; i < extra; i++) middle.push(options[Math.floor(rng.next() * options.length)]!())
  // shuffle the middle floors
  for (let i = middle.length - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [middle[i], middle[j]] = [middle[j]!, middle[i]!] }
  floors.push(...middle, { kind: 'root', name: 'Root', dv: sec.dv + 2, done: false })
  return { target, security, floors, floor: 0, trace: 0, status: 'active', controls: [] }
}

export interface NetCtx {
  s: GameState
  rng: Rng
  content: ContentRegistry
  events: GameEvent[]
  /** turrets turned on your enemies mid-fight */
  turretShot: () => string | null
  gainPaydata: () => void
}

export function interfaceBase(s: GameState, content: ContentRegistry) {
  const k = s.pc.skills.find(x => x.name === 'Interface')
  const deck = gearBonus(s, content, 'Interface').value
  return s.pc.stats.INT + (k?.level ?? 0) + Math.max(deck, cyberSkillBonus(s, content, 'Interface').value) + roleSkillBonus(s, 'Interface').value
}

function check(ctx: NetCtx, dv: number, what: string) {
  const d = rollD10Exploding(ctx.rng)
  const base = interfaceBase(ctx.s, ctx.content)
  const total = base + d.total
  const success = total > dv
  ctx.events.push({ type: 'CheckRolled', who: ctx.s.pc.name, skill: 'Interface', stat: 'INT', statValue: ctx.s.pc.stats.INT, skillLevel: ctx.s.pc.skills.find(x => x.name === 'Interface')?.level ?? 0, bonus: base - ctx.s.pc.stats.INT - (ctx.s.pc.skills.find(x => x.name === 'Interface')?.level ?? 0) || undefined, bonusFrom: 'deck/role', rolls: d.rolls, d10: d.total, total, dv, success, margin: total - dv, crit: d.crit, reason: what })
  return success
}

function trace(ctx: NetCtx, n: number, why: string) {
  const r = ctx.s.netrun!
  n *= SEC[r.security].trace
  const from = r.trace
  r.trace = Math.min(TRACE_MAX, r.trace + n)
  if (r.trace !== from) ctx.events.push({ type: 'TraceChanged', from, to: r.trace, reason: why })
  if (r.trace >= TRACE_MAX && r.status === 'active') {
    r.status = 'traced'
    const dmg = roll(ctx.rng, '1d6').total
    ctx.s.pc.hp -= dmg
    ctx.events.push({ type: 'NetrunEnded', outcome: 'traced', target: r.target, note: `security fried the connection: ${dmg} damage, and they know where the signal came from` })
  }
}

/** ICE on the current floor gets a go at you. */
function iceActs(ctx: NetCtx) {
  const r = ctx.s.netrun!
  const n = r.floors[r.floor]
  if (!n || n.kind !== 'ice' || n.done || r.status !== 'active') return
  const atk = (n.attack ?? 10) + rollD10Exploding(ctx.rng).total
  const def = interfaceBase(ctx.s, ctx.content) + rollD10Exploding(ctx.rng).total
  const hit = atk > def
  let dmg = 0
  if (hit) {
    if (n.black) { dmg = roll(ctx.rng, n.damage ?? '1d6').total; ctx.s.pc.hp -= dmg }
  }
  ctx.events.push({ type: 'IceAttacked', ice: n.name, black: !!n.black, hit, damage: dmg, hpAfter: ctx.s.pc.hp })
  if (hit && !n.black) trace(ctx, 1, `${n.name} flags you`)
}

function advance(ctx: NetCtx) {
  const r = ctx.s.netrun!
  r.floor += 1
  const next = r.floors[r.floor]
  ctx.events.push({ type: 'NetFloor', floor: r.floor + 1, of: r.floors.length, node: next?.name ?? '?', kind: next?.kind ?? 'root' })
}

export function startNetrun(s: GameState, rng: Rng, content: ContentRegistry, events: GameEvent[], target: string, security: Netrun['security']) {
  if (s.netrun?.status === 'active') throw new NetError('Already jacked in')
  const why = canJackIn(s, content)
  if (why) throw new NetError(why)
  s.netrun = buildArchitecture(rng, target, security)
  events.push({ type: 'NetrunStarted', target, security, floors: s.netrun.floors.length })
  events.push({ type: 'NetFloor', floor: 1, of: s.netrun.floors.length, node: s.netrun.floors[0]!.name, kind: s.netrun.floors[0]!.kind })
}

export function netAct(ctx: NetCtx, action: NetAction) {
  const r = ctx.s.netrun
  if (!r || r.status !== 'active') throw new NetError('Not jacked in')
  if (ctx.s.pc.hp < 1) throw new NetError(`${ctx.s.pc.name} is dying`)
  const n = r.floors[r.floor]!
  if (action === 'jackout') {
    const underFire = n.kind === 'ice' && !n.done
    let dmg = 0
    if (underFire) { dmg = roll(ctx.rng, '1d6').total; ctx.s.pc.hp -= dmg }
    r.status = 'out'
    ctx.events.push({ type: 'NetrunEnded', outcome: 'out', target: r.target, note: underFire ? `ripped out past the ICE: ${dmg} damage` : 'clean exit' })
    return
  }
  switch (n.kind) {
    case 'password':
    case 'root': {
      if (action !== 'backdoor') throw new NetError(`${n.name}: break it (backdoor) or jack out`)
      if (check(ctx, n.dv, `breaking ${n.name}`)) {
        n.done = true
        if (n.kind === 'root') {
          r.status = 'done'
          ctx.events.push({ type: 'NetrunEnded', outcome: 'done', target: r.target, note: 'root access: the system is yours' })
          return
        }
        advance(ctx)
      }
      else trace(ctx, 1, `failed on ${n.name}`)
      return
    }
    case 'file': {
      if (action === 'slide' || action === 'backdoor') { n.done = true; advance(ctx); return }
      if (action !== 'eyedee') throw new NetError(`${n.name}: dig through it (eye-dee) or move on`)
      if (check(ctx, n.dv, `searching ${n.name}`)) {
        n.done = true
        if (n.loot === 'paydata') ctx.gainPaydata()
        ctx.events.push({ type: 'NetFile', name: n.name, loot: n.loot ?? 'empty' })
        advance(ctx)
      }
      else trace(ctx, 1, `clumsy search in ${n.name}`)
      return
    }
    case 'control': {
      if (action === 'slide' || action === 'backdoor') { n.done = true; advance(ctx); return }
      if (action !== 'control') throw new NetError(`${n.name}: take it over (control) or move on`)
      if (check(ctx, n.dv, `taking over ${n.name}`)) {
        n.done = true
        r.controls.push(n.control!)
        let note = ''
        if (n.control === 'turrets') note = ctx.turretShot() ?? 'the turrets are yours (no fight to turn them on)'
        if (n.control === 'cameras' && ctx.s.stealth?.status === 'active') { ctx.s.stealth.camerasDown = true; note = 'the cameras loop an empty corridor' }
        if (n.control === 'doors' && ctx.s.stealth?.status === 'active') { const from = ctx.s.stealth.alert; ctx.s.stealth.alert = Math.max(0, from - 1); note = 'doors open where you need them' }
        ctx.events.push({ type: 'NetControl', control: n.control!, note })
        advance(ctx)
      }
      else trace(ctx, 1, `alarm on ${n.name}`)
      return
    }
    case 'ice': {
      if (action === 'zap') {
        if (check(ctx, n.dv - 2, `attacking ${n.name}`)) {
          const dmg = roll(ctx.rng, '2d6').total + Math.floor(interfaceBase(ctx.s, ctx.content) / 4)
          n.hp = Math.max(0, (n.hp ?? 0) - dmg)
          ctx.events.push({ type: 'IceDamaged', ice: n.name, damage: dmg, hpLeft: n.hp })
          if (n.hp <= 0) { n.done = true; advance(ctx); return }
        }
      }
      else if (action === 'slide') {
        if (check(ctx, n.dv + 2, `slipping past ${n.name}`)) { n.done = true; advance(ctx); return }
        trace(ctx, 1, `${n.name} saw you try`)
      }
      else throw new NetError(`${n.name}: fight it (zap), slip past (slide) or jack out`)
      iceActs(ctx)
      return
    }
  }
}

export function netSummary(s: GameState): string {
  const r = s.netrun
  if (!r || r.status !== 'active') return ''
  const n = r.floors[r.floor]!
  return `NETRUN into ${r.target} (${r.security}): floor ${r.floor + 1}/${r.floors.length}, facing ${n.name} (${n.kind}${n.kind === 'ice' ? `, ${n.black ? 'BLACK ICE' : 'white ICE'} ${n.hp}/${n.maxHp}` : ''}); trace ${r.trace}/${TRACE_MAX}${r.controls.length ? `; controlling ${r.controls.join(', ')}` : ''}. The character is in the Net: describe it as abstract light and pressure, never a physical place.`
}
