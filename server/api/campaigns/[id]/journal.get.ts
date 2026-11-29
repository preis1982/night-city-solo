/** Everything the Journal view needs: story, sessions with their scenes, and the full log grouped by session. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')!
  const c = getCampaign(id)
  const sessions = listSessions(id)
  const log = getLog(id)
  const scenes = [...c.state.scenes, ...(c.state.scene ? [c.state.scene] : [])]
  const inRange = (turn: number, from: number, to: number | null) => turn > from && (to === null || turn <= to)

  // a scene spans turns (openedAtTurn, closedAtTurn]; it belongs to the first session it overlaps
  const overlaps = (sc: typeof scenes[number], s: typeof sessions[number]) => {
    const from = sc.openedAtTurn, to = sc.closedAtTurn ?? c.state.turn
    return to > s.startedTurn && (s.endedTurn === null || from < s.endedTurn)
  }
  const home = new Map(scenes.map(sc => [sc.no, sessions.find(s => overlaps(sc, s))?.no]))
  const groups = sessions.map(s => ({
    ...s,
    open: s.endedTurn === null,
    scenes: scenes.filter(sc => home.get(sc.no) === s.no),
    log: log.filter(t => inRange(t.turn, s.startedTurn, s.endedTurn)),
  }))
  // turns played outside any session (e.g. before sessions existed)
  const covered = (turn: number) => sessions.some(s => inRange(turn, s.startedTurn, s.endedTurn))
  const loose = log.filter(t => t.turn > 0 && !covered(t.turn))
  return {
    id, name: c.name, story: c.story, state: c.state,
    sessions: groups,
    unsorted: loose.length || scenes.some(sc => home.get(sc.no) === undefined)
      ? { scenes: scenes.filter(sc => home.get(sc.no) === undefined), log: loose }
      : null,
  }
})
