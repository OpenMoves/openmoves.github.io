import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchStudy, parseStudyLink, studyFileName } from '../src/lichess'
import { parsePgn } from '../src/pgn/parse'

const studyId = 'Abcd1234'
const chapterId = 'EfGh5678'
const pgn = `[StudyName "White/Black"]
[ChapterName "The centre"]
[Orientation "white"]

1. e4 (1. d4 d5) e5 *`

describe('Lichess study links', () => {
  it.each(['Abcd1234', ' lichess.org/study/Abcd1234/ ', 'https://lichess.org/api/study/Abcd1234.pgn?foo=bar'])(
    'finds the study in %s',
    (url) => expect(parseStudyLink(url)).toEqual({ studyId }),
  )

  it.each([
    'https://lichess.org/study/Abcd1234/EfGh5678#12',
    'https://www.lichess.org/study/embed/Abcd1234/EfGh5678?theme=brown',
    'https://lichess.org/api/study/Abcd1234/EfGh5678.pgn',
  ])('finds both IDs in %s', (url) => expect(parseStudyLink(url)).toEqual({ studyId, chapterId }))

  it.each([
    '',
    'Abcd123',
    'https://lichess.org/Abcd1234',
    'https://lichess.org.example.com/study/Abcd1234',
    'https://name@lichess.org/study/Abcd1234',
    'https://lichess.org/study/Abcd1234/xyz',
    'https://lichess.org/study/Abcd1234/EfGh5678/extra',
  ])('rejects invalid links like %s', (url) => expect(parseStudyLink(url)).toBeNull())

  it('names a study and a single chapter using PGN headers, with fallbacks for unnamed files', () => {
    const game = parsePgn(pgn).games[0]
    expect(studyFileName({ studyId }, game)).toBe('White-Black.pgn')
    expect(studyFileName({ studyId, chapterId }, game)).toBe('White-Black – The centre.pgn')
    expect(studyFileName({ studyId }, parsePgn('1. c4 *').games[0])).toBe('Lichess study Abcd1234.pgn')
  })
})

describe('Lichess downloads', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([undefined, chapterId])(
    'downloads a PGN with variations and no credentials (chapter %s)',
    async (chapter) => {
      const request = vi.fn().mockResolvedValue(new Response(pgn))
      vi.stubGlobal('fetch', request)
      const { signal } = new AbortController()
      const text = await fetchStudy({ studyId, chapterId: chapter }, signal)
      expect(request).toHaveBeenCalledTimes(1)
      expect(request).toHaveBeenCalledWith(
        `https://lichess.org/api/study/Abcd1234${chapter ? '/EfGh5678' : ''}.pgn?orientation=true&comments=true&variations=true`,
        expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', signal }),
      )
      expect(text).toBe(pgn)
      expect(parsePgn(text).games[0].root.children).toHaveLength(2)
    },
  )

  it.each([
    [403, 'forbidden', /private/],
    [404, 'missing', /missing/],
    [429, 'slow down', /limiting/],
    [500, 'error', /later/],
    [200, '  ', /no PGN/],
    [200, '<!DOCTYPE html>', /no PGN/],
  ] as const)('reports unusable responses (%d, %s)', async (status, body, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })))
    await expect(fetchStudy({ studyId }, new AbortController().signal)).rejects.toThrow(message)
  })

  it('gives an offline fallback and preserves cancellation', async () => {
    const controller = new AbortController()
    const err = new Error('interrupted')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(err))
    await expect(fetchStudy({ studyId }, controller.signal)).rejects.toThrow(/upload the exported PGN/)
    controller.abort()
    await expect(fetchStudy({ studyId }, controller.signal)).rejects.toBe(err)
  })
})
