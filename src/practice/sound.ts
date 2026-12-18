import move from './audio/move.wav'
import capture from './audio/capture.wav'
import softMove from './audio/soft-move.wav'
import softCapture from './audio/soft-capture.wav'

export type SoundSet = 'classic' | 'soft'
const classic = { move, capture }
const soft = { move: softMove, capture: softCapture }
const clips = (set: SoundSet) => (set === 'soft' ? soft : classic)

let context: AudioContext | undefined
const samples = new Map<string, Promise<AudioBuffer | null>>()
const active = new Set<AudioBufferSourceNode>()
let generation = 0

function sample(ctx: AudioContext, url: string) {
  const cached = samples.get(url)
  if (cached) return cached
  const pending = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error('Could not load board sound')
      return response.arrayBuffer()
    })
    .then((data) => ctx.decodeAudioData(data))
    .catch(() => {
      samples.delete(url) // Allow a later gesture to retry.
      return null
    })
  samples.set(url, pending)
  return pending
}

// Start Web Audio in the user gesture and warm both clips before the first reply.
export function unlockAudio(set: SoundSet = 'classic'): void {
  try {
    if (typeof AudioContext === 'undefined') return
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume().catch(() => {})
    void sample(context, clips(set).move)
    void sample(context, clips(set).capture)
  } catch {
    // Audio is optional in browsers that block it.
  }
}

/** The settings the two helpers below read. Without settings, sound is on, with the classic set. */
interface SoundSettings {
  sound?: boolean
  soundSet?: SoundSet
  volume?: number
}

/** Starts audio in a tap or key press, unless sound is off. */
export function unlockFor(settings?: SoundSettings): void {
  if (settings?.sound !== false) unlockAudio(settings?.soundSet)
}

/** A move's sound, unless sound is off. */
export function playFor(settings: SoundSettings | undefined, san: string, wrong = false): void {
  if (settings?.sound !== false) void playMove(san, settings?.soundSet, wrong, settings?.volume)
}

export function stopSounds(): void {
  generation++
  for (const source of active) source.stop()
  active.clear()
}

function play(ctx: AudioContext, buffer: AudioBuffer, volume: number, delay = 0, rate = 1) {
  const source = ctx.createBufferSource()
  const gain = ctx.createGain()
  gain.gain.value = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume / 100)) : 1
  source.buffer = buffer
  source.playbackRate.value = rate
  source.connect(gain).connect(ctx.destination)
  active.add(source)
  source.onended = () => active.delete(source)
  source.start(ctx.currentTime + delay)
}

export async function playMove(san: string, set: SoundSet = 'classic', wrong = false, volume = 100) {
  const ctx = context
  if (!ctx) return
  const id = generation
  // Checks and castling use the ordinary move or capture sound.
  const clip = !wrong && san.includes('x') ? clips(set).capture : clips(set).move
  const buffer = await sample(ctx, clip)
  if (!buffer || id !== generation || ctx.state !== 'running') return
  // Keep the two close impacts exclusive to captures.
  play(ctx, buffer, volume, 0, wrong ? 0.78 : 1)
}

export async function previewSounds(set: SoundSet, volume = 100) {
  stopSounds()
  unlockAudio(set)
  const ctx = context
  if (!ctx) return
  const id = generation
  const [tap, take] = await Promise.all([sample(ctx, clips(set).move), sample(ctx, clips(set).capture)])
  if (id !== generation || ctx.state !== 'running') return
  if (tap) play(ctx, tap, volume)
  if (take) play(ctx, take, volume, 0.45)
}
