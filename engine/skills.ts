import type { Stat } from './types'

/** Common skills and their linked stat, used for untrained (level 0) checks when the sheet lacks them. */
export const COMMON_SKILLS: Record<string, Stat> = {
  'Perception': 'INT', 'Tracking': 'INT', 'Education': 'INT', 'Library Search': 'INT', 'Deduction': 'INT',
  'Criminology': 'INT', 'Cryptography': 'INT', 'Local Expert': 'INT', 'Tactics': 'INT', 'Gamble': 'INT',
  'Business': 'INT', 'Bureaucracy': 'INT', 'Wilderness Survival': 'INT', 'Lip Reading': 'INT', 'Science': 'INT',
  'Concentration': 'WILL', 'Endurance': 'WILL', 'Resist Torture/Drugs': 'WILL',
  'Athletics': 'DEX', 'Brawling': 'DEX', 'Evasion': 'DEX', 'Melee Weapon': 'DEX', 'Stealth': 'DEX',
  'Contortionist': 'DEX', 'Dance': 'DEX', 'Martial Arts': 'DEX',
  'Handgun': 'REF', 'Shoulder Arms': 'REF', 'Autofire': 'REF', 'Heavy Weapons': 'REF', 'Archery': 'REF',
  'Driving': 'REF', 'Pilot Air Vehicle': 'REF', 'Riding': 'REF',
  'Acting': 'COOL', 'Bribery': 'COOL', 'Interrogation': 'COOL', 'Intimidation': 'COOL', 'Persuasion': 'COOL',
  'Streetwise': 'COOL', 'Trading': 'COOL', 'Wardrobe & Style': 'COOL', 'Personal Grooming': 'COOL',
  'Conversation': 'EMP', 'Human Perception': 'EMP',
  'Basic Tech': 'TECH', 'Cybertech': 'TECH', 'Electronics/Security Tech': 'TECH', 'First Aid': 'TECH',
  'Forgery': 'TECH', 'Pick Lock': 'TECH', 'Pick Pocket': 'TECH', 'Weaponstech': 'TECH', 'Demolitions': 'TECH',
  'Land Vehicle Tech': 'TECH', 'Paramedic': 'TECH', 'Photography/Film': 'TECH',
}

export function statForSkill(name: string): Stat | undefined {
  const key = Object.keys(COMMON_SKILLS).find(k => k.toLowerCase() === name.toLowerCase())
  return key ? COMMON_SKILLS[key] : undefined
}
