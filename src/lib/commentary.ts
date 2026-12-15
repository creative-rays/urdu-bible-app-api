import { parsePassageSections, type OriginalWord } from './insights.js'
import type { VerseReference } from './verse-study.js'

export type CommentaryWord = OriginalWord & {
  translationNote: string
  significance: string
  relatedReferences: string[]
  reference?: VerseReference
}
export type Commentary = {
  startChapter: number; startVerse: number; endChapter: number; endVerse: number
  title: string; summary: string
  sections: Array<{ heading: string; paragraphs: string[] }>
  interpretationNotes: string; scopeNote: string
  scriptureReferences: string[]; words: CommentaryWord[]
}
export type ContextVerse = { chapter: number; number: number; text: string }
export type CommentaryResult = { detail: Commentary; sources: Array<{ title: string; url: string }>; eventKey?: string }
export const verseOrder = (chapter: number, verse: number) => chapter * 1000 + verse

export function parseCommentary(value: unknown, verses: ContextVerse[], selected: { chapter: number; verse: number }): Commentary {
  if (!value || typeof value !== 'object') throw new Error('Invalid commentary')
  const item = value as Commentary
  if (![item.startChapter, item.endChapter, item.startVerse, item.endVerse].every((n) => Number.isInteger(n) && n > 0)) throw new Error('Invalid event boundaries')
  const start = verseOrder(item.startChapter, item.startVerse), end = verseOrder(item.endChapter, item.endVerse), target = verseOrder(selected.chapter, selected.verse)
  const available = new Set(verses.map((v) => verseOrder(v.chapter, v.number)))
  if (start > target || end < target || !available.has(start) || !available.has(end) || !available.has(target)) throw new Error('Event does not cover selected verse')
  if (![item.title, item.summary, item.scopeNote].every((text) => typeof text === 'string' && text.trim()) || typeof item.interpretationNotes !== 'string') throw new Error('Incomplete commentary')
  const stringList = (values: unknown): values is string[] => Array.isArray(values) && values.every((text) => typeof text === 'string' && text.trim())
  if (!Array.isArray(item.sections) || !item.sections.length || !item.sections.every((section) => section && typeof section.heading === 'string' && stringList(section.paragraphs) && section.paragraphs.length)) throw new Error('Invalid commentary sections')
  if (!stringList(item.scriptureReferences)) throw new Error('Invalid commentary references')
  parsePassageSections([{ startVerse: 1, endVerse: 1, context: '', historical: '', analysis: '', words: item.words }], [1])
  for (const word of item.words) {
    if (![word.translationNote, word.significance].every((text) => typeof text === 'string' && text.trim()) || !stringList(word.relatedReferences)) throw new Error('Incomplete word explanation')
  }
  return item
}
