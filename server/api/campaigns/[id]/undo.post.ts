export default defineEventHandler((event) => undo(getRouterParam(event, 'id')!))
