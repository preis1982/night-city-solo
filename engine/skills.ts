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
  'Interface': 'INT',
  'Basic Tech': 'TECH', 'Cybertech': 'TECH', 'Electronics/Security Tech': 'TECH', 'First Aid': 'TECH',
  'Forgery': 'TECH', 'Pick Lock': 'TECH', 'Pick Pocket': 'TECH', 'Weaponstech': 'TECH', 'Demolitions': 'TECH',
  'Land Vehicle Tech': 'TECH', 'Paramedic': 'TECH', 'Photography/Film': 'TECH',
}

export function statForSkill(name: string): Stat | undefined {
  const key = Object.keys(COMMON_SKILLS).find(k => k.toLowerCase() === name.toLowerCase())
  return key ? COMMON_SKILLS[key] : undefined
}

/**
 * The skill an action obviously calls for, from its wording ("hack the cameras" → Electronics/Security Tech).
 * Used to correct the LLM when it picks something unrelated. First match wins; undefined = no clear verb.
 */
const VERB_SKILLS: [RegExp, string[]][] = [
  [/\b(hack|jack in|splice|loop the cameras?|override|bypass the (lock|panel|scanner)|disable (the )?(cameras?|alarm|turret|security))/i, ['Electronics/Security Tech', 'Cybertech', 'Basic Tech', 'Cryptography']],
  [/\b(decrypt|crack the (code|encryption))/i, ['Cryptography', 'Electronics/Security Tech']],
  [/\b(pick\b.{0,20}\block|lockpick)/i, ['Pick Lock']],
  [/\b(sneak|slip (past|through|in)|creep|tail|shadow|unseen|without being seen|vents?\b|crawl)/i, ['Stealth']],
  [/\b(climb|jump|scale|vault|swim|run for|sprint|leap)/i, ['Athletics', 'Contortionist']],
  [/\b(threaten|intimidate|lean on|scare|menace|force (him|her|them|the \w+) to)/i, ['Intimidation', 'Interrogation']],
  [/\b(interrogate|question (him|her|them|the))/i, ['Interrogation', 'Intimidation']],
  [/\b(pose as|pretend|disguise|bluff|lie\b|lying|impersonat|fake (a|an|the)|claim to be)/i, ['Acting', 'Persuasion']],
  [/\b(negotiat|convince|persuade|talk (him|her|them|your way|to)|reason with|charm|haggle|make a deal|win (him|her|them) over|calm)/i, ['Persuasion', 'Conversation', 'Trading', 'Human Perception']],
  [/\b(ask around|word on the street|street contacts|rumou?rs?)/i, ['Streetwise', 'Local Expert', 'Conversation']],
  [/\b(read (him|her|them|the)|tell if .* lying|sense)/i, ['Human Perception']],
  [/\b(search|spot|scan the|locate|look for|find (the|a|where)|notice|watch for)/i, ['Perception', 'Tracking', 'Library Search', 'Human Perception']],
  [/\b(track|follow the trail|trace)/i, ['Tracking', 'Perception', 'Electronics/Security Tech']],
  [/\b(drive|car chase|outrun .* car)/i, ['Driving']],
  [/\b(fly|pilot|av\b)/i, ['Pilot Air Vehicle']],
  [/\b(repair|fix the|jury-rig|rewire)/i, ['Basic Tech', 'Electronics/Security Tech', 'Weaponstech']],
  [/\b(patch up|stabili[sz]e|first aid|treat the wound)/i, ['First Aid', 'Paramedic']],
  [/\b(forge|fake papers|counterfeit)/i, ['Forgery']],
  [/\b(pickpocket|lift (his|her|the) )/i, ['Pick Pocket']],
  [/\b(explosive|blow (up|the)|plant a charge|demolition)/i, ['Demolitions']],
  [/\b(research|dig through records|look up)/i, ['Library Search', 'Education']],
]

export function skillForText(text: string, current?: string): string | undefined {
  for (const [re, skills] of VERB_SKILLS) {
    if (!re.test(text)) continue
    if (current && skills.some(s => s.toLowerCase() === current.toLowerCase())) return current
    return skills[0]
  }
  return undefined
}
