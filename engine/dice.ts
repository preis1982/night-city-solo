import type { Rng } from './rng'

export interface DiceRoll {
  expr: string
  rolls: number[]
  modifier: number
  total: number
}

const EXPR = /^(\d*)d(\d+)([+-]\d+)?$/i

/** Roll a simple expression like "2d6", "d10", "3d6+2". */
export function roll(rng: Rng, expr: string): DiceRoll {
  const m = EXPR.exec(expr.replace(/\s+/g, ''))
  if (!m) throw new Error(`Bad dice expression: ${expr}`)
  const count = m[1] ? Number(m[1]) : 1
  const sides = Number(m[2])
  const modifier = m[3] ? Number(m[3]) : 0
  if (count < 1 || count > 100 || sides < 2) throw new Error(`Bad dice expression: ${expr}`)
  const rolls = Array.from({ length: count }, () => rng.die(sides))
  return { expr, rolls, modifier, total: rolls.reduce((a, b) => a + b, 0) + modifier }
}

export interface D10Roll {
  /** every die rolled, in order (first die, then the explosion die if any) */
  rolls: number[]
  total: number
  crit: 'success' | 'failure' | null
}

/**
 * Cyberpunk RED style d10: a natural 10 rolls one more d10 and adds it,
 * a natural 1 rolls one more d10 and subtracts it. Only one extra die.
 */
export function rollD10Exploding(rng: Rng): D10Roll {
  const first = rng.die(10)
  if (first === 10) {
    const extra = rng.die(10)
    return { rolls: [first, extra], total: first + extra, crit: 'success' }
  }
  if (first === 1) {
    const extra = rng.die(10)
    return { rolls: [first, extra], total: first - extra, crit: 'failure' }
  }
  return { rolls: [first], total: first, crit: null }
}
