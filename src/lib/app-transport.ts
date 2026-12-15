export type ApiReference = { bookId: string; chapter: number; verse: number }
export interface MobileStore {
  chapters(book: string): Promise<unknown>
  chapter(book: string, chapter: number): Promise<unknown>
  get(kind: string, reference: ApiReference): Promise<unknown | undefined>
  save(kind: string, reference: ApiReference, value: unknown): Promise<void>
}

/** Web uses the shared API; Android reads Bible/cached resources from native SQLite. */
export function createAppTransport(network: typeof fetch, apiOrigin: string, origin: string, mobile?: MobileStore): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : new Request(new URL(String(input), origin), init)
    const effective = input instanceof Request && init ? new Request(request, init) : request
    const url = new URL(effective.url)
    if (!url.pathname.startsWith('/api/') || ![origin, apiOrigin].includes(url.origin)) return network(input, init)
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
    effective.signal.throwIfAborted()
    if (mobile && effective.method === 'GET') {
      const chapterList = /^\/api\/books\/([A-Z0-9]+)\/chapters$/.exec(url.pathname)
      if (chapterList) return json(await mobile.chapters(chapterList[1]))
      if (url.pathname === '/api/chapter') return json(await mobile.chapter(url.searchParams.get('book') || 'GEN', Number(url.searchParams.get('chapter') || 1)))
    }
    const kind = url.pathname === '/api/commentary' ? 'commentary' : url.pathname === '/api/verse-study' ? 'verse-study' : undefined
    const reference = mobile && kind && effective.method === 'POST' ? await effective.clone().json() as ApiReference : undefined
    if (mobile && kind && reference) {
      const cached = await mobile.get(kind, reference)
      if (cached) return json(cached)
    }
    const target = apiOrigin ? `${apiOrigin}${url.pathname}${url.search}` : url.href
    const response = await network(new Request(target, effective))
    if (mobile && kind && reference && response.ok) await mobile.save(kind, reference, await response.clone().json())
    return response
  }
}
