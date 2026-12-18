import { usernameKey, type Provider } from './gameSources'

export interface AccountRow {
  provider: Provider
  username: string
  included: boolean
}

export interface CountedRow<T extends AccountRow> {
  row: T
  /** The same account (case aside) is listed in an earlier row of this site, which decides for both. */
  duplicate: boolean
  /** Checked, named and listed first: its saved games are in the results. */
  counts: boolean
}

export const accountId = ({ provider, username }: Pick<AccountRow, 'provider' | 'username'>) =>
  provider + '/' + usernameKey(username)

/** Which listed rows contribute games. Unlisted rows (removed, or hidden with Advanced off) are
 * not passed in, so they never count, but their saved games stay. Sites are always distinct. */
export function countRows<T extends AccountRow>(rows: T[]): CountedRow<T>[] {
  const listed = new Set<string>()
  return rows.map((row) => {
    const named = !!row.username.trim()
    const id = accountId(row)
    const duplicate = named && listed.has(id)
    if (named) listed.add(id)
    return { row, duplicate, counts: row.included && named && !duplicate }
  })
}
