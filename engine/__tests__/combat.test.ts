import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))

function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}

/** Fight until it ends, always attacking; returns the whole event stream. */
function brawl(seed: number, template = 'street-punk', count = 2) {
  let { state: s, events } = run(createInitialState('c', seed), { type: 'npc.spawn', template, count }, { type: 'combat.start' })
  for (let i = 0; i < 200 && s.combat; i++) {
    if (s.pc.hp < 1) { const r = run(s, { type: 'combat.advance' }); s = r.state; events = events.concat(r.events); continue }
    // close in if only melee would reach; otherwise shoot
    let r
    try { r = run(s, { type: 'combat.attack' }) }
    catch { try { r = run(s, { type: 'combat.reload' }) } catch { r = run(s, { type: 'combat.advance' }) } }
    s = r.state; events = events.concat(r.events)
  }
  return { s, events }
}

describe('combat', () => {
  it('needs hostiles to start', () => {
    expect(() => dispatch(createInitialState('c', 1), { type: 'combat.start' }, content)).toThrow(ActionError)
  })

  it('starts with initiative and hands control back on the PC turn', () => {
    for (let seed = 1; seed < 30; seed++) {
      const { state, events } = run(createInitialState('c', seed), { type: 'npc.spawn', template: 'gang-enforcer', count: 2 }, { type: 'combat.start' })
      expect(events.some(e => e.type === 'CombatStarted')).toBe(true)
      if (state.combat) expect(state.combat.order[state.combat.turn]!.id).toBe('pc')
    }
  })

  it('fights always terminate and HP/armor bookkeeping is consistent', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { s, events } = brawl(seed)
      expect(s.combat).toBeNull()
      const end = events.findLast(e => e.type === 'CombatEnded')
      expect(end).toBeDefined()
      for (const e of events) {
        if (e.type === 'DamageDealt') {
          expect(e.hpLoss).toBeGreaterThanOrEqual(0)
          if (e.raw <= e.sp) { expect(e.hpLoss).toBe(0); expect(e.ablated).toBe(false) }
          if (e.raw > e.sp) expect(e.hpLoss).toBeGreaterThanOrEqual((e.raw - e.sp) * (e.location === 'head' ? 2 : 1))
        }
        if (e.type === 'AttackRolled' && e.defense.kind === 'dv') expect(e.hit).toBe(e.total > e.defense.dv)
      }
    }
  })

  it('the oracle decides morale', () => {
    let asked = 0, fled = 0
    for (let seed = 1; seed <= 80; seed++) {
      const { events } = brawl(seed, 'street-punk', 3)
      asked += events.filter(e => e.type === 'OracleAsked' && /break and run/.test(e.question)).length
      fled += events.filter(e => e.type === 'NpcFled').length
    }
    expect(asked).toBeGreaterThan(0)
    expect(fled).toBeGreaterThan(0)
    expect(fled).toBeLessThanOrEqual(asked)
  })

  it('melee needs melee range; moving closes the gap', () => {
    let { state } = run(createInitialState('c', 5), { type: 'npc.spawn', template: 'cyberpsycho', count: 1 }, { type: 'combat.start' })
    if (!state.combat) return
    const foe = state.combat.order.find(c => c.id !== 'pc')!
    if (foe.band !== 'melee') expect(() => dispatch(state, { type: 'combat.attack', weapon: 'Combat Knife' }, content)).toThrow(/out of reach/)
  })

  it('is deterministic', () => {
    expect(brawl(17).events).toEqual(brawl(17).events)
  })

  it('a long fight against a boss can flatline the PC (death saves happen)', () => {
    let saw = false
    for (let seed = 1; seed <= 60 && !saw; seed++) saw = brawl(seed, 'cyberpsycho', 1).events.some(e => e.type === 'DeathSave')
    expect(saw).toBe(true)
  })
})

describe('story NPCs in a fight', () => {
  it('get civilian HP instead of dropping from any hit', () => {
    let { state } = run(createInitialState('c', 4), { type: 'npc.add', name: 'Rix', role: 'stall owner' })
    state.npcs[0]!.hostile = true
    ;({ state } = run(state, { type: 'combat.start' }))
    expect(state.npcs[0]).toMatchObject({ hp: expect.any(Number), maxHp: 25, armor: { head: 0, body: 0 } })
  })
})

describe('down is not dead', () => {
  it('a downed NPC can be brought round or finished off; only the latter kills', () => {
    let { state } = run(createInitialState('c', 4), { type: 'npc.add', name: 'Rix' })
    state.npcs[0]!.status = 'down'; state.npcs[0]!.hp = -3; state.npcs[0]!.maxHp = 25
    let revived = false
    for (let seed = 1; seed < 30 && !revived; seed++) {
      const r = run({ ...state, rngState: seed }, { type: 'heal.npc', id: state.npcs[0]!.id }).state
      if (r.npcs[0]!.status === 'active') { revived = true; expect(r.npcs[0]).toMatchObject({ hp: 1, hostile: false }) }
      else expect(r.npcs[0]!.status).toBe('down')
    }
    expect(revived).toBe(true)
    ;({ state } = run(state, { type: 'npc.update', id: state.npcs[0]!.id, status: 'dead' }))
    expect(state.npcs[0]!.status).toBe('dead')
  })
})

describe('taken out (when the character drops)', () => {
  const lose = (template: string, seeds = 60) => {
    const fates: Record<string, number> = {}
    for (let seed = 1; seed < seeds; seed++) {
      let s = createInitialState('t', seed)
      s.pc.hp = 3
      s.pc.armor = { head: 0, body: 0 }
      s.pc.lastChanceDate = s.date
      ;({ state: s } = run(s, { type: 'npc.spawn', template, count: 2 }, { type: 'combat.start' }))
      for (let i = 0; i < 60 && s.combat; i++) {
        const r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' })
        s = r.state
        for (const e of r.events) if (e.type === 'TakenOut') { fates[e.fate] = (fates[e.fate] ?? 0) + 1; if (e.fate === 'captured') expect(s.threads.some(t => t.title.startsWith('Captured'))).toBe(true) }
      }
      if (s.threads.some(t => t.title.startsWith('Captured'))) {
        expect(s.pc.hp).toBe(1)
        expect(s.pc.weapons.every(w => w.class === 'brawl')).toBe(true)
      }
    }
    return fates
  }
  it('street punks mostly rob you and leave', () => {
    const f = lose('street-punk')
    expect(f.robbed ?? 0).toBeGreaterThan(f.finished ?? 0)
  })
  it('corp security mostly takes you in', () => {
    const f = lose('corp-security')
    expect(f.captured ?? 0).toBeGreaterThan(0)
  })
  it('a psycho finishes the job', () => {
    const f = lose('cyberpsycho', 20)
    expect(Object.keys(f)).toEqual(['finished'])
  })
  it('getting your gear back returns the confiscated weapons', () => {
    let s = createInitialState('g', 3)
    s.pc.hp = 1
    s.pc.armor = { head: 0, body: 0 }
    s.pc.eddies = 5000
    let capturedId: string | undefined
    for (let seed = 1; seed < 80 && !capturedId; seed++) {
      let x = createInitialState('g', seed)
      x.pc.hp = 2; x.pc.armor = { head: 0, body: 0 }; x.pc.eddies = 5000
      ;({ state: x } = run(x, { type: 'npc.spawn', template: 'corp-security', count: 2 }, { type: 'combat.start' }))
      for (let i = 0; i < 40 && x.combat; i++) x = run(x, x.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' }).state
      const t = x.threads.find(t => t.title.startsWith('Captured'))
      if (t) { s = x; capturedId = t.id }
    }
    expect(capturedId).toBeDefined()
    s = run(s, { type: 'thread.attempt', id: capturedId!, pathId: 'p3' }, { type: 'thread.attempt', id: capturedId!, pathId: 'p2' }).state
    expect(s.pc.weapons.some(w => w.name === 'Heavy Pistol')).toBe(true)
    expect(s.threads.find(t => t.id === capturedId)!.status).toBe('resolved')
  })
})

describe('ammo, autofire, suppression, grenades', () => {
  const fight = (seed: number, template = 'street-punk', count = 2) => run(createInitialState('a', seed), { type: 'npc.spawn', template, count }, { type: 'combat.start' }).state
  const onTurn = (s: GameState) => { for (let i = 0; i < 10 && s.combat && s.combat.order[s.combat.turn]!.id !== 'pc'; i++) s = run(s, { type: 'combat.advance' }).state; return s }
  it('guns run dry and a reload uses a box', () => {
    let s = onTurn(fight(1, 'gang-boss', 1))
    const gun = s.pc.weapons.find(w => w.name === 'Heavy Pistol')!
    gun.loaded = 0
    expect(() => run(s, { type: 'combat.attack', weapon: 'Heavy Pistol' })).toThrow(/empty/)
    const boxes = s.pc.inventory!.find(i => i.itemId === 'ammo-pistol')!.qty
    s = run(s, { type: 'combat.reload' }).state
    expect(s.pc.weapons.find(w => w.name === 'Heavy Pistol')!.loaded).toBe(8)
    expect(s.pc.inventory!.find(i => i.itemId === 'ammo-pistol')?.qty ?? 0).toBe(boxes - 1)
  })
  it('autofire and suppressive fire need an autofire weapon and 10 rounds', () => {
    let s = onTurn(fight(2))
    expect(() => run(s, { type: 'combat.autofire' })).toThrow(/autofire/)
    s.pc.weapons.unshift({ name: 'Street SMG', skill: 'Handgun', damage: '2d6', rof: 1, class: 'smg', magazine: 30 })
    const r = run(s, { type: 'combat.autofire' })
    expect(r.events.some(e => e.type === 'Autofire')).toBe(true)
    expect(r.state.pc.weapons[0]!.loaded).toBe(20)
    const sup = run(onTurn(r.state), { type: 'combat.suppress' })
    expect(sup.events.some(e => e.type === 'Suppressed')).toBe(true)
  })
  it('a frag grenade hurts the target and is used up', () => {
    let s = onTurn(fight(3, 'street-punk', 1))
    s.pc.inventory!.push({ id: 'g1', itemId: 'grenade-frag', name: 'Frag Grenade', kind: 'explosive', qty: 1, equipped: false })
    const r = run(s, { type: 'combat.throw' })
    const e = r.events.find(x => x.type === 'GrenadeThrown') as { hit: boolean }
    expect(e).toBeDefined()
    expect(r.state.pc.inventory!.some(i => i.id === 'g1')).toBe(false)
    if (e.hit) expect(r.events.some(x => x.type === 'DamageDealt' && x.attacker === 'pc')).toBe(true)
  })
  it('a REF 8 character dodges bullets sometimes', () => {
    let dodged = 0
    for (let seed = 1; seed < 30; seed++) {
      let s = createInitialState('d', seed)
      s.pc.stats.REF = 9
      s.pc.skills.find(k => k.name === 'Evasion')!.level = 8
      s = run(s, { type: 'npc.spawn', template: 'street-punk', count: 2 }, { type: 'combat.start' }).state
      for (let i = 0; i < 6 && s.combat; i++) { const r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' }); s = r.state; dodged += r.events.filter(x => x.type === 'Dodged').length }
    }
    expect(dodged).toBeGreaterThan(0)
  })
})

describe('crew', () => {
  it('hired muscle fights on your side and leaves when the contract ends', () => {
    let s = createInitialState('c', 4)
    s.pc.eddies = 2000
    s = run(s, { type: 'crew.hire', template: 'gang-enforcer', days: 2 }).state
    const ally = s.npcs.find(n => n.ally)!
    expect(s.pc.eddies).toBe(2000 - 240)
    s = run(s, { type: 'npc.spawn', template: 'street-punk', count: 2 }, { type: 'combat.start' }).state
    expect(s.combat!.order.some(c => c.id === ally.id)).toBe(true)
    let allyShots = 0
    for (let i = 0; i < 40 && s.combat; i++) {
      const r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' })
      s = r.state
      allyShots += r.events.filter(e => e.type === 'AttackRolled' && e.attacker === ally.id).length
      expect(r.events.some(e => e.type === 'AttackRolled' && e.attacker === ally.id && e.target === 'pc')).toBe(false)
    }
    expect(allyShots).toBeGreaterThan(0)
    s = run(s, { type: 'rest', days: 3 }).state
    expect(s.crew ?? []).toHaveLength(0)
  })
  it('a crew makes hard fights winnable', () => {
    let alone = 0, crewed = 0
    for (let seed = 1; seed <= 40; seed++) {
      for (const withCrew of [false, true]) {
        let s = createInitialState('c', seed)
        s.pc.eddies = 5000
        if (withCrew) s = run(s, { type: 'crew.hire', template: 'gang-enforcer', days: 1 }, { type: 'crew.hire', template: 'gang-enforcer', days: 1 }).state
        s = run(s, { type: 'npc.spawn', template: 'gang-lieutenant', count: 1 }, { type: 'npc.spawn', template: 'street-punk', count: 2 }, { type: 'combat.start' }).state
        let won = false
        for (let i = 0; i < 80 && s.combat; i++) {
          let r
          try { r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.attack' }) } catch { r = run(s, { type: 'combat.advance' }) }
          s = r.state
          if (r.events.some(e => e.type === 'CombatEnded' && e.outcome !== 'defeat')) won = true
        }
        if (won) { if (withCrew) crewed++; else alone++ }
      }
    }
    expect(crewed).toBeGreaterThan(alone)
  })
  it('only friends join for free', () => {
    let { state: s } = run(createInitialState('c', 1), { type: 'npc.add', name: 'Rosa', attitude: 'neutral' })
    expect(() => run(s, { type: 'crew.recruit', id: s.npcs[0]!.id })).toThrow(/friendly/)
    s = run(s, { type: 'npc.update', id: s.npcs[0]!.id, attitude: 'friendly' }, { type: 'crew.recruit', id: s.npcs[0]!.id }).state
    expect(s.crew).toHaveLength(1)
  })
})

describe('solo play balance', () => {
  it('last chance: once a day, Luck turns a death into being taken out', () => {
    let saved = 0
    for (let seed = 1; seed < 40 && !saved; seed++) {
      let s = createInitialState('lc', seed)
      s.pc.hp = 2; s.pc.armor = { head: 0, body: 0 }
      s = run(s, { type: 'npc.spawn', template: 'cyberpsycho', count: 1 }, { type: 'combat.start' }).state
      for (let i = 0; i < 40 && s.combat; i++) {
        const r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' })
        s = r.state
        if (r.events.some(e => e.type === 'LastChance')) { saved++; expect(s.pc.dead).toBeFalsy(); expect(s.pc.luck).toBe(0); expect(s.pc.hp).toBe(1) }
      }
    }
    expect(saved).toBe(1)
  })
})

describe('allies', () => {
  const rich = (seed = 1) => { const s = createInitialState('al', seed); s.pc.eddies = 10_000; s.pc.rep = 10; return s }
  it('named allies cost their own rate, need rep, and are one person', () => {
    const poor = createInitialState('al', 1); poor.pc.eddies = 10_000
    expect(() => run(poor, { type: 'crew.hire', template: 'ally-grit', days: 1 })).toThrow(/rep 2/)
    let s = run(rich(), { type: 'crew.hire', template: 'ally-mags', days: 2 }).state
    expect(s.pc.eddies).toBe(10_000 - 300)
    expect(s.npcs.filter(n => n.name === 'Mags Okonkwo')).toHaveLength(1)
    expect(() => run(s, { type: 'crew.hire', template: 'ally-mags', days: 1 })).toThrow(/already/)
  })
  it('a face helps you talk (+2), a driver makes crossing town free', () => {
    let s = run(rich(), { type: 'crew.hire', template: 'ally-dante', days: 1 }, { type: 'crew.hire', template: 'ally-vee', days: 1 }).state
    const c = run(s, { type: 'check', skill: 'Persuasion', dv: 15 }).events.find(e => e.type === 'CheckRolled') as { bonusFrom?: string }
    expect(c.bonusFrom).toMatch(/Dante/)
    s = run(s, { type: 'location.add', name: 'A', district: 'North', enter: true }, { type: 'location.add', name: 'B', district: 'South' }).state
    const eb = s.pc.eddies
    s = run(s, { type: 'location.enter', id: s.locations[1]!.id }).state
    expect(s.pc.eddies).toBe(eb)
  })
  it('a medic patches you up mid-fight; a hacker blinds an enemy', () => {
    let healed = 0, blinded = 0
    for (let seed = 1; seed < 25; seed++) {
      let s = run(rich(seed), { type: 'crew.hire', template: 'ally-mags', days: 1 }, { type: 'crew.hire', template: 'ally-kestrel', days: 1 }).state
      s.pc.hp = 15
      s = run(s, { type: 'npc.spawn', template: 'gang-enforcer', count: 2 }, { type: 'combat.start' }).state
      for (let i = 0; i < 20 && s.combat; i++) {
        const r = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.cover' })
        s = r.state
        healed += r.events.filter(e => e.type === 'AllyHelped' && e.name.startsWith('Mags')).length
        blinded += r.events.filter(e => e.type === 'AllyHelped' && e.name === 'Kestrel').length
      }
    }
    expect(healed).toBeGreaterThan(0)
    expect(blinded).toBeGreaterThan(0)
  })
  it('allies who won\'t take money: meet them, win them over, recruit them', () => {
    let s = rich()
    expect(() => run(s, { type: 'crew.hire', template: 'ally-kid', days: 1 })).toThrow(/won't work for money/)
    s = run(s, { type: 'ally.meet', template: 'ally-kid' }).state
    const pip = s.npcs.find(n => n.name === 'Pip')!
    expect(() => run(s, { type: 'crew.recruit', id: pip.id })).toThrow(/friendly/)
    s = run(s, { type: 'npc.update', id: pip.id, attitude: 'friendly' }, { type: 'crew.recruit', id: pip.id }).state
    expect(s.crew).toHaveLength(1)
  })
  it('friendly locals sometimes step in, and go home after the fight', () => {
    let stepped = 0
    for (let seed = 1; seed < 30; seed++) {
      let s = run(createInitialState('al', seed), { type: 'location.add', name: 'Bar', enter: true }).state
      s = run(s, { type: 'npc.add', name: 'Barkeep', attitude: 'allied', locationId: s.locations[0]!.id }).state
      const r = run(s, { type: 'npc.spawn', template: 'street-punk', count: 1 }, { type: 'combat.start' })
      s = r.state
      if (r.events.some(e => e.type === 'AllyHelped' && e.name === 'Barkeep')) stepped++
      for (let i = 0; i < 30 && s.combat; i++) { try { s = run(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.attack' }).state } catch { s = run(s, { type: 'combat.advance' }).state } }
      expect(s.npcs.find(n => n.name === 'Barkeep')!.ally).toBeFalsy()
    }
    expect(stepped).toBeGreaterThan(5)
  })
})
