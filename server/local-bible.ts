import Database from 'better-sqlite3'

export const LOCAL_BIBLE_ID = '189'
export const LOCAL_BIBLE_SOURCE = 'bible_189.sqlite'

/** Keep the reader and commentary on the same translation, opened read-only. */
export function openLocalBible(path = `data/${LOCAL_BIBLE_SOURCE}`) {
  const bible = new Database(path, { readonly: true })
  try {
    // A connection-local view adapts the scraped schema to existing reading queries.
    bible.exec(`CREATE TEMP VIEW verses AS
      SELECT book, chapter, verse, text FROM bible_scrape_verses
      WHERE version_id = '${LOCAL_BIBLE_ID}'`)
    if (!(bible.prepare('SELECT 1 FROM verses LIMIT 1').get())) {
      throw new Error(`No verses for Bible ${LOCAL_BIBLE_ID} in ${path}`)
    }
    return bible
  } catch (error) {
    bible.close()
    throw error
  }
}
