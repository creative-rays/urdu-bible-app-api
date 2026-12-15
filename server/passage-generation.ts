import type Anthropic from '@anthropic-ai/sdk'
import { parsePassageSections } from '../src/lib/insights.js'

export const passageSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['sections'],
  properties: {
    sections: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['startVerse', 'endVerse', 'context', 'historical', 'analysis', 'words'],
        properties: {
          startVerse: { type: 'integer' }, endVerse: { type: 'integer' },
          context: { type: 'string' }, historical: { type: 'string' }, analysis: { type: 'string' },
          words: { type: 'array', items: {
            type: 'object', additionalProperties: false,
            required: ['original', 'language', 'urduPronunciation', 'root', 'meaning'],
            properties: {
              original: { type: 'string' }, language: { type: 'string', enum: ['hebrew', 'greek', 'aramaic'] },
              urduPronunciation: { type: 'string' }, root: { type: 'string' }, meaning: { type: 'string' },
            },
          } },
        },
      },
    },
  },
}

export class PassageGenerationError extends Error {
  code: string
  constructor(code: string) { super(code); this.code = code }
}

export function parseGeneratedPassage(message: { stop_reason: string | null; content: Array<{ type: string; text?: string }> }, verseNumbers: number[]) {
  if (message.stop_reason === 'max_tokens') throw new PassageGenerationError('output_truncated')
  if (message.stop_reason === 'refusal') throw new PassageGenerationError('generation_refused')
  const text = message.content.filter((block) => block.type === 'text').map((block) => block.text || '').join('').trim()
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new PassageGenerationError('invalid_json') }
  if (!parsed || typeof parsed !== 'object' || !('sections' in parsed)) throw new PassageGenerationError('invalid_structure')
  return parsePassageSections(parsed.sections, verseNumbers)
}

export function passageRequest(model: string, book: string, chapter: number, verses: Array<{ number: number; text: string }>) {
  // This installed SDK forwards extra body fields. The current API supports output_config
  // even though this SDK version predates its TypeScript declaration.
  const params: Anthropic.MessageCreateParamsNonStreaming & { output_config: { effort: 'medium'; format: { type: 'json_schema'; schema: typeof passageSchema } } } = {
    model,
    max_tokens: 16000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: passageSchema } },
    messages: [{ role: 'user', content: `کتاب: ${book}، باب: ${chapter}\n${verses.map((verse) => `${verse.number}. ${verse.text}`).join('\n')}\nاس باب کو زیادہ سے زیادہ ۶ موضوعی حصوں میں تقسیم کریں۔ ہر موجود آیت ترتیب سے صرف ایک حصے میں آئے۔ startVerse اور endVerse متن میں موجود حقیقی آیت نمبر ہوں۔ ہر حصے میں context، historical اور analysis اردو میں ہر ایک صرف ۲ مختصر جملے ہوں۔ متعلقہ تاریخی، ثقافتی اور ادبی سیاق بیان کریں۔ words میں صرف ۱ یا ۲ اہم یقینی عبرانی، یونانی یا جہاں مناسب آرامی الفاظ دیں۔ original اور root اصل زبان کے رسم الخط میں، urduPronunciation اردو حروف میں، meaning اس سیاق کا مختصر اردو معنی ہو۔ یونانی میں root سے مراد بنیادی لغوی صورت ہے؛ فرضی تین حرفی جڑ نہ بنائیں۔ غیر یقینی اشتقاق مت گھڑیں۔ تاریخی پس منظر یا تجزیے میں جس اصل زبان کے لفظ کا ذکر ہو اسے words میں ضرور شامل کریں۔ جواب دی گئی JSON schema کے مطابق ہو۔` }],
  }
  return params
}
