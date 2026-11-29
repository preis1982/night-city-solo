export default defineEventHandler((event) => {
  const reload = getQuery(event).reload === '1'
  return useContent(reload).summary()
})
