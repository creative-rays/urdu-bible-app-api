import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import Anthropic from '@anthropic-ai/sdk'
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { registerFeedback } from './feedback.js'
import { readingContent } from './reading-content.js'
import { preferredUrduTerms, normalizeReadingContent } from '../src/lib/terminology.js'
import { registerCommentary } from './commentary.js'
import { parsePassageSections, type PassageSection } from '../src/lib/insights.js'
import { parseGeneratedPassage, passageRequest, PassageGenerationError } from './passage-generation.js'
import { LOCAL_BIBLE_ID, LOCAL_BIBLE_SOURCE, openLocalBible } from './local-bible.js'
import { createPassageResolver } from './passage-units.js'
import { registerVerseStudy } from './verse-study.js'

const app = express()
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,https://bible.cyfpakistan.org,https://localhost,http://localhost').split(',')
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)) }))
app.use(express.json())
app.use(readingContent)
const port = Number(process.env.PORT || 8787)

mkdirSync('data', { recursive: true })
const database = new Database('data/urdu-bible.sqlite')
database.pragma('journal_mode = WAL')
database.pragma('busy_timeout = 10000')
const localBible = openLocalBible()

database.exec(`
CREATE TABLE IF NOT EXISTS ai_insights (
  reference_key TEXT PRIMARY KEY,
  context TEXT,
  analysis TEXT,
  references_json TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bible_chapters (
  cache_key TEXT PRIMARY KEY,
  bible_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter TEXT NOT NULL,
  verses_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS passage_sections (
  cache_key TEXT PRIMARY KEY,
  bible_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter TEXT NOT NULL,
  sections_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  excerpt TEXT,
  body TEXT NOT NULL,
  image_url TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sermons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  speaker TEXT,
  youtube_url TEXT NOT NULL,
  description TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS worship_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  youtube_url TEXT,
  alphabet_key TEXT,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_reference TEXT,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`)

if ((database.prepare('SELECT COUNT(*) AS c FROM articles').get() as { c: number }).c === 0) {
  database.prepare('INSERT INTO articles (title, excerpt, body) VALUES (?, ?, ?)').run('بائبل کی تعلیمات پر غور', 'مختصر تعارف', 'یہ ایک نمونہ مضمون ہے۔')
}
if ((database.prepare('SELECT COUNT(*) AS c FROM sermons').get() as { c: number }).c === 0) {
  database.prepare('INSERT INTO sermons (title, speaker, youtube_url, description) VALUES (?, ?, ?, ?)').run('امید کا پیغام', 'نمونہ واعظ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'نمونہ وعظ')
}
if ((database.prepare('SELECT COUNT(*) AS c FROM worship_items').get() as { c: number }).c === 0) {
  const insert = database.prepare('INSERT INTO worship_items (type, title, text, youtube_url, alphabet_key) VALUES (?, ?, ?, ?, ?)')
  insert.run('zaboor', 'خدا میری پناہ ہے', 'خدا ہماری پناہ اور طاقت ہے۔\nہم تیرے نام کی حمد کرتے ہیں۔', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'خ')
  insert.run('geet', 'یسوع ہمارا نجات دہندہ', 'یسوع نام میں آزادی ہے۔\nہم تیری حمد کرتے ہیں۔', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'ی')
}

const normalizeUrdu = (text: string) => preferredUrduTerms(text)
  .replace(/Allāh/g, 'Khuda')
  .replace(/Allah/g, 'Khuda')

const usfmBooks: Record<string, number> = {
  GEN:1,EXO:2,LEV:3,NUM:4,DEU:5,JOS:6,JDG:7,RUT:8,'1SA':9,'2SA':10,'1KI':11,'2KI':12,'1CH':13,'2CH':14,EZR:15,
  NEH:16,EST:17,JOB:18,PSA:19,PRO:20,ECC:21,SNG:22,ISA:23,JER:24,LAM:25,EZK:26,DAN:27,HOS:28,JOL:29,AMO:30,OBA:31,
  JON:32,MIC:33,NAM:34,HAB:35,ZEP:36,HAG:37,ZEC:38,MAL:39,MAT:40,MRK:41,LUK:42,JHN:43,ACT:44,ROM:45,'1CO':46,'2CO':47,
  GAL:48,EPH:49,PHP:50,COL:51,'1TH':52,'2TH':53,'1TI':54,'2TI':55,TIT:56,PHM:57,HEB:58,JAS:59,'1PE':60,'2PE':61,'1JN':62,'2JN':63,'3JN':64,JUD:65,REV:66,
}

app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))

app.get('/api/books/:book/chapters', (request, response) => {
  const bookNumber = usfmBooks[String(request.params.book).toUpperCase()]
  if (!bookNumber) return response.status(404).json({ error: 'Book not found' })
  const chapters = localBible.prepare('SELECT DISTINCT chapter FROM verses WHERE book = ? ORDER BY chapter').all(bookNumber) as Array<{ chapter: number }>
  return response.json({ chapters: chapters.map((row) => row.chapter) })
})

app.get('/api/chapter', (request, response) => {
  const book = String(request.query.book || 'GEN').toUpperCase()
  const chapter = String(request.query.chapter || '1')
  const bibleId = LOCAL_BIBLE_ID
  const bookNumber = usfmBooks[book]

  if (bookNumber) {
    const rows = localBible.prepare('SELECT verse, text FROM verses WHERE book = ? AND chapter = ? ORDER BY verse ASC')
      .all(bookNumber, Number(chapter)) as Array<{ verse: number; text: string }>
    if (rows.length) {
      const verses = rows.map((row) => ({ number: row.verse, text: normalizeUrdu(row.text.replace(/^¶\s*/, '').trim()), context: '', analysis: '', references: [] }))
      return response.json({ bibleId, verses, source: LOCAL_BIBLE_SOURCE })
    }
  }

  return response.status(404).json({ error: 'Chapter not found in local Bible database' })
})

app.post('/api/analyze', async (request, response) => {
  const { verseText, reference, tab } = request.body as { verseText?: string; reference?: string; tab?: 'context'|'analysis'|'references' }
  if (!verseText || !reference || !tab) return response.status(400).json({ error: 'Missing input' })

  const cacheKey = `${LOCAL_BIBLE_ID}:${reference}`
  const cached = database.prepare('SELECT context, analysis, references_json FROM ai_insights WHERE reference_key = ?').get(cacheKey) as any
  if (tab === 'context' && cached?.context) return response.json({ context: cached.context })
  if (tab === 'analysis' && cached?.analysis) return response.json({ analysis: cached.analysis })
  if (tab === 'references' && cached?.references_json) return response.json({ references: JSON.parse(cached.references_json) })
  if (!process.env.CLAUDE_API_KEY) return response.status(503).json({ error: 'CLAUDE_API_KEY is not configured' })

  const prompts = {
    context: `حوالہ: ${reference}\nآیت: ${verseText}\nاس آیت کا مختصر تاریخی پس منظر، ثقافتی سیاق، اور بائبل کے اندر سیاق اردو میں 2 تا 3 جملوں میں لکھیں۔ صرف اردو متن۔`,
    analysis: `حوالہ: ${reference}\nآیت: ${verseText}\nاس آیت کا مختصر ادبی، الہامی اور متناتی تجزیہ اردو میں 2 تا 3 جملوں میں لکھیں۔ صرف اردو متن۔`,
    references: `حوالہ: ${reference}\nآیت: ${verseText}\nاس آیت کے 3 تا 5 مستند داخلی بائبل حوالے صرف اردو JSON array میں دیں، مثال: ["یوحنا 1:1","زبور 33:6"]`,
  }

  try {
    const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY })
    const message = await anthropic.messages.create({ model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 500, messages: [{ role: 'user', content: prompts[tab] }] })
    const text = preferredUrduTerms(message.content.filter((block) => block.type === 'text').map((block: any) => block.text).join('').trim())
    const upsert = database.prepare(`INSERT INTO ai_insights (reference_key, context, analysis, references_json) VALUES (?, ?, ?, ?) ON CONFLICT(reference_key) DO UPDATE SET context=CASE WHEN excluded.context IS NOT NULL THEN excluded.context ELSE ai_insights.context END, analysis=CASE WHEN excluded.analysis IS NOT NULL THEN excluded.analysis ELSE ai_insights.analysis END, references_json=CASE WHEN excluded.references_json IS NOT NULL THEN excluded.references_json ELSE ai_insights.references_json END, updated_at=CURRENT_TIMESTAMP`)
    if (tab === 'context') { upsert.run(cacheKey, text, null, null); return response.json({ context: text }) }
    if (tab === 'analysis') { upsert.run(cacheKey, null, text, null); return response.json({ analysis: text }) }
    const refs = JSON.parse(text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim())
    upsert.run(cacheKey, null, null, JSON.stringify(refs)); return response.json({ references: refs })
  } catch (error) {
    console.error(error)
    return response.status(502).json({ error: 'AI analysis request failed' })
  }
})

registerCommentary(app, database, localBible, usfmBooks, undefined, LOCAL_BIBLE_ID, createPassageResolver(database, localBible, usfmBooks))
registerVerseStudy(app, database, localBible, new Database('data/study_texts.sqlite', { readonly: true }), usfmBooks)

const passageRequests = new Map<string, Promise<PassageSection[]>>()

app.post('/api/passage-insights', async (request, response) => {
  const { book, chapter, verses } = request.body as { bibleId?: string; book?: string; chapter?: number; verses?: Array<{number:number;text:string}> }
  if (typeof book !== 'string' || !book.trim() || !Number.isInteger(chapter) || Number(chapter) < 1 || !Array.isArray(verses) || !verses.length || verses.length > 200 || !verses.every((verse) => Number.isInteger(verse.number) && verse.number > 0 && typeof verse.text === 'string' && verse.text.length < 10000)) return response.status(400).json({ error: 'Invalid passage input' })
  const selectedBibleId = LOCAL_BIBLE_ID
  const cacheKey = `${selectedBibleId}:${book}:${chapter}:words-v1`
  const cached = database.prepare('SELECT sections_json FROM passage_sections WHERE cache_key = ?').get(cacheKey) as { sections_json: string }|undefined
  if (cached) {
    try { return response.json({ sections: parsePassageSections(JSON.parse(cached.sections_json), verses.map((verse) => verse.number)), source: 'database' }) } catch { /* Regenerate incompatible cached insights. */ }
  }
  if (!process.env.CLAUDE_API_KEY) return response.status(503).json({ error: 'CLAUDE_API_KEY is not configured' })

  try {
    let pending = passageRequests.get(cacheKey)
    if (!pending) {
      pending = (async () => {
        const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY, timeout: 120000, maxRetries: 1 })
        const params = passageRequest(process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', book, chapter!, verses)
        // Stream upstream so long generations don't depend on one idle HTTP response.
        const message = await anthropic.messages.stream(params).finalMessage()
        console.info('[passage-insights]', { model: message.model, stopReason: message.stop_reason, outputTokens: message.usage.output_tokens })
        const sections = normalizeReadingContent(parseGeneratedPassage(message, verses.map((verse) => verse.number)))
        database.prepare('INSERT INTO passage_sections (cache_key, bible_id, book_id, chapter, sections_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET sections_json=excluded.sections_json, updated_at=CURRENT_TIMESTAMP')
          .run(cacheKey, selectedBibleId, book, String(chapter), JSON.stringify(sections))
        return sections
      })()
      passageRequests.set(cacheKey, pending)
      const clear = () => passageRequests.delete(cacheKey)
      void pending.then(clear, clear)
    }
    return response.json({ sections: await pending, source: 'claude' })
  } catch (error) {
    const upstream = error instanceof Anthropic.APIError ? error : null
    const code = error instanceof PassageGenerationError ? error.code : error instanceof Anthropic.APIConnectionTimeoutError ? 'anthropic_timeout' : upstream ? `anthropic_${upstream.status || 'connection'}` : 'invalid_structure'
    const messages: Record<string, string> = {
      output_truncated: 'وضاحت کا جواب ادھورا رہ گیا۔ دوبارہ کوشش کریں۔',
      anthropic_401: 'AI سروس کی API کلید درست نہیں ہے۔ منتظم سے رابطہ کریں۔',
      anthropic_402: 'AI سروس کا بیلنس دستیاب نہیں ہے۔ منتظم سے رابطہ کریں۔',
      anthropic_403: 'AI سروس کی اجازت دستیاب نہیں ہے۔ منتظم سے رابطہ کریں۔',
      anthropic_404: 'منتخب AI ماڈل دستیاب نہیں ہے۔ منتظم سے رابطہ کریں۔',
      anthropic_429: 'AI سروس مصروف ہے۔ کچھ دیر بعد دوبارہ کوشش کریں۔',
      anthropic_529: 'AI سروس مصروف ہے۔ کچھ دیر بعد دوبارہ کوشش کریں۔',
      anthropic_timeout: 'AI سروس سے جواب آنے میں زیادہ وقت لگا۔ دوبارہ کوشش کریں۔',
    }
    console.error('[passage-insights]', { code, model: process.env.CLAUDE_MODEL, upstreamStatus: upstream?.status, requestId: upstream?.requestID })
    return response.status(502).json({ error: messages[code] || 'وضاحت تیار نہیں ہو سکی۔ دوبارہ کوشش کریں۔', code })
  }
})

app.get('/api/articles', (_request, response) => response.json({ articles: database.prepare('SELECT * FROM articles ORDER BY published_at DESC, id DESC').all() }))
app.get('/api/sermons', (_request, response) => response.json({ sermons: database.prepare('SELECT * FROM sermons ORDER BY published_at DESC, id DESC').all() }))
app.get('/api/worship/:type', (request, response) => {
  response.set('Cache-Control', 'no-store')
  const type = String(request.params.type)
  if (!['zaboor', 'geet'].includes(type)) return response.status(400).json({ error: 'Invalid worship type' })
  return response.json({ items: database.prepare('SELECT * FROM worship_items WHERE type=? ORDER BY alphabet_key ASC, title ASC').all(type) })
})
registerFeedback(app, database)

const cmsAuthorized = (request: express.Request) => {
  const authorization = request.headers.authorization || ''
  if (!authorization.startsWith('Basic ')) return false
  const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  return separator >= 0 && decoded.slice(0, separator) === (process.env.CMS_USERNAME || 'admin') && decoded.slice(separator + 1) === (process.env.CMS_PASSWORD || 'change-me')
}
app.post('/api/cms/login', (request, response) => cmsAuthorized(request) ? response.json({ authenticated: true }) : response.status(401).json({ error: 'Invalid credentials' }))
const requireCms = (request: express.Request, response: express.Response, next: express.NextFunction) => cmsAuthorized(request) ? next() : response.status(401).json({ error: 'Authentication required' })
app.get('/api/cms/feedback', requireCms, (_request, response) => response.json({ feedback: database.prepare('SELECT * FROM feedback ORDER BY created_at DESC, id DESC').all() }))
app.patch('/api/cms/feedback/:id', requireCms, (request, response) => {
  const status = String((request.body as {status?:string}).status || '')
  if (!['new','reviewed','resolved'].includes(status)) return response.status(400).json({ error: 'Invalid status' })
  database.prepare('UPDATE feedback SET status=? WHERE id=?').run(status, String(request.params.id)); return response.json({ success: true })
})
app.post('/api/cms/articles', requireCms, (request, response) => {
  const { title, excerpt, body, imageUrl } = request.body as Record<string,string>
  if (!title?.trim() || !body?.trim()) return response.status(400).json({ error: 'Title and body required' })
  const result = database.prepare('INSERT INTO articles (title, excerpt, body, image_url) VALUES (?, ?, ?, ?)').run(title.trim(), excerpt || '', body.trim(), imageUrl || null)
  return response.status(201).json({ id: Number(result.lastInsertRowid) })
})
app.post('/api/cms/sermons', requireCms, (request, response) => {
  const { title, speaker, youtubeUrl, description } = request.body as Record<string,string>
  if (!title?.trim() || !youtubeUrl?.trim()) return response.status(400).json({ error: 'Title and YouTube URL required' })
  const result = database.prepare('INSERT INTO sermons (title, speaker, youtube_url, description) VALUES (?, ?, ?, ?)').run(title.trim(), speaker || '', youtubeUrl.trim(), description || '')
  return response.status(201).json({ id: Number(result.lastInsertRowid) })
})
app.post('/api/cms/worship', requireCms, (request, response) => {
  const { type, title, text, youtubeUrl, alphabetKey } = request.body as Record<string,string>
  if (!['zaboor','geet'].includes(type) || !title?.trim() || !text?.trim()) return response.status(400).json({ error: 'Invalid worship item' })
  const result = database.prepare('INSERT INTO worship_items (type, title, text, youtube_url, alphabet_key) VALUES (?, ?, ?, ?, ?)').run(type, title.trim(), text.trim(), youtubeUrl || null, alphabetKey || '')
  return response.status(201).json({ id: Number(result.lastInsertRowid) })
})
app.delete('/api/cms/:collection/:id', requireCms, (request, response) => {
  const collection = String(request.params.collection)
  const table = collection === 'articles' ? 'articles' : collection === 'sermons' ? 'sermons' : collection === 'worship' ? 'worship_items' : ''
  if (!table) return response.status(400).json({ error: 'Invalid collection' })
  database.prepare(`DELETE FROM ${table} WHERE id=?`).run(String(request.params.id)); return response.json({ success: true })
})

app.listen(port, () => console.log(`API server listening on http://localhost:${port}`))
