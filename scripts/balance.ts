// npm run balance [runs] — plays many fights with the real engine and prints how they go.
import { fileURLToPath } from 'node:url'
import { loadContent } from '../engine/content/load-node'
import { checkOdds, fightStats, STANDARD_MATCHUPS } from '../engine/sim/balance'

const runs = Number(process.argv[2] ?? 400)
const content = loadContent(fileURLToPath(new URL('../content', import.meta.url)))
const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5)
const t0 = Date.now()
console.log(`\nFIGHTS: Nyx (Solo, Heavy Pistol, SP 11) vs …   (${runs} runs each)\n`)
console.log('matchup'.padEnd(28), '  win', 'downed', ' lost', 'rounds', 'HP left (wins)')
for (const policy of ['smart', 'naive'] as const) {
  console.log(`-- ${policy === 'smart' ? 'careful player (cover first, med kits)' : 'reckless player (just shoots)'}`)
  for (const m of STANDARD_MATCHUPS) {
    const s = fightStats(m, runs, content, policy)
    console.log(m.label.padEnd(28), pct(s.win), ` ${pct(s.downed)}`, pct(s.died), s.avgRounds.toFixed(1).padStart(6), `   ${pct(s.avgHpLeft)}`)
  }
}
console.log('\nCHECKS: chance to beat each difficulty (STAT+skill = base)\n')
const dvs = Object.keys(checkOdds(10, 10))
console.log('base'.padEnd(6), dvs.map(d => d.padStart(16)).join(''))
for (const base of [6, 8, 10, 12, 14, 16, 18]) console.log(String(base).padEnd(6), Object.values(checkOdds(base)).map(p => pct(p).padStart(16)).join(''))
console.log(`\n(${((Date.now() - t0) / 1000).toFixed(1)} s)`)
