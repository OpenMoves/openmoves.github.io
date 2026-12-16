import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const started: { clip: string; time: number; rate: number; gain: number }[] = []
const stopped: string[] = []

beforeEach(() => {
  vi.resetModules()
  started.length = 0
  stopped.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(url.split('/').pop())),
  )
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      currentTime = 0
      destination = {}
      decodeAudioData(data: ArrayBuffer) {
        return Promise.resolve(new TextDecoder().decode(data))
      }
      createGain() {
        return { gain: { value: 1 }, connect: (output: unknown) => expect(output).toBe(this.destination) }
      }
      createBufferSource() {
        let output: GainNode
        return {
          buffer: '',
          playbackRate: { value: 1 },
          connect(node: GainNode) {
            output = node
            return node
          },
          stop() {
            stopped.push(this.buffer)
          },
          start(time: number) {
            started.push({ clip: this.buffer, rate: this.playbackRate.value, time, gain: output.gain.value })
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
  expect(started.every((s) => s.gain === 1)).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('uses the current volume for each move, including silence, and handles invalid values', async () => {
  const { unlockAudio, playMove } = await import('../src/practice/sound')
  unlockAudio()
  for (const volume of [35, 80, 0, -1, 115, NaN]) await playMove('e4', 'classic', false, volume)
  expect(started.map((s) => s.gain)).toEqual([0.35, 0.8, 0, 0, 1, 1])
})

it('previews a move and capture and cancels pending audio when muted', async () => {
  const { previewSounds, playMove, stopSounds } = await import('../src/practice/sound')
  await previewSounds('soft', 45)
  const pending = playMove('e4', 'soft')
  stopSounds()
  await pending
  expect(started).toEqual([
    { clip: 'soft-move.wav', time: 0, rate: 1, gain: 0.45 },
    { clip: 'soft-capture.wav', time: 0.45, rate: 1, gain: 0.45 },
  ])
  expect(stopped).toEqual(['soft-move.wav', 'soft-capture.wav'])
})

it('uses one lower knock for a miss, keeping the double impact for captures', async () => {
  const { unlockAudio, playMove } = await import('../src/practice/sound')
  unlockAudio()
  await playMove('Qxf7+', 'classic', true, 65)
  expect(started).toEqual([{ clip: 'move.wav', time: 0, rate: 0.78, gain: 0.65 }])
})
