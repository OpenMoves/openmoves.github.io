// Helpers shared by the browser test pages (tests/*.html), which fail by throwing.

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Checks `test` every `every` ms until it returns a truthy value, and returns that value. After
 * `ms` it fails with `message`; a function message describes the state when the wait timed out.
 */
export async function waitFor<T>(
  test: () => T | Promise<T>,
  message: string | (() => string | Promise<string>),
  ms = 8000,
  every = 25,
): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value as NonNullable<T>
    if (performance.now() >= deadline) throw new Error(typeof message === 'string' ? message : await message())
    await sleep(every)
  }
}
