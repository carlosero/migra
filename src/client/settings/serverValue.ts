import { useState } from 'react'

/**
 * The value of a field that shows something of the household. It starts as
 * the server's (often the copy kept on the device) and follows it while
 * nothing is being changed here: the fresh copy that comes a moment after
 * opening, or what someone else or Claude changes, shows up by itself, and
 * what is being written stays. `normalize` is how the field compares with
 * the server (spaces trimmed, say): a value that only differs in that is no
 * change of its own.
 */
export function useServerValue(
  server: string,
  normalize: (value: string) => string = (value) => value,
): [string, (value: string) => void] {
  const [value, setValue] = useState(server)
  const [seen, setSeen] = useState(server)
  if (seen !== server) {
    // State adjusted to a new prop while rendering, as React recommends over an effect.
    setSeen(server)
    if (normalize(value) === seen) setValue(server)
  }
  return [value, setValue]
}
