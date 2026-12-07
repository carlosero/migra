import { useEffect, useState } from 'react'
import type { InviteInfo } from '../shared/api'
import { ApiError, invitesApi } from './api'
import { authErrorMessage } from './routes/LoginForm'

/** An invitation as the server sees it from here: whose household, and what it would do. */
export type Invitation =
  | { kind: 'loading' }
  | { kind: 'ready'; info: InviteInfo }
  | { kind: 'invalid' }
  | { kind: 'failed'; message: string }

/** Looks the invitation up; the second value asks again («Reintentar»). */
export function useInvitation(code: string): [Invitation, () => void] {
  const [invitation, setInvitation] = useState<Invitation>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    if (attempt > 0) setInvitation({ kind: 'loading' })
    invitesApi.view(code).then(
      (info) => {
        if (current) setInvitation({ kind: 'ready', info })
      },
      (error: unknown) => {
        if (!current) return
        if (error instanceof ApiError && error.code === 'invalid_invite') {
          setInvitation({ kind: 'invalid' })
        } else {
          setInvitation({ kind: 'failed', message: authErrorMessage(error) })
        }
      },
    )
    return () => {
      current = false
    }
  }, [code, attempt])

  return [invitation, () => setAttempt((n) => n + 1)]
}
