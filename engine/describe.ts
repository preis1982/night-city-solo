import type { GameEvent, GameState } from './types'

/** One-line, human/LLM-readable rendering of an engine event. */
export function describeEvent(e: GameEvent, s?: GameState): string {
  const npc = (id: string) => s?.npcs.find(n => n.id === id)?.name ?? id
  const thread = (id: string) => s?.threads.find(t => t.id === id)?.title ?? id
  switch (e.type) {
    case 'CampaignStarted': return `Campaign "${e.name}" begins.`
    case 'OracleYesNo': return `Oracle${e.question ? ` — "${e.question}"` : ''} (${e.likelihood}): ${e.answer}${e.modifier ? `, ${e.modifier}…` : ''} [d6 ${e.answerDie} vs ${e.threshold}+, mod ${e.modDie}]`
    case 'OracleHow': return `How${e.question ? ` — "${e.question}"` : ''}: ${e.result} [d6 ${e.die}]`
    case 'FocusDrawn': return `${cap(e.table)} focus: ${e.result} (${e.domain}) [${e.card}]`
    case 'JokerDrawn': return 'Joker drawn! Deck reshuffled, random event incoming.'
    case 'DeckShuffled': return `Deck shuffled (${e.reason}).`
    case 'RandomEvent': return `Random event: ${e.action} (${e.actionDomain}) involving ${e.topic} (${e.topicDomain})`
    case 'GmMove': return `GM ${e.kind} move: ${e.result} [d6 ${e.die}]`
    case 'SceneOpened': return `Scene ${e.no} "${e.title}"${e.intent ? ` — intent: ${e.intent}` : ''}. Complication: ${e.complication}.${e.altered ? ` ALTERED: ${e.altered}.` : ''}`
    case 'SceneClosed': return `Scene ${e.no} closed. Chaos ${e.chaosDelta >= 0 ? '+' : ''}${e.chaosDelta} → ${e.chaos}.`
    case 'ChaosChanged': return `Chaos ${e.from} → ${e.to}.`
    case 'ThreadAdded': return `New thread: ${e.title}`
    case 'TimeChanged': return `It's ${e.to} now (${e.reason}).`
    case 'Travelled': return `To ${e.to} by ${e.how}${e.cost ? `, ${e.cost}eb` : ''}.`
    case 'ContactCalled': return `Called ${e.name} (${e.ask === 'info' ? 'asking around' : 'asking a favour'}): ${e.result}.`
    case 'AllyHelped': return `${e.name} ${e.what}.`
    case 'AllyMet': return `${e.name} is around${e.where ? ` at ${e.where}` : ''}: win them over and they might join you.`
    case 'EncounterScaled': return e.to < e.from ? `(Only ${e.to} ${e.template}${e.to > 1 ? 's' : ''} instead of ${e.from}: scaled to your strength.)` : e.to > e.from ? `(${e.to} ${e.template}s instead of ${e.from}: they saw your crew coming.)` : `(${e.template} scaled to your strength.)`
    case 'LastChance': return `LAST CHANCE: you burn ${e.luckSpent} Luck and cling on. You don't die today.`
    case 'Flatlined': return `${e.name} FLATLINES${e.killedBy ? `, killed by ${e.killedBy}` : ''}. The city doesn't stop.`
    case 'Succession': return `${e.fallen} is remembered. ${e.next} picks up where they left off.`
    case 'GuardsRadioed': return `${e.by} radios it in (${e.what}): ${e.called.join(', ')} ${e.called.length > 1 ? 'are' : 'is'} coming to look.`
    case 'ClockTicked': return `${e.known ? e.name : 'Someone'} ${e.to > e.from ? 'moves closer to their goal' : 'is set back'} (${e.to}/${e.size}: ${e.reason}).`
    case 'FactionMoved': return `${e.known ? e.name : 'A faction you don\'t know yet'} makes a move${e.known ? `: ${e.goal}` : ''}.${e.threadLost ? ` "${e.threadLost}" is lost to them.` : ''}`
    case 'HeatChanged': return `Heat with ${e.name} ${e.from} → ${e.to} (${e.reason}).`
    case 'HeatTrouble': return `The heat catches up: ${e.text}.`
    case 'CrewJoined': return `${e.name} is with you${e.until ? ` until ${e.until}` : ''}${e.fee ? ` (${e.fee}eb paid)` : ''}.`
    case 'CrewLeft': return `${e.name} leaves the crew (${e.reason}).`
    case 'Reloaded': return `Reloaded the ${e.weapon} (${e.ammo}${e.ap ? ': armor-piercing' : ''}).`
    case 'OutOfAmmo': return `Click. The ${e.weapon} is empty.`
    case 'Autofire': return `Autofire with the ${e.weapon} at ${e.targetName}: ${e.total} vs DV ${e.dv}, ${e.hit ? `hit ×${e.multiplier}` : 'miss'}.`
    case 'Suppressed': return `Suppressive fire with the ${e.weapon}${e.pinned.length ? `: ${e.pinned.join(', ')} pinned down` : ''}${e.held.length ? `${e.pinned.length ? ';' : ':'} ${e.held.join(', ')} hold their nerve` : ''}.`
    case 'GrenadeThrown': return `${e.item} at ${e.targetName}: ${e.total} vs DV ${e.dv}, ${e.hit ? `lands${e.caught.length ? ` — caught: ${e.caught.join(', ')}` : ''}` : 'goes wide'}.`
    case 'Pinned': return `${e.name} is blinded and deafened.`
    case 'Dodged': return `${e.name} twists out of the line of fire (dodge ${e.total}).`
    case 'TakenOut': return e.fate === 'finished' ? `${e.by} moves in to finish the job.` : e.fate === 'robbed' ? `Taken out. ${e.by}'s crew strips you and leaves you bleeding${e.lost.length ? ` (lost: ${e.lost.join(', ')})` : ''}. You come to later, 1 HP.` : `Taken out and taken in by ${e.by}. You wake in a cell, 1 HP${e.lost.length ? `; confiscated: ${e.lost.join(', ')}` : ''}.`
    case 'GearRecovered': return e.items.length ? `Gear back: ${e.items.join(', ')}.` : 'Nothing of yours left to recover.'
    case 'ThreadPlanned': return `"${e.title}" — to finish it: ${e.steps.join(' → ')}`
    case 'ThreadStepDone': return `"${e.title}": ✓ ${e.step}${e.how ? ` (${e.how})` : ''}${e.left ? ` — ${e.left} step${e.left > 1 ? 's' : ''} left` : ''}`
    case 'ThreadPathFailed': return `"${e.title}": ✗ ${e.path} — that way is closed now.${e.pathsLeft ? ` ${e.pathsLeft} other way${e.pathsLeft > 1 ? 's' : ''} left` : ''}${e.canImprovise ? `${e.pathsLeft ? ', or' : ' Only'} a plan of your own` : ''}${!e.pathsLeft && !e.canImprovise ? ' No way left through this step.' : ''}`
    case 'ThreadStepFailed': return `"${e.title}": "${e.step}" botched; moving on without it.`
    case 'ThreadSetback': return `"${e.title}": SETBACK at "${e.step}". Only the hard way is left.`
    case 'ThreadDeadEnd': return `"${e.title}": DEAD END — ${e.why}.${e.fallout ? ` Fallout: "${e.fallout}"` : ''}`
    case 'ThreadUpdated': return `Thread "${thread(e.id)}": ${e.status}, progress ${e.progress}${e.note ? ` — ${e.note}` : ''}`
    case 'NpcAdded': return `New NPC: ${e.name}${e.role ? ` (${e.role})` : ''}`
    case 'NpcNoted': return `${npc(e.id)}: ${e.note}`
    case 'DiceRolled': return `${e.label ? `${e.label}: ` : ''}${e.expr} → ${e.total} [${e.rolls.join(', ')}]`
    case 'TableRolled': return `${e.tableName}: ${e.text}${e.domain ? ` (${e.domain})` : ''}`
    case 'OracleAsked': return `Oracle${e.question ? ` — "${e.question}"` : ''} (${e.likelihoodLabel}): ${e.result}${e.modifier ? ` ${e.modifier}` : ''} [${e.dice} ${e.roll}${e.modifierRoll ? `, mod ${e.modifierRoll}` : ''}]`
    case 'NpcSpawned': return `Spawned ${e.names.join(', ')} (${e.tier}, ${e.hp} HP)`
    case 'SettingsChanged': return `Oracle set to ${e.settings.oracle}.`
    case 'PlayerActed': return `▶ ${e.text}`
    case 'CheckRolled': return `${e.who} — ${e.skill} check${e.reason ? ` (${e.reason})` : ''}: ${e.stat} ${e.statValue} + ${e.skill} ${e.skillLevel}${e.penalty ? ` − ${e.penalty} (${e.penaltyWhy})` : ''}${e.bonus ? ` + ${e.bonus} (${e.bonusFrom})` : ''}${e.luck ? ` + ${e.luck} luck` : ''} + d10 ${e.d10}${e.rolls.length > 1 ? ` [${e.rolls.join(e.crit === 'success' ? '+' : '−')}]` : ''} = ${e.total} vs DV ${e.dv}${e.difficulty ? ` (${e.difficulty})` : ''} → ${e.success ? 'SUCCESS' : 'FAILURE'} by ${Math.abs(e.margin)}${e.crit ? `, critical ${e.crit}` : ''}`
    case 'PcUpdated': return `Character sheet updated (${e.name}).`
    case 'CombatStarted': return `FIGHT! Initiative: ${e.order.map(o => `${o.name} ${o.initiative}`).join(', ')}`
    case 'TurnStarted': return `Round ${e.round}: ${e.name}'s turn`
    case 'AttackRolled': {
      const def = e.defense.kind === 'dv' ? `DV ${e.defense.dv} (${e.defense.band}${e.defense.cover ? ', cover' : ''})` : `evade ${e.defense.total}`
      return `${e.attackerName} attacks ${e.targetName} with ${e.weapon}${e.aim === 'head' ? ' (aimed at the head)' : ''}: ${e.base}${e.penalty ? ` −${e.penalty}` : ''} + d10 ${e.d10} = ${e.total} vs ${def} → ${e.hit ? 'HIT' : 'MISS'}`
    }
    case 'DamageDealt': return `${e.targetName} takes ${e.hpLoss} damage (${e.dice} [${e.rolls.join(',')}] = ${e.raw} vs SP ${e.sp}${e.halvedArmor ? ' halved' : ''}${e.location === 'head' ? ', head ×2' : ''})${e.crit ? `, CRITICAL INJURY: ${e.crit}` : ''} → ${e.hpAfter}/${e.maxHp} HP, ${e.state}`
    case 'Moved': return `${e.name}: ${e.from} → ${e.to}`
    case 'TookCover': return `${e.name} takes cover`
    case 'NpcDecision': return `${e.name} ${e.decision}`
    case 'NpcFled': return `${e.name} breaks and runs!`
    case 'DeathSave': return `Death save: d10 ${e.roll} vs ≤${e.target} → ${e.survived ? 'still breathing' : 'FLATLINED'}`
    case 'CombatEnded': return `Fight over: ${e.outcome}`
    case 'InjuryAdded': return `Critical injury: ${e.name}`
    case 'SceneSummarized': return `Scene ${e.no} summary updated.`
    case 'SceneDigested': return `(scene notes updated through turn ${e.throughTurn})`
    case 'CyberInstalled': return `Installed ${e.name} (−${e.humanityLoss} Humanity)`
    case 'HumanityChanged': return `Humanity ${e.amount >= 0 ? '+' : ''}${e.amount} → ${e.humanity}/${e.max} (${e.reason})`
    case 'HumanityThreshold': return `Humanity: ${e.state.toUpperCase()}: ${e.text}`
        case 'InfiltrationStarted': return `Infiltration: ${e.objective} (${e.security} security, ${e.stages} stages, ${e.guards} guards)`
    case 'StealthAttempt': return `Stage ${e.stage} "${e.stageTitle}": ${e.approach} (${e.skill}) vs DV ${e.dv} → ${e.success ? 'SUCCESS' : 'FAILURE'}; alert ${e.alertBefore} → ${e.alertAfter}`
    case 'StealthMoved': return `Creeps to (${e.to.x},${e.to.y})${e.exposed ? ' — in view of a guard' : ''}`
    case 'Detection': return `${e.guardName} ${e.success ? 'looks right past you' : e.spotted ? 'SPOTS you' : 'notices something'} (Stealth ${e.total} vs DV ${e.dv})`
    case 'Takedown': return `${e.success ? (e.lethal ? 'Silent kill' : 'Takedown') : 'Failed takedown'} on ${e.targetName}${e.fromBehind ? ' from behind' : ''}${e.saw.length ? `; seen by ${e.saw.join(', ')}` : ''}${e.heard.length ? `; heard by ${e.heard.join(', ')}` : ''}`
    case 'BodyFound': return `${e.byName} finds ${e.bodyName}`
    case 'Distraction': return e.success ? `Distraction works${e.drawn.length ? `: ${e.drawn.join(', ')} go to look` : ''}` : 'The distraction draws attention to you'
    case 'GuardConvinced': return `${e.guardName} ${e.success ? (e.how === 'bribe' ? 'takes the money and looks away' : 'buys the story') : 'isn\'t buying it'}`
        case 'StageCleared': return `Stage ${e.stage} cleared: ${e.title}${e.next ? ` · next: ${e.next}` : ''}`
    case 'AlertChanged': return `Alert ${e.from} → ${e.to} (${e.level}): ${e.reason}`
    case 'InfiltrationEnded': return e.outcome === 'done' ? `Objective reached: ${e.objective}` : e.outcome === 'aborted' ? `Infiltration abandoned: ${e.objective}` : `Infiltration blown: the guards know you're here`
        case 'LuckSpent': return e.amount ? `Luck +${e.amount} on ${e.on} (${e.left} left)` : `Luck: ${e.on}`
    case 'LuckRefilled': return `Luck refilled to ${e.luck}`
    case 'IpAwarded': return `+${e.amount} IP (${e.reason}) → ${e.total}`
    case 'Improved': return `${e.what}: ${e.from} → ${e.to} (−${e.cost} IP, ${e.ipLeft} left)`
        case 'MoneyChanged': return `${e.amount > 0 ? '+' : ''}${e.amount}eb (${e.reason}) → ${e.balance}eb`
    case 'ItemGained': return `Gained ${e.name}${e.qty > 1 ? ` ×${e.qty}` : ''} (${e.reason})`
    case 'ItemLost': return `${e.reason === 'used' ? 'Used' : e.reason === 'sold' ? 'Sold' : 'Lost'} ${e.name}${e.qty > 1 ? ` ×${e.qty}` : ''}`
    case 'ItemEquipped': return `Equipped ${e.name} (${e.detail})`
    case 'DebtWarning': return `In debt: ${e.balance}eb (${e.reason})`
        case 'MapSet': return e.source === 'saved' ? `Map: ${e.place ?? 'this place'} as you left it.` : `Map drawn${e.place ? ` for ${e.place}` : ''}: ${e.w}×${e.h}, ${e.features} features${e.notes?.length ? ` (${e.notes.length} prop${e.notes.length > 1 ? 's' : ''} moved aside to keep paths open)` : ''}.`
    case 'TokenMoved': return `${e.name} moves (${e.from.x},${e.from.y}) → (${e.to.x},${e.to.y})`
    case 'WorldCreated': return `World created: ${e.factions} factions, ${e.npcs} people, ${e.locations} places, ${e.threads} threads.`
    case 'LocationEntered': return `${e.firstVisit ? 'Arrived for the first time at' : 'Back at'} ${e.name}`
    case 'LocationAdded': return `New place: ${e.name}`
    case 'VendorSet': return e.vendor ? `${e.name}: ${({ ripperdoc: 'a ripperdoc works here', both: 'gear and a ripperdoc here', gunshop: 'a gun shop', blackmarket: 'a black market (anything, at a price)', general: 'you can buy gear here' } as const)[e.vendor]}.` : `${e.name}: nobody sells anything here.`
    case 'NetrunStarted': return `Jacked into ${e.target} (${e.security} security, ${e.floors} floors deep).`
    case 'NetFloor': return `Net floor ${e.floor}/${e.of}: ${e.node}.`
    case 'TraceChanged': return `Trace ${e.from} → ${e.to}/6 (${e.reason}).`
    case 'IceAttacked': return e.hit ? `${e.ice} hits${e.black ? `: ${e.damage} damage to the brain (HP ${e.hpAfter})` : ': your position flagged'}.` : `${e.ice} lunges and misses.`
    case 'IceDamaged': return `${e.ice} takes ${e.damage}${e.hpLeft <= 0 ? ' and derezzes' : ` (${e.hpLeft} left)`}.`
    case 'NetControl': return `You own the ${e.control}${e.note ? `: ${e.note}` : ''}.`
    case 'NetFile': return e.loot === 'paydata' ? `${e.name}: paydata, worth selling.` : e.loot === 'secret' ? `${e.name}: something someone wanted hidden (the GM decides what).` : `${e.name}: nothing useful.`
    case 'NetrunEnded': return `Netrun ${e.outcome === 'done' ? 'complete' : e.outcome === 'traced' ? 'TRACED' : 'over'}: ${e.note}.`
    case 'CharacterCreated': return `${e.name}, ${e.role}, steps into the city.`
    case 'LifepathRolled': return `A past: ${e.entries.map(x => `${x.label.toLowerCase()} — ${x.text}`).join('; ')}.`
    case 'GigsPosted': return `New work on the board: ${e.offers.map(o => `"${o.title}" (${o.pay}eb, ${'⚠'.repeat(o.risk)})`).join('; ')}`
    case 'GigAccepted': return `Took the job "${e.title}": ${e.pay}eb on delivery, due ${e.deadline}.`
    case 'GigStiffed': return `${e.client} pays half for "${e.title}" and goes quiet. Still owed: ${e.owed}eb.`
    case 'RepChanged': return `Street rep ${e.from} → ${e.to} (${e.reason}).`
    case 'DrugTaken': return `${e.name}: +${e.value} to ${e.skills.join(', ')} for this scene${e.habit ? ' (the habit bites: −1 Humanity)' : ''}.`
    case 'DrugCrash': return `${e.name} wears off: −${e.penalty} to everything this scene.`
    case 'CyberRemoved': return `${e.name} taken out${e.refund ? ` (net ${e.refund}eb)` : ''}.`
        case 'SafehouseSet': return e.safe ? `${e.name} is now a safehouse.` : `${e.name} is no longer safe.`
        case 'LocationNoted': return `${e.name}: ${e.note}`
    case 'NpcMet': return `Met ${e.name}`
    case 'NpcUpdated': return `${e.name}: ${e.changes.join('; ')}`
    case 'FactionUpdated': return `${e.name}: ${e.changes.join('; ')}`
    case 'ThreadRevealed': return `New lead: ${e.title}`
    case 'InjuryTreated': return `Treated: ${e.name}`
    case 'Healed': return e.amount < 0 ? `First aid goes wrong: ${e.amount} HP (${e.hpAfter}/${e.maxHp})` : `${e.source === 'stabilized' ? 'Stabilized' : 'Healed'} +${e.amount} HP (${e.hpAfter}/${e.maxHp})`
    case 'Rested': return `Rested ${e.days} day${e.days > 1 ? 's' : ''} (${e.from} → ${e.to}): +${e.hpGained} HP${e.armorRepaired ? ', armor repaired' : ''}${e.injuriesCleared.length ? `, healed: ${e.injuriesCleared.join(', ')}` : ''}`
  }
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)
