import type { Rng } from '../rng'
import type { Card, Domain, Rank, Suit } from '../types'

const SUITS: Suit[] = ['clubs', 'diamonds', 'spades', 'hearts']
const RANKS: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K', 'A']
const SUIT_SYMBOL: Record<Suit, string> = { clubs: '♣', diamonds: '♦', spades: '♠', hearts: '♥' }

/** Fresh 54-card deck (52 + 2 jokers), Fisher–Yates shuffled. */
export function newShuffledDeck(rng: Rng): Card[] {
  const deck: Card[] = [{ joker: true }, { joker: true }]
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ rank, suit })
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  return deck
}

export function cardLabel(card: Card): string {
  if (card.joker) return 'Joker'
  return `${card.rank === 10 ? 'T' : card.rank}${SUIT_SYMBOL[card.suit]}`
}

/** OPSE suit domains, renamed for cyberpunk (Mystical → Net, Social → Street). */
export const SUIT_DOMAIN: Record<Suit, Domain> = { clubs: 'Physical', diamonds: 'Technical', spades: 'Net', hearts: 'Street' }
