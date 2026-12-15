/** Preferred wording for Urdu reading content; source-language forms stay verbatim. */
export function preferredUrduTerms(text: string): string {
  return text.replace(/[\p{L}\p{M}\u0640\u200c\u200d]+/gu, (token) => {
    const plain = token.normalize('NFKC').replace(/[\p{M}\u0640\u200c\u200d]/gu, '').replace(/[يى]/g, 'ی')
    if (plain === 'رب' || plain === 'اللہ' || plain === 'الله') return 'خُدا'
    if (plain === 'عیسی') return 'یسوع'
    return token
  })
}

const verbatimFields = new Set(['original', 'root', 'url', 'source_url', 'youtube_url', 'email', 'phone'])

export function normalizeReadingContent<T>(value: T, field = ''): T {
  if (verbatimFields.has(field)) return value
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return value
    if (field.endsWith('_json')) {
      try { return JSON.stringify(normalizeReadingContent(JSON.parse(value))) as T } catch { /* Plain text fallback. */ }
    }
    return preferredUrduTerms(value) as T
  }
  if (Array.isArray(value)) return value.map((item) => normalizeReadingContent(item)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeReadingContent(item, key)])) as T
  }
  return value
}
