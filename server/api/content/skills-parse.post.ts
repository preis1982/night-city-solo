import { z } from 'zod'
import { parseSkillList } from '~~/engine/content/import'

export default defineEventHandler(async (event) => {
  const { text } = await readValidatedBody(event, z.object({ text: z.string().max(20_000) }).parse)
  return parseSkillList(text)
})
