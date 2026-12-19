import { useMediaQuery } from '@mantine/hooks'
import type { ReactNode } from 'react'

/** A titled group of settings that a phone can fold away, open at first. Larger screens always show it. */
export function Foldable({ title, className, children }: {
  title: ReactNode; className: string; children: ReactNode
}) {
  // boardLayout.css gives phones their own layout up to 800px.
  const roomy = useMediaQuery('(min-width: 801px)', false, { getInitialValueInEffect: false })
  return roomy ? (
    <section className={className}>
      <h2>{title}</h2>
      {children}
    </section>
  ) : (
    <details className={className} open>
      <summary>{title}</summary>
      {children}
    </details>
  )
}
