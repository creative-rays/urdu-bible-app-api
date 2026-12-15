import Anthropic from '@anthropic-ai/sdk'
import type express from 'express'
import type Database from 'better-sqlite3'
import { parseCommentary, verseOrder, type ContextVerse, type Commentary } from '../src/lib/commentary.js'
import { commentaryInstructions } from './prompts/commentary.js'
import { normalizeReadingContent } from '../src/lib/terminology.js'
import { passageSchema, PassageGenerationError } from './passage-generation.js'
import type { PassageUnit } from './passage-units.js'

const VERSION = 'christian-commentary-v4-article'
const evidence: Record<string, { title: string; url: string; notes: string }[]> = {
  'GEN:2': [{
    title: 'NET Bible — Genesis 2:18–25 translation notes', url: 'https://classic.net.bible.org/passage.php?passage=gen+2%3A18-25',
    notes: 'Discuss צֵלָע (tsela) fairly: its broader range includes side; rib is the traditional contextual rendering and remains defensible. Do not announce that all translations are wrong. Explain עֵזֶר (ezer) and כְּנֶגְדּוֹ (kenegdo) together as a helper corresponding to the man. Ezer is also used of divine help, for example Exodus 18:4 and Psalm 33:20; the word itself does not imply an inferior assistant. These lexical observations do not by themselves settle every Christian debate over roles. Attend to Genesis 2:23–24, shared humanity, companionship and the marriage context.',
  }, {
    title: 'Genesis 2 — USCCB text and notes', url: 'https://bible.usccb.org/bible/genesis/2',
    notes: 'This Christian translation retains rib in 2:21–22 and explains 2:18 as a helper in accord with the man. Present translation nuance without dismissing established Christian translations.',
  }],
  'GEN:15': [{
    title: 'Genesis 15 — USCCB text and historical notes', url: 'https://bible.usccb.org/bible/genesis/15',
    notes: 'Verses 9–10 distinguish obtaining the animals from dividing them; the birds are not divided. Verse 12 describes Abram’s deep sleep. Verses 13–16 announce suffering and eventual return. Verse 17 describes the firepot and torch passing between the pieces; verse 18 identifies the covenant. The notes compare animal-cutting oath rituals with Jeremiah 34:18–20 and the eighth-century BCE Sefire treaty from Syria. Explain the cut animal as a sign of the sanction invoked on an oath-breaker. Identify the Sefire example as a later parallel, not direct evidence that every step of Abram’s ceremony followed an identical procedure. Attribute this comparison to the supplied USCCB historical note; do not invent further ceremonial steps. These parallels clarify a solemn oath and its sanctions, not an identical universal ceremony. Divine commitment is a common theological reading; the narrative does not explicitly say God forbade Abram to walk. Do not infer that other passages require no human faith or obedience.',
  }, {
    title: 'Jeremiah 34:18–20 — a biblical parallel', url: 'https://bible.usccb.org/bible/jeremiah/34',
    notes: 'Jeremiah describes covenant-breakers who passed between divided calf pieces. This later biblical parallel illuminates the ritual’s seriousness; it does not prove that every ancient covenant was performed identically.',
  }],
}

export const commentarySchema = {
  type: 'object', additionalProperties: false,
  required: ['startChapter', 'startVerse', 'endChapter', 'endVerse', 'title', 'summary', 'sections', 'interpretationNotes', 'scopeNote', 'scriptureReferences', 'words'],
  properties: {
    startChapter: { type: 'integer' }, startVerse: { type: 'integer' }, endChapter: { type: 'integer' }, endVerse: { type: 'integer' },
    title: { type: 'string' }, summary: { type: 'string' },
    sections: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading', 'paragraphs'], properties: { heading: { type: 'string' }, paragraphs: { type: 'array', items: { type: 'string' } } } } },
    interpretationNotes: { type: 'string' }, scopeNote: { type: 'string' },
    scriptureReferences: { type: 'array', items: { type: 'string' } },
    words: { type: 'array', items: {
      ...passageSchema.properties.sections.items.properties.words.items,
      required: [...passageSchema.properties.sections.items.properties.words.items.required, 'translationNote', 'significance', 'relatedReferences', 'reference'],
      properties: { ...passageSchema.properties.sections.items.properties.words.items.properties, translationNote: { type: 'string' }, significance: { type: 'string' }, relatedReferences: { type: 'array', items: { type: 'string' } },
        reference: { type: 'object', additionalProperties: false, required: ['bookId', 'chapter', 'verse'], properties: { bookId: { type: 'string' }, chapter: { type: 'integer' }, verse: { type: 'integer' } } } },
    } },
  },
}

type EventInput = { bookId: string; chapter: number; verse: number; verses: ContextVerse[]; passage?: PassageUnit }
function sourcesFor(input: EventInput) {
  return [...new Set(input.verses.map((v) => v.chapter))].flatMap((chapter) => evidence[`${input.bookId}:${chapter}`] || [])
}
export function commentaryRequest(model: string, input: EventInput) {
  const sources = sourcesFor(input)
  const params: Anthropic.MessageCreateParamsNonStreaming & { output_config: { effort: 'medium'; format: { type: 'json_schema'; schema: typeof commentarySchema } } } = {
    model, max_tokens: 16000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: commentarySchema } },
    system: commentaryInstructions,
    messages: [{ role: 'user', content: `Book ${input.bookId}; selected verse ${input.chapter}:${input.verse}. Write the integrated Urdu تشریح for the relevant passage.\nSupplied Urdu Bible text:\n${input.verses.map((v) => `${v.chapter}:${v.number} ${v.text}`).join('\n')}\n${sources.length ? `Checked contextual notes (use only where relevant):\n${sources.map((source) => `${source.title}: ${source.notes}`).join('\n')}` : 'No external research sources were supplied. Do not claim external verification.'}` }],
  }
  if (input.passage) params.messages[0].content += `\nThe source heading defines the FULL event: ${input.passage.title}; ${input.passage.startChapter}:${input.passage.startVerse}–${input.passage.endChapter}:${input.passage.endVerse}. Explain this entire heading-to-heading passage as ONE connected article, independently of which verse was clicked. Return these exact start/end boundaries. Include important original-language forms, Urdu pronunciation and real verse references naturally within the prose. Each words entry must name its precise source verse in reference. Do not provide a full verse-by-verse word study here; that is a separate saved resource.`
  return params
}

export function parseCommentaryMessage(message: { stop_reason: string | null; content: Array<{ type: string; text?: string }> }, input: EventInput) {
  if (message.stop_reason === 'max_tokens') throw new PassageGenerationError('output_truncated')
  if (message.stop_reason === 'refusal') throw new PassageGenerationError('generation_refused')
  const text = message.content.filter((block) => block.type === 'text').map((block) => block.text || '').join('')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new PassageGenerationError('invalid_json') }
  return parseCommentary(parsed, input.verses, { chapter: input.chapter, verse: input.verse })
}

async function generateCommentary(input: EventInput) {
  const client = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY, timeout: 120000, maxRetries: 1 })
  const result = await client.messages.stream(commentaryRequest(process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', input)).finalMessage()
  return parseCommentaryMessage(result, input)
}

export function registerCommentary(app: express.Express, database: Database.Database, localBible: Database.Database, books: Record<string, number>, generate: (input: EventInput) => Promise<Commentary> = generateCommentary, bibleId?: string, resolvePassage?: (book: string, chapter: number, verse: number) => Promise<PassageUnit>) {
  const version = bibleId ? `${VERSION}:bible-${bibleId}` : VERSION
  database.exec(`CREATE TABLE IF NOT EXISTS historical_events (
    cache_key TEXT PRIMARY KEY, book_id TEXT NOT NULL, start_position INTEGER NOT NULL,
    end_position INTEGER NOT NULL, version TEXT NOT NULL, detail_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ); CREATE INDEX IF NOT EXISTS historical_events_lookup ON historical_events(book_id, version, start_position, end_position);`)
  // Serialize requests within a book: a second verse rechecks the first event's saved result.
  const queues = new Map<string, Promise<unknown>>()
  app.post('/api/commentary', async (request, response) => {
    const { bookId, chapter, verse } = request.body || {}
    if (typeof bookId !== 'string' || !books[bookId] || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verse) || verse < 1) return response.status(400).json({ error: 'درست کتاب، باب اور آیت منتخب کریں۔' })
    if (!localBible.prepare('SELECT 1 FROM verses WHERE book=? AND chapter=? AND verse=?').get(books[bookId], chapter, verse)) return response.status(404).json({ error: 'منتخب آیت مقامی بائبل میں دستیاب نہیں ہے۔' })
    const task = (queues.get(bookId) || Promise.resolve()).catch(() => {}).then(async () => {
      const passage = resolvePassage ? await resolvePassage(bookId, chapter, verse) : undefined
      const start = passage ? verseOrder(passage.startChapter, passage.startVerse) : null
      const end = passage ? verseOrder(passage.endChapter, passage.endVerse) : null
      const target = verseOrder(chapter, verse)
      const cached = database.prepare('SELECT cache_key,detail_json,start_position,end_position FROM historical_events WHERE book_id=? AND version=? AND start_position<=? AND end_position>=? ORDER BY updated_at DESC')
        .all(bookId, version, target, target) as Array<{ cache_key: string; detail_json: string; start_position: number; end_position: number }>
      for (const row of cached) {
        if (passage && (row.start_position !== start || row.end_position !== end)) continue
        try {
          const saved = JSON.parse(row.detail_json) as { detail: Commentary; sources: Array<{ title: string; url: string }> }
          const context = localBible.prepare('SELECT chapter,verse AS number,text FROM verses WHERE book=? AND chapter*1000+verse BETWEEN ? AND ? ORDER BY chapter,verse').all(books[bookId], row.start_position, row.end_position) as ContextVerse[]
          return { detail: parseCommentary(saved.detail, context, { chapter, verse }), sources: saved.sources || [], eventKey: row.cache_key, source: 'database' }
        } catch { /* Invalid caches do not prevent a fresh generation. */ }
      }
      if (generate === generateCommentary && !process.env.CLAUDE_API_KEY) throw new Error('Missing API key')
      const verses = passage
        ? localBible.prepare('SELECT chapter,verse AS number,text FROM verses WHERE book=? AND chapter*1000+verse BETWEEN ? AND ? ORDER BY chapter,verse').all(books[bookId], start, end) as ContextVerse[]
        : localBible.prepare('SELECT chapter,verse AS number,text FROM verses WHERE book=? AND chapter BETWEEN ? AND ? ORDER BY chapter,verse').all(books[bookId], Math.max(1, chapter - 1), chapter + 1) as ContextVerse[]
      const input: EventInput = { bookId, chapter: passage?.startChapter || chapter, verse: passage?.startVerse || verse, verses, passage }
      const detail = normalizeReadingContent(await generate(input))
      parseCommentary(detail, verses, { chapter, verse })
      if (passage && (verseOrder(detail.startChapter, detail.startVerse) !== start || verseOrder(detail.endChapter, detail.endVerse) !== end)) throw new Error('Commentary changed source passage boundaries')
      for (const word of detail.words) {
        if (!passage) continue
        const ref = word.reference
        if (!ref || ref.bookId !== bookId || !verses.some(v => v.chapter === ref.chapter && v.number === ref.verse)) throw new Error('Invalid inline word reference')
        if (![detail.summary, ...detail.sections.flatMap(section => section.paragraphs), detail.interpretationNotes].some(text => text.includes(word.original))) throw new Error('Important word missing from article prose')
      }
      const sources = sourcesFor(input).map(({ title, url }) => ({ title, url }))
      const eventKey = `${bookId}:${detail.startChapter}:${detail.startVerse}-${detail.endChapter}:${detail.endVerse}:${version}`
      database.prepare('INSERT OR REPLACE INTO historical_events(cache_key,book_id,start_position,end_position,version,detail_json) VALUES(?,?,?,?,?,?)')
        .run(eventKey, bookId, verseOrder(detail.startChapter, detail.startVerse), verseOrder(detail.endChapter, detail.endVerse), version, JSON.stringify({ detail, sources }))
      return { detail, sources, eventKey, source: 'claude' }
    })
    queues.set(bookId, task)
    const clear = () => { if (queues.get(bookId) === task) queues.delete(bookId) }
    void task.then(clear, clear)
    try { return response.json(await task) }
    catch (error) {
      const code = error instanceof PassageGenerationError ? error.code : error instanceof Anthropic.APIError ? `anthropic_${error.status || 'connection'}` : 'invalid_commentary'
      console.error('[commentary]', { code })
      return response.status(502).json({ error: code === 'output_truncated' ? 'تشریح ادھوری رہ گئی۔ دوبارہ کوشش کریں۔' : 'تفصیلی تشریح تیار نہیں ہو سکی۔ دوبارہ کوشش کریں۔', code })
    }
  })
}
