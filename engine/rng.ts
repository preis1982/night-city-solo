// Seeded, serializable PRNG (mulberry32). The whole RNG state is one uint32,
// stored inside GameState so every action is deterministic and replayable.

export interface Rng {
  /** float in [0, 1) */
  next(): number
  /** integer in [1, sides] */
  die(sides: number): number
  /** current internal state, to persist back into GameState */
  state(): number
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    die: (sides) => Math.floor(next() * sides) + 1,
    state: () => s,
  }
}

export function seedFromString(str: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
