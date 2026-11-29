import { createRng } from './rng'
import { hpFromStats, humanityFromStats } from './rules'
import { newShuffledDeck } from './solo/deck'
import type { GameState, PlayerCharacter } from './types'

export const DEFAULT_ORACLE = 'street.oracle'
export const CHAOS_MIN = 1
export const CHAOS_MAX = 9

export function createInitialState(campaignName: string, seed: number): GameState {
  const rng = createRng(seed)
  const deck = newShuffledDeck(rng)
  return {
    version: 1,
    campaignName,
    turn: 0,
    rngState: rng.state(),
    chaos: 5,
    deck,
    scene: null,
    scenes: [],
    threads: [],
    npcs: [],
    date: '2045-01-01',
    idCounter: 0,
    settings: { oracle: DEFAULT_ORACLE },
    pc: defaultPc(),
    combat: null,
    world: null,
    factions: [],
    locations: [],
  }
}

export const clampChaos = (n: number) => Math.min(CHAOS_MAX, Math.max(CHAOS_MIN, n))

/** Upgrade states saved by older versions. */
export function migrateState(s: GameState): GameState {
  s.settings ??= { oracle: DEFAULT_ORACLE }
  s.pc ??= defaultPc()
  s.pc.weapons ??= defaultPc().weapons
  s.combat ??= null
  s.world ??= null
  s.factions ??= []
  s.locations ??= []
  s.pc.armorMax ??= { ...s.pc.armor }
  s.pc.injuries ??= []
  s.pc.eddies ??= 500
  s.pc.inventory ??= []
  s.pc.lifestyle ??= { name: 'Cube hotel', rent: 500 }
  s.pc.roleRank ??= 4
  s.pc.roleId ??= s.pc.role.toLowerCase().replace(/[^a-z]/g, '') || 'solo'
  s.pc.luck ??= s.pc.stats.LUCK
  s.pc.luckPrepared ??= 0
  s.pc.ip ??= 0
  s.pc.humanity ??= humanityFromStats(s.pc.stats)
  s.pc.cyberware ??= []
  s.stealth ??= null
  for (const f of s.factions) f.clock ??= { filled: 1, size: 6, moves: 0 }
  return s
}

/** RED-style HP: 10 + 5 × ceil((BODY + WILL) / 2) */
/** HP from the rules' formula (house: 10 + 5 × ceil((BODY + WILL) / 2)). Other stats default to 5 if the formula uses them. */
export const hpFor = (body: number, will: number, stats?: Record<string, number>) => hpFromStats({ INT: 5, REF: 5, DEX: 5, TECH: 5, COOL: 5, LUCK: 5, MOVE: 5, EMP: 5, ...stats, BODY: body, WILL: will } as never)

/** An original starter character so checks work out of the box. Edit it in the Character panel. */
export function defaultPc(): PlayerCharacter {
  const stats = { INT: 6, REF: 7, DEX: 6, TECH: 5, COOL: 6, WILL: 5, LUCK: 5, MOVE: 6, BODY: 6, EMP: 5 }
  const hp = hpFor(stats.BODY, stats.WILL, stats)
  return {
    name: 'Nyx', role: 'Solo', roleId: 'solo', roleRank: 4, luck: stats.LUCK, luckPrepared: 0, ip: 0, humanity: humanityFromStats(stats), cyberware: [], stats, hp, maxHp: hp, armor: { head: 11, body: 11 }, armorMax: { head: 11, body: 11 }, injuries: [], notes: '',
    eddies: 500, lifestyle: { name: 'Cube hotel', rent: 500 },
    inventory: [
      { id: 'start-medkit', itemId: 'med-kit', name: 'Med Kit', kind: 'consumable', qty: 1, equipped: false },
      { id: 'start-ammo', itemId: 'ammo-pistol', name: 'Pistol Ammo (box)', kind: 'ammo', qty: 4, equipped: false },
    ],
    weapons: [
      { name: 'Heavy Pistol', skill: 'Handgun', damage: '3d6', rof: 2, class: 'handgun' },
      { name: 'Combat Knife', skill: 'Melee Weapon', damage: '1d6', rof: 2, class: 'melee' },
      { name: 'Fists', skill: 'Brawling', damage: '1d6', rof: 2, class: 'brawl' },
    ],
    skills: [
      { name: 'Handgun', stat: 'REF', level: 6 },
      { name: 'Shoulder Arms', stat: 'REF', level: 4 },
      { name: 'Brawling', stat: 'DEX', level: 4 },
      { name: 'Melee Weapon', stat: 'DEX', level: 4 },
      { name: 'Evasion', stat: 'DEX', level: 6 },
      { name: 'Athletics', stat: 'DEX', level: 4 },
      { name: 'Stealth', stat: 'DEX', level: 4 },
      { name: 'Perception', stat: 'INT', level: 5 },
      { name: 'Concentration', stat: 'WILL', level: 3 },
      { name: 'Persuasion', stat: 'COOL', level: 3 },
      { name: 'Interrogation', stat: 'COOL', level: 3 },
      { name: 'Streetwise', stat: 'COOL', level: 4 },
      { name: 'Human Perception', stat: 'EMP', level: 3 },
      { name: 'Driving', stat: 'REF', level: 3 },
      { name: 'First Aid', stat: 'TECH', level: 3 },
      { name: 'Basic Tech', stat: 'TECH', level: 2 },
      { name: 'Tactics', stat: 'INT', level: 4 },
      { name: 'Local Expert', stat: 'INT', level: 3 },
    ],
  }
}
