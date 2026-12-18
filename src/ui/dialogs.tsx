// Questions that need an answer before something is replaced or deleted. `ask` can be
// called from anywhere; the one <DialogHost/> in the app shows the question.

import { Button } from '@mantine/core'
import { useEffect, useState, type ReactNode } from 'react'
import { Dialog } from './Dialog'

export interface Choice {
  id: string
  label: string
  kind?: 'primary' | 'danger' | 'ghost'
}

export interface Question {
  title: string
  body: ReactNode
  /** Shown left to right; the last one is the default. Closing the dialog answers null. */
  choices: Choice[]
}

type Pending = { key: number; q: Question; resolve: (id: string | null) => void }

let show: ((p: Pending) => void) | null = null
let asked = 0

export function ask(q: Question): Promise<string | null> {
  return new Promise((resolve) => (show ? show({ key: ++asked, q, resolve }) : resolve(null)))
}

export async function confirm(opts: { title: string; body: ReactNode; ok: string; danger?: boolean }): Promise<boolean> {
  const id = await ask({
    title: opts.title,
    body: opts.body,
    choices: [
      { id: 'cancel', label: 'Cancel', kind: 'ghost' },
      { id: 'ok', label: opts.ok, kind: opts.danger ? 'danger' : 'primary' },
    ],
  })
  return id === 'ok'
}

export function DialogHost() {
  const [queue, setQueue] = useState<Pending[]>([])
  const current = queue[0]

  useEffect(() => {
    show = (p) => setQueue((q) => [...q, p])
    return () => {
      show = null
    }
  }, [])

  if (!current) return null
  const answer = (id: string | null) => {
    current.resolve(id)
    setQueue((q) => q.slice(1))
  }
  return (
    <Dialog key={current.key} question title={current.q.title} onClose={() => answer(null)}
      actions={current.q.choices.map((c, i) => (
        <Button key={c.id} variant={c.kind === 'ghost' ? 'subtle' : c.kind ? 'filled' : 'default'}
          color={c.kind === 'danger' ? 'red' : undefined} data-autofocus={i === current.q.choices.length - 1 || undefined} onClick={() => answer(c.id)}>
          {c.label}
        </Button>
      ))}>
      {current.q.body}
    </Dialog>
  )
}
