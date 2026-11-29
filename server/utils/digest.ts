import { assemble, eventLines, recordContext } from './context'

// Rolling "scene so far": when an open scene has more than KEEP_RAW narrated turns not yet summarized,
// fold the older ones into scene.digest. Runs in the background after a turn; never blocks the player.

const KEEP_RAW = 3
/** fold only when this many extra narrated turns have piled up, so the digest runs every few turns, not every turn */
const BATCH = 3
const running = new Set<string>()

const SYSTEM = `You keep a running summary of the current scene of a solo cyberpunk tabletop game, for a game master.
Rewrite the summary to include the new turns. Plain past-tense notes, max 120 words: who is here, what was said or agreed, what changed, what is still unresolved.
Keep names. Never mention dice, HP, DV or game terms. Lines starting with "-" are established facts.`

export async function updateSceneDigest(id: string) {
  if (running.has(id)) return
  running.add(id)
  try {
    const { state } = getCampaign(id)
    const scene = state.scene
    if (!scene) return
    const from = Math.max(scene.openedAtTurn, scene.digestThroughTurn ?? -1)
    const turns = getLog(id, from + 1).filter(t => t.turn > from)
    const narrated = turns.filter(t => t.narration.length)
    if (narrated.length < KEEP_RAW + BATCH) return
    const foldThrough = narrated[narrated.length - KEEP_RAW - 1]!.turn
    const fold = turns.filter(t => t.turn <= foldThrough)
    const lines = fold.map(t => `${eventLines(state, [t])}${t.narration.length ? `\n  ${t.narration.at(-1)!.replace(/\s+/g, ' ').slice(0, 700)}` : ''}`).join('\n')
    const built = assemble('digest', SYSTEM, [
      { key: 'scene', priority: 10, required: true, text: `SCENE: ${scene.title} — ${scene.intent}` },
      { key: 'previous', priority: 10, required: true, text: `SUMMARY SO FAR: ${scene.digest || '(none yet)'}` },
      { key: 'new-turns', priority: 10, required: true, text: `NEW TURNS:\n${lines}` },
    ])
    const out = await ollamaChat(built.messages, { temperature: 0.3 })
    recordContext(id, built.report, out)
    const digest = out.text.trim().slice(0, 2500)
    // the scene may have changed while we were thinking
    const now = getCampaign(id).state
    if (now.scene?.no !== scene.no || (now.scene.digestThroughTurn ?? -1) >= foldThrough) return
    applyAction(id, { type: 'scene.digest', no: scene.no, digest, throughTurn: foldThrough })
  }
  catch (e) {
    console.warn(`[digest] ${id}: ${(e as Error).message}`)
  }
  finally { running.delete(id) }
}
