<script setup lang="ts">
import { describeEvent } from '~~/engine/describe'
import type { GameEvent, GameState } from '~~/engine/types'

defineProps<{ e: GameEvent, state: GameState | null, turn: number }>()

/** "Street Pockets: d6=4 → …" → "d6=4"; card tables show the card drawn. */
function tableRoll(first: string | undefined, name: string) {
  if (!first) return ''
  const rest = first.startsWith(`${name}: `) ? first.slice(name.length + 2) : first
  return rest.split(' → ')[0] ?? ''
}
</script>

<template>
  <!-- the player's own action -->
  <div v-if="e.type === 'PlayerActed'" class="player">
    <span class="tag">YOU</span> {{ e.text }}
  </div>

  <!-- skill check -->
  <div v-else-if="e.type === 'CheckRolled'" class="card check" :class="[e.success ? 'win' : 'lose', e.crit && `crit-${e.crit}`]">
    <div class="head">
      <span class="label">{{ e.skill }} check</span>
      <span v-if="e.reason" class="reason">— {{ e.reason }}</span>
    </div>
    <div class="body">
      <div class="math">
        <span class="part"><small>{{ e.stat }}</small>{{ e.statValue }}</span>
        <span class="op">+</span>
        <span class="part"><small>{{ e.skill }}</small>{{ e.skillLevel }}</span>
        <template v-if="e.penalty"><span class="op">−</span><span class="part pen" :title="e.penaltyWhy"><small>{{ e.penaltyWhy }}</small>{{ e.penalty }}</span></template>
        <span class="op">+</span>
        <span class="part die" :class="e.crit && `crit-${e.crit}`">
          <small>d10</small>{{ e.rolls[0] }}<template v-if="e.rolls.length > 1"><span class="explode">{{ e.crit === 'success' ? '+' : '−' }}{{ e.rolls[1] }}</span></template>
        </span>
        <span class="op">=</span>
        <span class="total">{{ e.total }}</span>
        <span class="op">vs</span>
        <span class="part"><small>DV{{ e.difficulty ? ` · ${e.difficulty}` : '' }}</small>{{ e.dv }}</span>
      </div>
      <div class="verdict">
        {{ e.success ? 'SUCCESS' : 'FAILURE' }}
        <small>{{ e.margin >= 0 ? '+' : '' }}{{ e.margin }}</small>
        <span v-if="e.crit" class="critbadge">{{ e.crit === 'success' ? 'CRITICAL!' : 'FUMBLE' }}</span>
      </div>
    </div>
  </div>

  <!-- oracle -->
  <div v-else-if="e.type === 'OracleAsked'" class="card oracle" :class="e.answer">
    <div class="head">
      <span class="label">Oracle</span>
      <span class="reason">{{ e.likelihoodLabel }} · {{ e.dice }} → {{ e.roll }}</span>
    </div>
    <div class="body">
      <span class="q">{{ e.question || '(question)' }}</span>
      <span class="verdict">{{ e.result }}<template v-if="e.modifier"> {{ e.modifier }}</template></span>
    </div>
  </div>

  <!-- table -->
  <div v-else-if="e.type === 'TableRolled'" class="card table">
    <div class="head">
      <span class="label">🎲 Table</span>
      <NuxtLink class="tname" :to="{ path: '/compendium', query: { tab: 'tables' }, hash: `#t-${e.tableId}` }" title="open this table in the compendium">{{ e.tableName }}</NuxtLink>
      <span class="who" :class="e.by ?? 'gm'">{{ e.by === 'cue' ? 'rolled on cue' : e.by === 'you' ? 'you rolled it' : 'the GM rolled it' }}</span>
      <span v-if="e.domain" class="domain">{{ e.domain }}</span>
    </div>
    <div v-if="e.reason" class="why">why: {{ e.reason }}</div>
    <div class="tbody">
      <span class="dice">{{ tableRoll(e.trace[0], e.tableName) }}</span>
      <span class="result">{{ e.text }}</span>
    </div>
    <div v-if="e.trace.length > 1" class="sub"><div v-for="(t, i) in e.trace.slice(1)" :key="i">↳ {{ t.trim() }}</div></div>
    <div class="body"><slot /></div>
  </div>

  <!-- spawn -->
  <div v-else-if="e.type === 'NpcSpawned'" class="card spawn">
    <div class="head"><span class="label">Hostiles</span><span v-if="e.reason" class="reason">— {{ e.reason }}</span></div>
    <div class="body"><span>{{ e.names.join(', ') }}</span><span class="dim">{{ e.tier }} · {{ e.hp }} HP</span></div>
  </div>

  <!-- combat -->
  <div v-else-if="e.type === 'CombatStarted'" class="card fight">
    <div class="head"><span class="label">Fight!</span><span class="reason">initiative = REF + d10</span></div>
    <div class="body inits">
      <span v-for="o in e.order" :key="o.id" :class="{ me: o.id === 'pc' }">{{ o.name }} <b>{{ o.initiative }}</b> <small>{{ o.band }}</small></span>
    </div>
  </div>

  <div v-else-if="e.type === 'AttackRolled'" class="card attack" :class="[e.hit ? 'win' : 'lose', e.attacker === 'pc' ? 'mine' : 'theirs']">
    <div class="head">
      <span class="label">{{ e.attackerName }} → {{ e.targetName }}</span>
      <span class="reason">{{ e.weapon }}{{ e.aim === 'head' ? ' · headshot' : '' }}</span>
    </div>
    <div class="body">
      <div class="math">
        <span class="part"><small>{{ e.skill }}</small>{{ e.base }}</span>
        <template v-if="e.penalty"><span class="op">−</span><span class="part"><small>penalty</small>{{ e.penalty }}</span></template>
        <span class="op">+</span>
        <span class="part die"><small>d10</small>{{ e.rolls[0] }}<span v-if="e.rolls.length > 1" class="explode">{{ e.d10 > e.rolls[0]! ? '+' : '−' }}{{ e.rolls[1] }}</span></span>
        <span class="op">=</span>
        <span class="total">{{ e.total }}</span>
        <span class="op">vs</span>
        <span v-if="e.defense.kind === 'dv'" class="part"><small>DV · {{ e.defense.band }}{{ e.defense.cover ? ' · cover' : '' }}</small>{{ e.defense.dv }}</span>
        <span v-else class="part"><small>evade</small>{{ e.defense.total }}</span>
      </div>
      <div class="verdict">{{ e.hit ? 'HIT' : 'MISS' }}</div>
    </div>
  </div>

  <div v-else-if="e.type === 'DamageDealt'" class="card damage" :class="{ hurtme: e.target === 'pc' }">
    <div class="body">
      <span>
        <span class="dmgdice">{{ e.dice }} [{{ e.rolls.join(' ') }}] = {{ e.raw }}</span>
        <span class="dim"> − SP {{ e.sp }}{{ e.halvedArmor ? ' (halved)' : '' }}{{ e.location === 'head' ? ' · head ×2' : '' }}{{ e.ablated ? ' · armor worn' : '' }}</span>
      </span>
      <span class="verdict">
        <template v-if="e.hpLoss">−{{ e.hpLoss }} HP</template><template v-else>armor holds</template>
        <small>{{ e.targetName }} {{ e.hpAfter }}/{{ e.maxHp }} · {{ e.state }}</small>
        <span v-if="e.crit" class="critbadge">{{ e.crit }}</span>
      </span>
    </div>
  </div>

  <div v-else-if="e.type === 'CombatEnded'" class="card fightend" :class="e.outcome">
    <div class="body"><span class="label">Fight over</span><span class="verdict">{{ e.outcome.toUpperCase() }}</span></div>
  </div>

  <div v-else-if="e.type === 'Healed'" class="card healcard" :class="{ bad: e.amount < 0 }">
    <div class="body">
      <span class="label">{{ e.source === 'stabilized' ? 'Stabilized' : e.amount < 0 ? 'First aid botched' : 'First aid' }}</span>
      <span class="verdict">{{ e.amount >= 0 ? '+' : '' }}{{ e.amount }} HP <small>{{ e.hpAfter }}/{{ e.maxHp }}</small></span>
    </div>
  </div>

  <div v-else-if="e.type === 'Rested'" class="card restcard">
    <div class="head"><span class="label">Downtime · {{ e.days }} day{{ e.days > 1 ? 's' : '' }}</span><span class="reason">{{ e.from }} → {{ e.to }}</span></div>
    <div class="body">
      <span>
        <template v-if="e.armorRepaired">armor repaired · </template>
        <template v-if="e.injuriesCleared.length">healed: {{ e.injuriesCleared.join(', ') }}</template>
        <span v-if="!e.armorRepaired && !e.injuriesCleared.length" class="dim">quiet days</span>
      </span>
      <span class="verdict">+{{ e.hpGained }} HP</span>
    </div>
  </div>

  <div v-else-if="e.type === 'InjuryAdded'" class="card injury">
    <div class="body"><span class="label">Critical injury</span><span class="verdict">{{ e.name }} <small>−1 until treated</small></span></div>
  </div>

  <div v-else-if="e.type === 'InjuryTreated'" class="card healcard">
    <div class="body"><span class="label">Injury treated</span><span class="verdict">{{ e.name }}</span></div>
  </div>

  <div v-else-if="e.type === 'MoneyChanged'" class="card money" :class="e.amount > 0 ? 'in' : 'out'">
    <div class="body"><span>{{ e.reason }}</span><span class="verdict">{{ e.amount > 0 ? '+' : '−' }}{{ Math.abs(e.amount) }}eb <small>balance {{ e.balance }}eb</small></span></div>
  </div>

  <div v-else-if="e.type === 'ItemGained' || e.type === 'ItemLost'" class="itemline" :class="e.type">
    {{ e.type === 'ItemGained' ? '+' : '−' }} {{ e.name }}<template v-if="e.qty > 1"> ×{{ e.qty }}</template> <span class="dim">({{ e.reason }})</span>
  </div>

  <div v-else-if="e.type === 'DebtWarning'" class="card debt">
    <div class="body"><span class="label">In debt</span><span class="verdict">{{ e.balance }}eb <small>{{ e.reason }}</small></span></div>
  </div>

  <div v-else-if="e.type === 'TurnStarted'" class="turnline">— round {{ e.round }} · {{ e.name }} —</div>

  <template v-else-if="e.type === 'SceneDigested' || e.type === 'ThreadPlanned'" />

  <!-- everything else: one line -->
  <div v-else class="event" :class="e.type">
    <span class="turn">{{ turn }}</span> {{ describeEvent(e, state ?? undefined) }}
  </div>
</template>

<style scoped>
.player { margin: 14px 0 6px; padding: 6px 10px; border-left: 3px solid var(--neon); background: #16180f; }
.player .tag { color: var(--neon); font-size: 11px; margin-right: 6px; }
.card { margin: 6px 0 6px 2.5em; border: 1px solid var(--line); border-radius: 6px; background: #0e1118; font-size: 13px; max-width: 560px; }
.head { display: flex; gap: 6px; align-items: baseline; padding: 5px 10px; border-bottom: 1px solid var(--line); }
.label { font-weight: 600; text-transform: uppercase; letter-spacing: .05em; font-size: 11px; }
.reason { color: var(--dim); font-size: 12px; }
.domain { margin-left: auto; font-size: 10px; color: var(--cyan); border: 1px solid var(--cyan); border-radius: 3px; padding: 0 4px; }
.body { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; flex-wrap: wrap; }
.math { display: flex; align-items: flex-end; gap: 6px; }
.part { display: flex; flex-direction: column; align-items: center; font-size: 16px; }
.part small, .verdict small { font-size: 9px; color: var(--dim); text-transform: uppercase; }
.op { color: var(--dim); padding-bottom: 2px; }
.die { color: var(--cyan); }
.die.crit-success { color: var(--green); }
.die.crit-failure { color: var(--red); }
.explode { font-size: 12px; margin-left: 2px; }
.total { font-size: 22px; font-weight: 700; }
.verdict { font-weight: 700; letter-spacing: .08em; display: flex; gap: 6px; align-items: center; }
.check.win { border-color: #1f6b4a; }
.check.win .verdict, .check.win .total { color: var(--green); }
.check.lose { border-color: #6b1f2e; }
.check.lose .verdict, .check.lose .total { color: var(--red); }
.critbadge { font-size: 10px; padding: 1px 5px; border-radius: 3px; background: currentColor; }
.check.win .critbadge { color: var(--green); }
.check.lose .critbadge { color: var(--red); }
.critbadge { color: #000 !important; }
.check.win .critbadge { background: var(--green); }
.check.lose .critbadge { background: var(--red); }
.oracle .q { font-style: italic; }
.oracle.yes .verdict { color: var(--green); }
.oracle.no .verdict { color: var(--red); }
.table { border-color: #1d3a52; }
.spawn { border-color: var(--red); }
.spawn .label { color: var(--red); }
.fight { border-color: var(--neon); }
.fight .label { color: var(--neon); }
.inits { justify-content: flex-start; gap: 14px; }
.inits small { color: var(--dim); font-size: 10px; }
.inits .me { color: var(--neon); }
.attack.win.mine, .attack.lose.theirs { border-color: #1f6b4a; }
.attack.lose.mine, .attack.win.theirs { border-color: #6b1f2e; }
.attack.mine.win .verdict, .attack.theirs.lose .verdict { color: var(--green); }
.attack.mine.lose .verdict, .attack.theirs.win .verdict { color: var(--red); }
.damage { margin-top: -4px; border-top-style: dashed; }
.damage .verdict { color: var(--neon); }
.damage.hurtme .verdict { color: var(--red); }
.damage.hurtme .critbadge { background: var(--red); }
.damage .critbadge { background: var(--neon); }
.dmgdice { font-weight: 600; }
.fightend { border-color: var(--neon); }
.fightend.victory .verdict, .fightend.fled .verdict { color: var(--green); }
.fightend.defeat .verdict { color: var(--red); }
.pen { color: var(--red); }
.pen small { max-width: 110px; text-align: center; white-space: normal; line-height: 1.1; }
.healcard { border-color: #1f6b4a; }
.healcard .verdict, .healcard .label { color: var(--green); }
.healcard.bad { border-color: #6b1f2e; }
.healcard.bad .verdict, .healcard.bad .label { color: var(--red); }
.restcard { border-color: #2a4a6b; }
.restcard .verdict { color: var(--green); }
.injury { border-color: var(--red); }
.injury .label, .injury .verdict { color: var(--red); }
.money { max-width: 420px; }
.money.in { border-color: #1f6b4a; } .money.in .verdict { color: var(--green); }
.money.out { border-color: #6b4a1f; } .money.out .verdict { color: #ffb35c; }
.debt { border-color: #b8860b; } .debt .label, .debt .verdict { color: #ffcf33; }
.itemline { margin: 2px 0 2px 2.5em; font-size: 13px; color: #9fd8ff; }
.itemline.ItemLost { color: #c7a27a; }
.turnline { margin: 8px 0 2px 2.5em; color: var(--dim); font-size: 11px; letter-spacing: .1em; }
.event { color: var(--cyan); font-size: 13px; }
.event.NpcFled, .event.DeathSave { color: var(--neon); }
.event.SceneOpened, .event.SceneClosed { color: var(--neon); margin-top: 8px; }
.event.JokerDrawn { color: var(--red); }
.turn { color: var(--dim); display: inline-block; min-width: 2.5em; }
.dim { color: var(--dim); }
.card.table .tname { color: var(--info); text-decoration: none; font-weight: 600; }
.card.table .tname:hover { text-decoration: underline; }
.card.table .who { font-size: 11px; padding: 0 6px; border-radius: 3px; border: 1px solid var(--line); color: var(--dim); }
.card.table .who.cue { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, var(--line)); }
.card.table .who.gm { color: var(--info); border-color: color-mix(in srgb, var(--info) 40%, var(--line)); }
.card.table .why { font-size: 12px; color: var(--dim); padding: 0 10px; }
.card.table .tbody { display: flex; gap: 10px; align-items: baseline; padding: 4px 10px; }
.card.table .dice { font-weight: 700; color: var(--accent); white-space: nowrap; font-size: 13px; }
.card.table .result { font-size: 14px; color: var(--text); }
.card.table .sub { font-size: 11px; color: var(--faint); padding: 0 10px 4px 20px; }
.card.table .body:empty { display: none; }
@media (max-width: 760px) {
  .card { margin-left: 0; max-width: none; }
  .turn { display: none; }
  .event { font-size: 12px; }
}
</style>
