import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from '../db/schema'

let _db: BetterSQLite3Database<typeof schema> | null = null

export function useDb() {
  if (_db) return _db
  const { dbPath, migrationsDir } = useRuntimeConfig()
  const file = resolve(dbPath)
  mkdirSync(dirname(file), { recursive: true })
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  _db = drizzle(sqlite, { schema })
  migrate(_db, { migrationsFolder: resolve(migrationsDir) })
  return _db
}

export { schema }
