import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const started: { clip: string; time: number; rate: number }[] = []

beforeEach(() => {
  vi.resetModules()
  started.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(url.split('/').pop())),
  )
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      currentTime = 0
      decodeAudioData(data: ArrayBuffer) {
        return Promise.resolve(new TextDecoder().decode(data))
      }
      createBufferSource() {
        return {
          buffer: '',
          playbackRate: { value: 1 },
          connect() {},
          stop() {},
          start(time: number) {
            started.push({ clip: this.buffer, rate: this.playbackRate.value, time })
          },
        }
      }
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

it('plays one clip per move, including checks, promotions and castling', async () => {
  const { unlockAudio, playMove } = await import('../src/practice/sound')
  unlockAudio()
  for (const san of ['e4', 'O-O', 'Bb5+', 'Qxf7#', 'exd8=Q+']) await playMove(san)
  expect(started.map((s) => s.clip)).toEqual(['move.wav', 'move.wav', 'move.wav', 'capture.wav', 'capture.wav'])
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('previews a move and capture and cancels pending audio when muted', async () => {
  const { previewSounds, playMove, stopSounds } = await import('../src/practice/sound')
  await previewSounds('soft')
  const pending = playMove('e4', 'soft')
  stopSounds()
  await pending
  expect(started).toEqual([
    { clip: 'soft-move.wav', time: 0, rate: 1 },
    { clip: 'soft-capture.wav', time: 0.45, rate: 1 },
  ])
})

it('uses one lower knock for a miss, keeping the double impact for captures', async () => {
  const { unlockAudio, playMove } = await import('../src/practice/sound')
  unlockAudio()
  await playMove('Qxf7+', 'classic', true)
  expect(started).toEqual([{ clip: 'move.wav', time: 0, rate: 0.78 }])
})
