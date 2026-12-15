export type VerseReference = { bookId: string; chapter: number; verse: number }
export type OriginalVerse = VerseReference & {
  edition: string; title: string; sourceUrl: string; attribution: string
  originalReference: string; language: 'hebrew' | 'aramaic' | 'greek'; text: string; tokens: string[]
}
export type StudyWord = {
  index: number; original: string; language: 'hebrew' | 'aramaic' | 'greek'
  urduPronunciation: string; translation: string; lemma: string; explanation: string; references: string[]
}
export type VerseStudy = { original: OriginalVerse; words: StudyWord[]; translationNotes: string }

export function parseVerseStudy(value: unknown, original: OriginalVerse): VerseStudy {
  const item = value as { words?: StudyWord[]; translationNotes?: string } | null
  if (!item || typeof item.translationNotes !== 'string' || !Array.isArray(item.words) || item.words.length !== original.tokens.length) throw new Error('Incomplete verse word study')
  item.words.forEach((word, index) => {
    const letters = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')
    if (!word || word.index !== index || typeof word.original !== 'string' || letters(word.original) !== letters(original.tokens[index]) || !['hebrew', 'aramaic', 'greek'].includes(word.language)) throw new Error('Word study does not match the source verse')
    // The displayed form always comes from the edition, including its diacritics.
    word.original = original.tokens[index]
    if (![word.urduPronunciation, word.translation, word.lemma, word.explanation].every(v => typeof v === 'string' && v.trim())) throw new Error('Incomplete word details')
    if (!Array.isArray(word.references) || !word.references.every(v => typeof v === 'string' && v.trim())) throw new Error('Invalid word references')
  })
  return { original, words: item.words, translationNotes: item.translationNotes }
}
