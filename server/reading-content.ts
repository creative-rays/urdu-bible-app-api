import type express from 'express'
import { normalizeReadingContent } from '../src/lib/terminology.js'

/** Normalize public reading responses, preserving stored originals and CMS feedback. */
export const readingContent: express.RequestHandler = (request, response, next) => {
  const path = request.path
  if (['/api/chapter', '/api/articles', '/api/sermons', '/api/commentary', '/api/analyze', '/api/passage-insights'].includes(path) || path.startsWith('/api/worship/')) {
    const json = response.json.bind(response)
    response.json = (body) => json(normalizeReadingContent(body))
  }
  next()
}
