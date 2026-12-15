import type Database from 'better-sqlite3'
import { verseOrder } from '../src/lib/commentary.js'

export type PassageUnit = { title: string; startChapter: number; startVerse: number; endChapter: number; endVerse: number }
type Heading = { chapter: number; verse: number; title: string }

/** Heading positions are read from source markup; the model cannot shrink an event. */
export function parseHeadings(html: string, book: string, chapter: number): Heading[] {
  const start = html.indexOf(`data-usfm="${book}.${chapter}"`)
  if (start < 0) throw new Error('Chapter markup unavailable')
  const headings: Heading[] = []
  let title = ''
  const pattern = /<span\b[^>]*class="[^"]*\b\w+_heading\b[^"]*"[^>]*>([\s\S]*?)<\/span>|<span\b[^>]*data-usfm="([A-Z0-9]+)\.(\d+)\.(\d+)"[^>]*>/g
  for (const match of html.slice(start).matchAll(pattern)) {
    if (match[1] !== undefined) {
      title = match[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').trim()
    } else if (title && /\bid="/.test(match[0]) && match[2] === book && Number(match[3]) === chapter) {
      headings.push({ chapter, verse: Number(match[4]), title })
      title = ''
    }
  }
  return headings
}

export function createPassageResolver(database: Database.Database, bible: Database.Database, books: Record<string, number>) {
  database.exec(`CREATE TABLE IF NOT EXISTS bible_source_headings (
    bible_id TEXT NOT NULL, book_id TEXT NOT NULL, chapter INTEGER NOT NULL, headings_json TEXT NOT NULL,
    source_url TEXT NOT NULL, PRIMARY KEY(bible_id,book_id,chapter));`)
  const pending = new Map<string, Promise<Heading[]>>()
  let queue: Promise<unknown> = Promise.resolve()
  const headings = async (book: string, chapter: number): Promise<Heading[]> => {
    const row = database.prepare("SELECT headings_json FROM bible_source_headings WHERE bible_id='189' AND book_id=? AND chapter=?").get(book, chapter) as { headings_json: string } | undefined
    if (row) return JSON.parse(row.headings_json)
    const key = `${book}:${chapter}`
    if (pending.has(key)) return pending.get(key)!
    const task = queue.catch(() => {}).then(async () => {
      await new Promise(resolve => setTimeout(resolve, 1500))
      const url = `https://www.bible.com/bible/189/${book}.${chapter}.URDGVU`
      const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'UrduBibleLibraryScraper/1.0' } })
      if (!response.ok || response.url !== url) throw new Error('Passage headings unavailable')
      const result = parseHeadings(await response.text(), book, chapter)
      database.prepare('INSERT OR REPLACE INTO bible_source_headings VALUES(?,?,?,?,?)').run('189', book, chapter, JSON.stringify(result), url)
      return result
    })
    queue = task
    pending.set(key, task)
    try { return await task } finally { pending.delete(key) }
  }
  return async (book: string, chapter: number, verse: number): Promise<PassageUnit> => {
    const rows = bible.prepare('SELECT chapter, verse FROM verses WHERE book=? ORDER BY chapter,verse').all(books[book]) as Array<{ chapter: number; verse: number }>
    if (!rows.some(row => row.chapter === chapter && row.verse === verse)) throw new Error('Unknown verse')
    const target = verseOrder(chapter, verse)
    const last = rows.at(-1)!
    let start: Heading | undefined
    let next: Heading | undefined
    for (let c = chapter; c >= 1; c--) {
      start = (await headings(book, c)).filter(h => verseOrder(h.chapter, h.verse) <= target).at(-1)
      if (start) break
    }
    for (let c = chapter; c <= last.chapter; c++) {
      next = (await headings(book, c)).find(h => verseOrder(h.chapter, h.verse) > target)
      if (next) break
    }
    const first = start || { ...rows[0], title: 'کتاب کا آغاز' }
    const end = next ? rows.filter(row => verseOrder(row.chapter, row.verse) < verseOrder(next!.chapter, next!.verse)).at(-1)! : last
    return { title: first.title, startChapter: first.chapter, startVerse: first.verse, endChapter: end.chapter, endVerse: end.verse }
  }
}
