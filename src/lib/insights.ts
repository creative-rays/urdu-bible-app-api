export type OriginalWord = {
  original: string
  language: 'hebrew' | 'greek' | 'aramaic'
  urduPronunciation: string
  root: string
  meaning: string
}

export type PassageSection = {
  startVerse: number
  endVerse: number
  context: string
  historical: string
  analysis: string
  words: OriginalWord[]
}

export function parsePassageSections(value: unknown, verseNumbers: number[]): PassageSection[] {
  if (!Array.isArray(value) || !value.length) throw new Error('Missing passage sections')
  const covered: number[] = []
  const requested = new Set(verseNumbers)
  for (const section of value) {
    if (!section || !Number.isInteger(section.startVerse) || !Number.isInteger(section.endVerse) || section.startVerse > section.endVerse ||
      !requested.has(section.startVerse) || !requested.has(section.endVerse) ||
      !['context', 'historical', 'analysis'].every((key) => typeof section[key] === 'string') || !Array.isArray(section.words)) throw new Error('Invalid passage section')
    for (const word of section.words) {
      if (!word || !['hebrew', 'greek', 'aramaic'].includes(word.language) ||
        !['original', 'urduPronunciation', 'root', 'meaning'].every((key) => typeof word[key] === 'string' && word[key].trim()) ||
        ![word.original, word.root].every((text) => (word.language === 'greek' ? /[\u0370-\u03ff\u1f00-\u1fff]/ : /[\u0590-\u05ff]/).test(text))) throw new Error('Invalid original-language word')
    }
    for (let n = section.startVerse; n <= section.endVerse; n++) {
      if (covered.length > verseNumbers.length) throw new Error('Invalid section range')
      if (requested.has(n)) covered.push(n)
    }
  }
  if (JSON.stringify(covered) !== JSON.stringify(verseNumbers)) throw new Error('Incomplete passage coverage')
  return value as PassageSection[]
}
