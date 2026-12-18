// The synthetic app of reviewApp.ts, plus a White repertoire with a choice at your own move and
// a settled position like it, so Reduce lists a similar position. Driven over the DevTools
// protocol (tests/drivers/review-drive.mjs, boardui scenario); every fixture here is made up.
import './reviewApp'

const header = (title: string) => `[Event "${title}"]\n[Result "*"]\n\n`
const SIMILAR = [
  ['Spanish', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 *'],
  ['Italian', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 *'],
  ['Philidor', '1. e4 e5 2. Nf3 d6 3. Bc4 Nf6 4. d4 *'],
  ['Sicilian', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 *'],
].map(([t, m]) => header(t) + m).join('\n\n') + '\n'

;(window as unknown as { __seedBoardUi(): Promise<void> }).__seedBoardUi = async () => {
  const { initStorage, saveFile, saveSettings } = await import('../src/storage/slots')
  const kv = await initStorage()
  const slot = { color: 'w', id: 'cccc000000000001' } as const
  await saveFile(kv, 'practice', slot, 'Synthetic Similar.pgn', SIMILAR)
  await saveFile(kv, 'reduce', slot, 'Synthetic Similar.pgn', SIMILAR)
  await saveSettings(kv, slot, { sound: false } as Parameters<typeof saveSettings>[2])
}
