export type Hymn = {
  id: number
  type: 'zaboor' | 'geet'
  title: string
  text: string
  alphabet_key: string | null
  roman_text?: string | null
  raw_text?: string | null
  source_url?: string | null
  urdu_stanzas_json?: string | null
  roman_stanzas_json?: string | null
  raw_stanzas_json?: string | null
}

export const urduAlphabet = ['ا', 'ب', 'پ', 'ت', 'ٹ', 'ث', 'ج', 'چ', 'ح', 'خ', 'د', 'ڈ', 'ذ', 'ر', 'ڑ', 'ز', 'ژ', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ک', 'گ', 'ل', 'م', 'ن', 'و', 'ہ', 'ھ', 'ء', 'ی', 'ے']

// Normalize presentation forms, vowel marks and Arabic keyboard variants only.
// Never transliterate English initials: A can stand for either ا or ع.
export const normalizeUrdu = (value: string) => value.normalize('NFKC').normalize('NFD')
  .replace(/\p{M}/gu, '')
  .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .replace(/ك/g, 'ک').replace(/[يى]/g, 'ی').replace(/[هة]/g, 'ہ')

const hasUrdu = (value: string) => /[\u0621-\u063a\u0641-\u064a\u0671-\u06d3]/u.test(value)

export function urduTitle(hymn: Hymn): string {
  if (hasUrdu(hymn.title)) return hymn.title.trim()
  return hymn.text.split(/\r?\n/).map((line) => line.trim())
    .find((line) => hasUrdu(line) && !/^[([][^\n]*[)\]]$/.test(line) && !/^[\s\d۰-۹٠-٩]*(?:کورس|بند|Chorus|Verse)[^\n]*$/i.test(line)) || hymn.title
}

export function initialLetter(hymn: Hymn): string {
  const first = normalizeUrdu(urduTitle(hymn)).match(/\p{L}/u)?.[0] || ''
  return ({ 'ں': 'ن' } as Record<string, string>)[first] || first
}

export function lyricStanzas(text: string, stanzaJson?: string | null): string[] {
  if (stanzaJson) {
    try {
      const parsed: unknown = JSON.parse(stanzaJson)
      if (Array.isArray(parsed) && parsed.length && parsed.every((stanza) =>
        Array.isArray(stanza) && stanza.length && stanza.every((line) => typeof line === 'string'),
      )) return parsed.map((stanza: string[]) => stanza.join('\n'))
    } catch { /* Older entries can still be rendered from their plain text. */ }
  }
  // Preserve explicit verse boundaries. For plain text without boundaries,
  // separate the existing lyric lines instead of inventing verse groupings.
  return text.trim().split(/\r?\n\s*\r?\n/).length > 1
    ? text.trim().split(/\r?\n\s*\r?\n/)
    : text.split(/\r?\n/).filter((line) => line.trim())
}
