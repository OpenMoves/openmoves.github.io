import { writeFileSync } from 'node:fs'

const rate = 44100
const pi = Math.PI

// Excite a group of wood resonances in a short burst. Each group has its
// own arrival time, spread, and ring-down. Times are in milliseconds.
function knock(track, offset, gain, modes) {
  for (const [hz, level, peak, width, phase] of modes) {
    for (let i = 0; i < track.length; i++) {
      const ms = (i * 1000) / rate - offset
      if (ms <= 0) continue
      const dt = ms - peak
      // Fade in each impact separately, including the second one in a capture.
      const attack = ms < 2 ? Math.sin((ms * pi) / 4) ** 2 : 1
      const envelope = attack * Math.exp(-0.5 * (dt / width) ** 2)
      track[i] += level * gain * envelope * Math.cos((2 * pi * hz * dt) / 1000 + phase)
    }
  }
}

// Each row gives frequency (Hz), amplitude, peak time (ms), width (ms) and phase (radians).
const wood = [
  [133, 0.067, 10, 7, 1.4],
  [348, 0.236, 5, 2.5, 1.8],
  [555, 0.645, 8, 3.05, 0.6],
  [634, 0.33, 7, 1.9, -1.4],
  [865, 0.93, 5.9, 1.14, -0.62],
  [1120, 0.332, 5.5, 1.35, -2.2],
  [1740, 0.105, 5.1, 1.6, 1.5],
  [2810, 0.034, 5.4, 1.8, 0.8],
  [4390, 0.009, 5.1, 1, -1.1],
]
const strike = [
  [127, 0.06, 11, 7.5, -1.1],
  [347, 0.115, 5, 3, -0.4],
  [582, 0.26, 6.6, 2.2, 1.6],
  [841, 0.36, 6.9, 2.9, 0.18],
  [1080, 0.36, 7.1, 2.85, -1.3],
  [1440, 0.36, 6.1, 1.8, -2.6],
  [1670, 0.39, 6.2, 1.6, 0.9],
  [1910, 0.62, 6.3, 1.65, 1.9],
  [2270, 0.16, 5.2, 0.9, -0.6],
  [2960, 0.14, 6.5, 2.2, -0.4],
  [3450, 0.065, 5, 1.5, 0.5],
  [5210, 0.065, 6.1, 2, 1.1],
  [7340, 0.015, 6.3, 1.4, -1.3],
]
const landing = [
  [128, 0.05, 13, 7, 0],
  [360, 0.14, 4.7, 2.4, 1.2],
  [533, 0.3, 7, 2.3, -0.4],
  [818, 0.48, 5, 2.2, 2.1],
  [1120, 0.43, 5.1, 2.3, -1.1],
  [1760, 0.24, 5.5, 1.5, -1.4],
  [2280, 0.22, 5.5, 1.4, 1.2],
  [3010, 0.08, 5, 1.7, -1],
]
const ring = [
  [124, 0.022, 18, 10, -2.1],
  [525, 0.032, 17, 7.3, 1.5],
  [601, 0.023, 23, 8, 0.7],
  [829, 0.029, 15, 8, -0.82],
  [970, 0.018, 22, 9, -0.18],
  [1175, 0.017, 17, 8, 1],
  [1515, 0.013, 14, 6, -0.9],
]

function render(name, length, impacts, level) {
  const track = new Float64Array(Math.round((length * rate) / 1000))
  for (const impact of impacts) knock(track, ...impact)
  // Subtle early reflections. The tail needs to die away before fast replays.
  const dry = track.slice()
  for (const [delay, gain] of [
    [10.6, 0.047],
    [14.4, -0.034],
    [20.1, 0.026],
    [28.2, -0.012],
    [37.7, 0.009],
    [46, -0.005],
    [52.1, 0.003],
    [61.4, 0.002],
  ]) {
    const n = Math.round((delay * rate) / 1000)
    for (let i = n; i < track.length; i++) track[i] += gain * dry[i - n]
  }
  for (let i = 0; i < track.length; i++) {
    const edge = Math.min(1, (track.length - 1 - i) / (rate * 0.009))
    track[i] *= Math.sin((edge * pi) / 2) ** 2
  }
  writeWav(name, track, level)
}

// Write mono 16-bit PCM, keeping the browser playback path free of synthesis work.
function writeWav(name, track, level) {
  const scale = level / Math.max(...track.map(Math.abs))
  const out = Buffer.alloc(44 + track.length * 2)
  out.write('RIFF')
  out.writeUInt32LE(out.length - 8, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(2 * rate, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(track.length * 2, 40)
  track.forEach((v, i) => out.writeInt16LE(Math.round(scale * v * 32767), 44 + i * 2))
  writeFileSync(new URL(`../src/practice/audio/${name}.wav`, import.meta.url), out)
}

// Keep the softer pair just as short, with a little less upper-mid attack.
function soften(modes) {
  return modes.map(([hz, level, peak, width, phase]) => [
    hz * 0.945,
    level * (hz < 780 ? 1 : hz < 1500 ? 0.76 : 0.55),
    peak,
    width,
    phase,
  ])
}

render(
  'move',
  92,
  [
    [0, 1, wood],
    [0, 0.85, ring],
  ],
  0.61,
)
render(
  'capture',
  112,
  [
    [0, 1, strike],
    [0, 1.15, ring],
    [35, 0.35, landing],
    [35, 0.4, ring],
  ],
  0.575,
)
render(
  'soft-move',
  92,
  [
    [0, 1, soften(wood)],
    [0, 0.85, ring],
  ],
  0.405,
)
render(
  'soft-capture',
  112,
  [
    [0, 1, soften(strike)],
    [0, 1.05, ring],
    [35, 0.3, soften(landing)],
    [35, 0.4, ring],
  ],
  0.39,
)
