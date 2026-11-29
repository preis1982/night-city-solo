/** Close the session: LLM writes the recap, a title, and folds it into the story so far (~20–40 s). */
export default defineEventHandler(async (event) => endSession(getRouterParam(event, 'id')!))
