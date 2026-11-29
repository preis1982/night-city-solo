// What can the player do to the person they clicked on the map? Built from skills, weapons, distance and sight.
import { COVER_BONUS, HEADSHOT_PENALTY, RANGE_DV, weaponClass } from '~~/engine/combat'
import type { Action } from '~~/engine/dispatch'
import { bandForDistance, distance, hasLineOfSight, inCover, METERS_PER_CELL } from '~~/engine/grid'
import { pcPenalty } from '~~/engine/healing'
import { statForSkill } from '~~/engine/skills'
import { DIFFICULTY_DV, type Difficulty, type GameState, type Npc, type Stat } from '~~/engine/types'
import { alertDv, BRIBE_COST, SECURITY_DV } from '~~/engine/stealth'
import { CONE_HALF_ANGLE, sees as guardSees, withinAngle } from '~~/engine/stealthgrid'

export interface MenuItem {
  label: string
  /** numbers shown next to the option, e.g. "base 13 vs DV 15" */
  detail?: string
  /** why it can't be chosen right now */
  disabled?: string
  /** what the log shows the player did */
  text?: string
  /** exact engine actions; undefined = let the GM interpret `text` */
  actions?: Action[]
  confirm?: string
  focus?: boolean
  group: 'fight' | 'skill' | 'talk' | 'other'
}

const isMeleeClass = (c: string) => c === 'melee' || c === 'brawl'

function skillBase(s: GameState, skill: string, fallback: Stat) {
  const k = s.pc.skills.find(x => x.name.toLowerCase() === skill.toLowerCase())
  return { base: (k ? s.pc.stats[k.stat] + k.level : s.pc.stats[statForSkill(skill) ?? fallback]), trained: !!k && k.level > 0 }
}

/** Social checks get harder against tougher people. */
function socialDifficulty(n: Npc): Difficulty {
  return n.tier === 'boss' || n.tier === 'miniboss' || n.plotRole === 'big-bad' ? 'heroic' : n.tier === 'lieutenant' || n.plotRole === 'key' ? 'professional' : 'difficult'
}

function check(s: GameState, n: Npc, label: string, skill: string, text: string, reason: string, diff: Difficulty = socialDifficulty(n), group: MenuItem['group'] = 'skill'): MenuItem {
  const { base } = skillBase(s, skill, 'COOL')
  const pen = pcPenalty(s).penalty
  return {
    label, group, text,
    detail: `${skill} ${base}${pen ? ` −${pen}` : ''} vs DV ${DIFFICULTY_DV[diff]}`,
    actions: [{ type: 'check', skill, difficulty: diff, reason }],
  }
}

export function buildTokenMenu(s: GameState, id: string, hasCyberware: (npc: Npc) => boolean): MenuItem[] {
  const map = s.scene?.map
  const items: MenuItem[] = []
  const fight = s.combat
  const myTurn = !fight || fight.order[fight.turn]?.id === 'pc'
  const notMyTurn = myTurn ? undefined : 'not your turn'

  // ---- yourself ----
  if (id === 'pc') {
    if (fight) {
      items.push({ label: 'Take cover', group: 'fight', text: 'I take cover.', actions: [{ type: 'combat.cover' }], disabled: notMyTurn })
      items.push({ label: 'Wait', group: 'fight', text: 'I hold my position and wait.', actions: [{ type: 'combat.advance' }], disabled: notMyTurn })
    }
    if (s.pc.hp < 1) items.push({ label: 'Stabilize yourself', group: 'skill', text: 'I try to stop the bleeding.', actions: [{ type: 'heal.stabilize', self: true }], disabled: notMyTurn })
    else items.push({ label: 'First aid on yourself', group: 'skill', text: 'I patch myself up.', actions: [{ type: 'heal.patch' }], disabled: s.pc.hp >= s.pc.maxHp ? 'not hurt' : notMyTurn })
    return items
  }

  const n = s.npcs.find(x => x.id === id)
  if (!n) return items
  const pcPos = map?.tokens.pc
  const pos = map?.tokens[id]
  const d = pcPos && pos ? distance(pcPos, pos) : undefined
  const sees = map && pcPos && pos ? hasLineOfSight(map, pcPos, pos) : true
  const covered = map && pcPos && pos ? inCover(map, pcPos, pos) : false
  const adjacent = d !== undefined ? d <= 1 : false
  const band = d !== undefined ? bandForDistance(d) : fight?.order.find(c => c.id === id)?.band ?? 'close'
  const inFight = !!fight?.order.some(c => c.id === id) && n.status === 'active'
  const pen = pcPenalty(s).penalty

  // ---- tactical stealth: guards ----
  const inf = s.stealth
  if (inf?.status === 'active' && inf.tactical && inf.guardIds.includes(id) && n.status === 'active' && map && pcPos && pos) {
    const g = inf.guardState?.[id]
    const behind = !!g && (!withinAngle(pos, g, pcPos, CONE_HALF_ANGLE) || g.ignoreTurns > 0)
    const dv = SECURITY_DV[inf.security] + (behind ? -3 : 3) + alertDv(inf.alert)
    const why = adjacent ? undefined : 'get right next to him first'
    for (const lethal of [false, true]) {
      const skill = lethal ? 'Melee Weapon' : 'Brawling'
      const { base } = skillBase(s, skill, 'DEX')
      items.push({
        label: lethal ? 'Silent kill' : 'Choke him out', group: 'fight',
        detail: `${skill} ${base} vs DV ${dv}${behind ? ' · from behind' : ' · he can see you'}`,
        text: lethal ? `I kill ${n.name} silently.` : `I grab ${n.name} from behind and choke him out.`,
        actions: [{ type: 'stealth.takedown', target: id, lethal }], disabled: why,
        confirm: lethal ? `Kill ${n.name}? Bodies get found.` : undefined,
      })
    }
    const watching = !!g && guardSees(map, pos, g, pcPos) && g.ignoreTurns <= 0
    items.push({ label: 'Talk your way past him', group: 'talk', text: `I give ${n.name} a story.`, actions: [{ type: 'stealth.trick', approach: 'bluff' }], disabled: watching ? undefined : "he hasn't noticed you" })
    items.push({ label: `Bribe him (${BRIBE_COST[inf.security]}eb)`, group: 'talk', text: `I slip ${n.name} some eddies.`, actions: [{ type: 'stealth.trick', approach: 'bribe' }], disabled: !watching ? "he hasn't noticed you" : (s.pc.eddies ?? 0) < BRIBE_COST[inf.security] ? 'not enough eddies' : undefined })
    items.push({ label: 'Focus in lists', group: 'other', focus: true })
    return items
  }

  // ---- downed / dead ----
  if (n.status === 'down' || n.status === 'dead') {
    if (n.status === 'down') {
      items.push({ ...check(s, n, `First aid on ${n.name}`, 'First Aid', `I try to keep ${n.name} alive.`, `keeping ${n.name} alive`, 'everyday'), actions: [{ type: 'heal.npc', id }] })
      items.push({
        label: 'Finish them off', group: 'fight', text: `I finish ${n.name} off.`,
        actions: [{ type: 'npc.update', id, status: 'dead', note: `killed by ${s.pc.name} while down` }],
        confirm: `Kill ${n.name}? They're down but alive; this can't be taken back (except with Undo).`,
        disabled: adjacent || !map ? notMyTurn : 'get next to them first',
      })
      items.push({ ...check(s, n, 'Interrogate', 'Interrogation', `I drag ${n.name} up and make them talk.`, `interrogating ${n.name}`), disabled: adjacent || !map ? undefined : 'get next to them first' })
    }
    items.push({ label: 'Search them', group: 'other', text: `I search ${n.name}.`, actions: [{ type: 'table.roll', tableId: 'street.pockets', reason: `searching ${n.name}` }], disabled: adjacent || !map ? notMyTurn : 'get next to them first' })
    items.push({ label: 'Focus in lists', group: 'other', focus: true })
    return items
  }

  // ---- in a fight with them ----
  if (inFight) {
    for (const w of s.pc.weapons) {
      const cls = weaponClass(w)
      const melee = isMeleeClass(cls)
      const { base } = skillBase(s, w.skill, melee ? 'DEX' : 'REF')
      const dv = melee ? undefined : RANGE_DV[cls as keyof typeof RANGE_DV][band] + (covered ? COVER_BONUS : 0)
      const why = melee ? (adjacent || !map ? undefined : `out of reach (${(d ?? 0) * METERS_PER_CELL} m): move closer`) : (sees ? undefined : 'no line of sight')
      items.push({
        label: `${melee ? 'Strike' : 'Shoot'} with ${w.name}`, group: 'fight',
        detail: `${w.skill} ${base}${pen ? ` −${pen}` : ''} vs ${melee ? 'their evasion' : `DV ${dv} (${band}${covered ? ', cover' : ''})`} · ${w.damage}`,
        text: `I ${melee ? 'go at' : 'shoot'} ${n.name} with my ${w.name.toLowerCase()}.`,
        actions: [{ type: 'combat.attack', target: id, weapon: w.name, aim: 'body' }],
        disabled: why ?? notMyTurn,
      })
    }
    const gun = s.pc.weapons.find(w => !isMeleeClass(weaponClass(w)))
    if (gun) {
      const { base } = skillBase(s, gun.skill, 'REF')
      const dv = RANGE_DV[weaponClass(gun) as keyof typeof RANGE_DV][band] + (covered ? COVER_BONUS : 0)
      items.push({
        label: `Headshot (${gun.name})`, group: 'fight', detail: `${base} −${HEADSHOT_PENALTY + pen} vs DV ${dv} · damage ×2 after armor`,
        text: `I take aim at ${n.name}'s head.`, actions: [{ type: 'combat.attack', target: id, weapon: gun.name, aim: 'head' }],
        disabled: sees ? notMyTurn : 'no line of sight',
      })
    }
    items.push({ label: 'Move closer', group: 'fight', text: `I close in on ${n.name}.`, actions: [{ type: 'combat.move', direction: 'closer', target: id }], disabled: adjacent ? 'already next to them' : notMyTurn })
    items.push({ label: 'Back off', group: 'fight', text: `I back away from ${n.name}.`, actions: [{ type: 'combat.move', direction: 'away', target: id }], disabled: notMyTurn })
    items.push({ ...check(s, n, 'Intimidate into surrender', 'Intimidation', `I tell ${n.name} to drop it or die.`, `forcing ${n.name} to give up`), disabled: notMyTurn })
    items.push({ ...check(s, n, 'Talk them down', 'Persuasion', `I try to talk ${n.name} out of this fight.`, `talking ${n.name} down`), disabled: notMyTurn })
    const hack = ['Interface', 'Electronics/Security Tech'].map(k => ({ k, ...skillBase(s, k, 'TECH') })).find(x => x.trained)
    if (hack && hasCyberware(n)) {
      items.push({ ...check(s, n, 'Hack their cyberware', hack.k, `I try to fry ${n.name}'s chrome.`, `hacking ${n.name}'s cyberware`, 'professional'), disabled: sees ? notMyTurn : 'no line of sight' })
    }
    items.push({ label: 'Focus in lists', group: 'other', focus: true })
    return items
  }

  // ---- outside a fight ----
  items.push({ label: `Talk to ${n.name}`, group: 'talk', text: `I talk to ${n.name}.` }) // let the GM run it
  items.push(check(s, n, 'Read them', 'Human Perception', `I watch ${n.name} closely, trying to read what they really want.`, `reading ${n.name}`))
  items.push(check(s, n, 'Persuade', 'Persuasion', `I try to win ${n.name} over.`, `persuading ${n.name}`))
  items.push(check(s, n, 'Intimidate', 'Intimidation', `I lean on ${n.name}.`, `intimidating ${n.name}`))
  items.push(check(s, n, 'Bribe', 'Bribery', `I offer ${n.name} some eddies.`, `bribing ${n.name}`))
  if (skillBase(s, 'Pick Pocket', 'TECH').trained) {
    items.push({ ...check(s, n, 'Pick their pocket', 'Pick Pocket', `I try to lift something off ${n.name}.`, `picking ${n.name}'s pocket`, 'difficult'), disabled: adjacent || !map ? undefined : 'get next to them first' })
  }
  items.push({
    label: `Attack ${n.name}`, group: 'fight', text: `I attack ${n.name}.`,
    actions: [{ type: 'npc.update', id, hostile: true }, { type: 'combat.attack', target: id, aim: 'body' }],
    confirm: `Start a fight with ${n.name}?`,
  })
  items.push({ label: 'Focus in lists', group: 'other', focus: true })
  return items
}
