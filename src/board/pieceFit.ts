import { PIECE_SPRITE } from './pieceSprite'

/**
 * Lichess draws the same Cburnett pieces (chessground.cburnett.css), each at its own size in the
 * square. These place every piece of this sprite the same way: its drawn height, top edge and
 * horizontal centre match Lichess's as a share of the square, so each piece has Lichess's scale.
 * [scale, x, y] in the sprite's 40-unit square, measured by tests/pieceScale.html.
 */
const LICHESS_FIT: Record<string, readonly [number, number, number]> = {
  wk: [1.0074, -0.149, 0.296], bk: [1.0074, -0.149, 0.296],
  wq: [1.0036, -0.072, -0.573], bq: [1, 0, 0.444],
  wr: [1.0256, -0.513, -0.205], br: [1.0256, -0.513, -0.205],
  wb: [1.0074, -0.148, -0.593], bb: [1.0074, -0.148, -0.593],
  wn: [1.0159, -0.331, 0.127], bn: [1.0115, -0.245, 0.153],
  wp: [1.0598, -1.197, -1.538], bp: [1.0598, -1.197, -0.479],
}

/**
 * The sprite with every piece at Lichess's scale. Both board renderers, and every icon, draw
 * these symbols across the whole square (viewBox 0 0 40 40), so a piece is the same size on
 * every page.
 */
export const BOARD_SPRITE = PIECE_SPRITE.replace(
  /<symbol id="op-([wb][kqrbnp])"([^>]*)>(.*?)<\/symbol>/g,
  (_, id: string, attributes: string, body: string) => {
    const [scale, x, y] = LICHESS_FIT[id]
    return `<symbol id="op-${id}"${attributes}><g transform="translate(${x} ${y}) scale(${scale})">${body}</g></symbol>`
  },
)
