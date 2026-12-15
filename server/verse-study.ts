import Anthropic from '@anthropic-ai/sdk'
import type express from 'express'
import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { parseVerseStudy, type OriginalVerse, type VerseStudy } from '../src/lib/verse-study.js'
import { normalizeReadingContent } from '../src/lib/terminology.js'
import { PassageGenerationError } from './passage-generation.js'

export function originalVerse(source: Database.Database, bookId: string, chapter: number, verse: number, book: number): OriginalVerse | undefined {
  const edition = book < 40 ? 'hebwlc' : 'grcsbl'
  const mapping = book < 40 ? source.prepare('SELECT original_book,original_chapter,original_verse FROM verse_mappings WHERE book_code=? AND chapter=? AND verse=?').get(bookId, chapter, verse) as { original_book: string; original_chapter: number; original_verse: number } | undefined : undefined
  const originalBook = mapping?.original_book || bookId, originalChapter = mapping?.original_chapter || chapter, originalNumber = mapping?.original_verse || verse
  const row = source.prepare('SELECT text FROM original_verses WHERE edition=? AND book_code=? AND chapter=? AND verse=?').get(edition, originalBook, originalChapter, originalNumber) as { text: string } | undefined
  if (!row) return undefined
  const info = source.prepare('SELECT title,source_url,attribution FROM original_editions WHERE edition=?').get(edition) as { title: string; source_url: string; attribution: string }
  const aramaic = (bookId === 'DAN' && ((chapter === 2 && verse >= 4) || (chapter >= 3 && chapter <= 7))) ||
    (bookId === 'EZR' && ((chapter === 4 && verse >= 8) || chapter === 5 || (chapter === 6 && verse <= 18) || (chapter === 7 && verse >= 12 && verse <= 26))) || (bookId === 'JER' && chapter === 10 && verse === 11)
  return { bookId, chapter, verse, edition, title: info.title, sourceUrl: info.source_url, attribution: info.attribution,
    originalReference: `${originalBook} ${originalChapter}:${originalNumber}`, language: book >= 40 ? 'greek' : aramaic ? 'aramaic' : 'hebrew',
    text: row.text, tokens: row.text.match(/[\p{L}\p{M}]+(?:[’ʼ'][\p{L}\p{M}]+)*/gu) || [] }
}

export const verseStudySchema = {
  type: 'object', additionalProperties: false, required: ['words', 'translationNotes'], properties: {
    translationNotes: { type: 'string' }, words: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['index', 'original', 'language', 'urduPronunciation', 'translation', 'lemma', 'explanation', 'references'],
      properties: { index: { type: 'integer' }, original: { type: 'string' }, language: { type: 'string', enum: ['hebrew', 'aramaic', 'greek'] },
        urduPronunciation: { type: 'string' }, translation: { type: 'string' }, lemma: { type: 'string' }, explanation: { type: 'string' }, references: { type: 'array', items: { type: 'string' } } },
    } },
  },
}

export function verseStudyRequest(model: string, original: OriginalVerse, urdu: string) {
  return {
    model, max_tokens: 16000,
    output_config: { effort: 'medium' as const, format: { type: 'json_schema' as const, schema: verseStudySchema } },
    system: `Explain ONLY the supplied verse, word by word, in clear Urdu. Use خُدا and یسوع in your own explanation. The supplied original-language edition is authoritative for the displayed text: never reconstruct, replace, omit or add a token. Return exactly one word object for each numbered source token, in order, including repeated words. original must match its token exactly, index must match the supplied zero-based index. Explain each token's Urdu pronunciation, contextual Urdu translation, original-script lemma, grammar, semantic nuance and contribution to this verse in one connected substantial Urdu paragraph. Identify Hebrew, Aramaic and Greek correctly, including mixed-language verses. Explain conjunctions and articles too; distinguish punctuation and Masoretic paragraph markers from lexical words. Give only real relevant Bible references; do not invent dictionary citations, roots or historical claims. Do not transfer every dictionary sense into this occurrence. State meaningful uncertainty. Compare the supplied Urdu translation fairly with this named edition; explain significant edition differences without inventing missing text. Do not repeat the whole-event commentary. Urdu pronunciation is a reading aid, not an exact phonetic transcription. Return the specified JSON only.`,
    messages: [{ role: 'user' as const, content: `Reference: ${original.bookId} ${original.chapter}:${original.verse}\nEdition: ${original.title}; source numbering: ${original.originalReference}\nExact source text: ${original.text}\nUrdu translation: ${urdu}\nTokens:\n${original.tokens.map((token, index) => `${index}: ${token}`).join('\n')}` }],
  }
}

async function generateStudy(original: OriginalVerse, urdu: string): Promise<VerseStudy> {
  const client = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY, timeout: 120000, maxRetries: 1 })
  const message = await client.messages.stream(verseStudyRequest(process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', original, urdu)).finalMessage()
  if (message.stop_reason === 'max_tokens') throw new PassageGenerationError('output_truncated')
  if (message.stop_reason !== 'end_turn') throw new Error('Incomplete study generation')
  return parseVerseStudy(JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join('')), original)
}

export function registerVerseStudy(app: express.Express, database: Database.Database, bible: Database.Database, source: Database.Database, books: Record<string, number>, generate = generateStudy) {
  database.exec(`CREATE TABLE IF NOT EXISTS verse_word_studies (
    cache_key TEXT PRIMARY KEY, bible_id TEXT NOT NULL, book_id TEXT NOT NULL, chapter INTEGER NOT NULL,
    verse INTEGER NOT NULL, edition TEXT NOT NULL, source_hash TEXT NOT NULL, detail_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`)
  const pending = new Map<string, Promise<VerseStudy>>()
  app.post('/api/verse-study', async (request, response) => {
    const { bookId, chapter, verse } = request.body || {}
    if (typeof bookId !== 'string' || !books[bookId] || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verse) || verse < 1) return response.status(400).json({ error: 'درست کتاب، باب اور آیت منتخب کریں۔' })
    const urdu = bible.prepare('SELECT text FROM verses WHERE book=? AND chapter=? AND verse=?').get(books[bookId], chapter, verse) as { text: string } | undefined
    if (!urdu) return response.status(404).json({ error: 'یہ آیت دستیاب نہیں ہے۔' })
    const original = originalVerse(source, bookId, chapter, verse, books[bookId])
    if (!original) return response.status(404).json({ error: 'اصل زبان کے اس نسخے میں یہ آیت دستیاب نہیں ہے؛ متن خود سے تشکیل نہیں دیا گیا۔' })
    const hash = createHash('sha256').update(original.text + '\n' + urdu.text).digest('hex')
    const key = `verse-study-v1:189:${bookId}:${chapter}:${verse}:${original.edition}:${hash}`
    const cached = database.prepare('SELECT detail_json FROM verse_word_studies WHERE cache_key=?').get(key) as { detail_json: string } | undefined
    if (cached) {
      try { return response.json({ study: parseVerseStudy(JSON.parse(cached.detail_json), original), source: 'database' }) } catch { /* Regenerate invalid resources. */ }
    }
    if (generate === generateStudy && !process.env.CLAUDE_API_KEY) return response.status(503).json({ original, error: 'لفظی مطالعے کے لیے AI سروس کی کلید ترتیب نہیں دی گئی۔' })
    try {
      let task = pending.get(key)
      if (!task) {
        task = generate(original, urdu.text).then(value => {
          const study = parseVerseStudy(normalizeReadingContent(value), original)
          database.prepare('INSERT OR REPLACE INTO verse_word_studies(cache_key,bible_id,book_id,chapter,verse,edition,source_hash,detail_json) VALUES(?,?,?,?,?,?,?,?)')
            .run(key, '189', bookId, chapter, verse, original.edition, hash, JSON.stringify(study))
          return study
        })
        pending.set(key, task)
        const clear = () => pending.delete(key)
        void task.then(clear, clear)
      }
      return response.json({ study: await task, source: 'claude' })
    } catch (error) {
      console.error('[verse-study]', { code: error instanceof Anthropic.APIError ? `anthropic_${error.status || 'connection'}` : error instanceof Error ? error.message : 'generation_error' })
      return response.status(502).json({ original, error: 'لفظی مطالعہ مکمل نہیں ہو سکا۔ دوبارہ کوشش کریں۔' })
    }
  })
}
