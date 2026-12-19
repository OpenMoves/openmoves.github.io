// Your games, the same ones in Review and in Study: the accounts of each site and the PGN files.

import { Button } from '@mantine/core'
import { Fragment, useMemo, useRef, useState } from 'react'
import { EXTRA_ACCOUNTS, readExtraAccounts, saveExtraAccount } from '../storage/gameUsernames'
import { preference, remember } from '../storage/reviewPrefs'
import { countRows } from './accountRows'
import { GameAccount, useAccount } from './GameAccount'
import { providers, type Provider } from './gameSources'
import { PgnFiles, usePgnFiles } from './PgnFileCards'
import type { ReviewSource } from './reviewGames'

type AccountState = ReturnType<typeof useAccount>

/** Every row of one site, always the same hooks: the first row, then EXTRA_ACCOUNTS (4) more. */
function useSiteAccounts(provider: Provider, several: boolean, shown: boolean[]): AccountState[] {
  const first = useAccount(provider)
  const second = useAccount(provider, 1, several && shown[0])
  const third = useAccount(provider, 2, several && shown[1])
  const fourth = useAccount(provider, 3, several && shown[2])
  const fifth = useAccount(provider, 4, several && shown[3])
  return [first, second, third, fourth, fifth]
}

const listedRows = (provider: Provider) => readExtraAccounts(provider).map((row) => row !== null)

/** The previous array while it holds the same items, so memos that depend on it hold too. */
function useSameItems<T>(items: T[]): T[] {
  const last = useRef(items)
  if (last.current.length !== items.length || items.some((item, i) => item !== last.current[i])) last.current = items
  return last.current
}

export function useSavedGames() {
  // Advanced settings → Several accounts per site. Off, each site lists only its first row; the
  // other rows keep their names, checkboxes and saved games for when it is on again.
  const [several, setSeveral] = useState(() => preference('several') === 'on')
  const [listedSlots, setListedSlots] = useState(() => ({ lichess: listedRows('lichess'), chesscom: listedRows('chesscom') }))
  const [focusRow, setFocusRow] = useState('')
  const rows = [...useSiteAccounts('lichess', several, listedSlots.lichess), ...useSiteAccounts('chesscom', several, listedSlots.chesscom)]
  const pgn = usePgnFiles()
  const accounts = rows.filter((a) => !a.slot || (several && listedSlots[a.provider][a.slot - 1]))
  const counted = countRows(accounts)
  const duplicate = (a: AccountState) => !!counted.find((c) => c.row === a)?.duplicate
  // A site's first row, even without a name, keeps the default prompts; other rows need one.
  const included = counted.filter((c) => c.counts || (!c.row.slot && c.row.included)).map((c) => c.row)
  const siteRows = (provider: Provider) => accounts.filter((a) => a.provider === provider)
  /** The site, and the username when the site lists several rows. */
  const siteOf = (a: AccountState) => siteRows(a.provider).length > 1 && a.username.trim() ? a.site + ' (' + a.username.trim() + ')' : a.site

  function switchSeveral(on: boolean) {
    setSeveral(on)
    remember('several', on ? 'on' : null)
  }

  function addRow(provider: Provider) {
    const index = listedSlots[provider].indexOf(false)
    if (index < 0) return
    void saveExtraAccount(provider, index, { username: '', included: true })
    setListedSlots({ ...listedSlots, [provider]: listedSlots[provider].map((on, i) => on || i === index) })
    setFocusRow(provider + (index + 1))
  }

  function removeRow(a: AccountState) {
    // Takes the row off the list only: its saved games stay, and entering the name again shows them.
    a.edit('')
    void saveExtraAccount(a.provider, a.slot - 1, null)
    setListedSlots({ ...listedSlots, [a.provider]: listedSlots[a.provider].map((on, i) => on && i !== a.slot - 1) })
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.account-add[data-provider=${a.provider}]`)?.focus())
  }

  const selections = useSameItems(included.flatMap((a) => a.selection ? [a.selection] : []))
  const sources = useMemo((): ReviewSource[] => [...selections.map(({ source }) => source), ...pgn.sources], [selections, pgn.sources])
  return {
    accounts, included, pgn, sources, several, focusRow, duplicate, siteRows, siteOf, switchSeveral, addRow, removeRow,
    reading: included.some((a) => a.reading) || pgn.list.some(({ file, games }) => file.included && !games),
    /** A date chosen for an account can't be used. */
    invalid: included.some((a) => a.selection?.error),
    /** Nothing was loaded or uploaded yet. */
    setup: !accounts.some((a) => a.loaded) && !pgn.list.length,
  }
}

/** A card for each account and PGN file, with the buttons that add more. `dates`: choose which games count. */
export function SavedGames({ state, dates = false }: { state: ReturnType<typeof useSavedGames>; dates?: boolean }) {
  return (
    <div className="review-sources">
      {(['lichess', 'chesscom'] as const).map((provider) => {
        const listed = state.siteRows(provider)
        return (
          <Fragment key={provider}>
            {listed.map((a, i) => (
              <GameAccount key={a.provider + a.slot} state={a} dates={dates} number={listed.length > 1 ? i + 1 : undefined}
                duplicate={state.duplicate(a)} autoFocus={state.focusRow === a.provider + a.slot}
                onRemove={a.slot ? () => state.removeRow(a) : undefined} />
            ))}
            {state.several && listed.length <= EXTRA_ACCOUNTS && (
              <Button size="sm" className="account-add" data-provider={provider} onClick={() => state.addRow(provider)}>
                + Add {providers[provider]} account
              </Button>
            )}
          </Fragment>
        )
      })}
      <PgnFiles state={state.pgn} />
      {state.setup && <p className="muted small">Games stay in this browser.</p>}
    </div>
  )
}
