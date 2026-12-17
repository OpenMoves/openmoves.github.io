import { BOARD_SPRITE } from '../board/pieceFit'

/** A trunk that forks in two; one branch kept, one pruned. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--logo-bg, #2e7d4f)" />
      <path d="M16 25v-7l-6.5-8.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M16 18l6.5-8.5"
        fill="none"
        stroke="#fff"
        strokeOpacity=".45"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="0.1 4.6"
      />
      <circle cx="16" cy="25" r="3" fill="#fff" />
      <circle cx="9.5" cy="9.5" r="3.2" fill="#fff" />
      <circle cx="22.5" cy="9.5" r="2.6" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.6" />
    </svg>
  )
}

/** The piece artwork, defined once for every board and icon on the page. */
export function PieceSprite() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs dangerouslySetInnerHTML={{ __html: BOARD_SPRITE }} />
    </svg>
  )
}
