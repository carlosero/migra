// Invitation links: /unirse/<code>.

/** Where an invitation opens. */
export function joinPath(code: string): string {
  return `/unirse/${code}`
}

/** The link to send: this app's address and /unirse/<code>. */
export function inviteLink(code: string, origin: string = window.location.origin): string {
  return `${origin}${joinPath(code)}`
}

/** The code of an invitation a path goes back to (`?next=/unirse/<code>`), or null. */
export function inviteInPath(path: string | null): string | null {
  return /^\/unirse\/([A-Za-z0-9_-]{16})$/.exec(path ?? '')?.[1] ?? null
}
