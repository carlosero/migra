import { type ReactNode, useEffect, useState } from 'react'
import { Link, useLocation } from 'wouter'
import type { InviteInfo } from '../../shared/api'
import { ApiError, invitesApi } from '../api'
import { joinPath } from '../invite'
import { useSession } from '../session'
import { useTasks } from '../tasks/store'
import { AppIcon } from '../ui/AppIcon'
import { Button, buttonClass } from '../ui/Button'
import { FullPageMessage } from '../ui/FullPageMessage'
import { showToast } from '../ui/toast'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Auth.module.css'
import { authErrorMessage } from './LoginForm'

/** «Ana», «Ana y 1 persona más», «Ana y 3 personas más». */
export function whoIsThere(first: string, count: number): string {
  const others = count - 1
  if (others <= 0) return first
  return `${first} y ${others} ${others === 1 ? 'persona' : 'personas'} más`
}

const ABOUT =
  'Migra es la lista compartida de pendientes de la mudanza: todos los del hogar ven y cambian lo mismo, y Claude puede ayudar.'

type Loaded =
  | { kind: 'loading' }
  | { kind: 'ready'; info: InviteInfo }
  | { kind: 'invalid' }
  | { kind: 'failed'; message: string }

interface InvitationProps {
  code: string
  info: InviteInfo
  signedIn: boolean
}

/** The invitation, and what to do with it from here. */
function Invitation({ code, info, signedIn }: InvitationProps) {
  const { householdName, firstMember, memberCount, status } = info
  const user = useSession((s) => s.user)
  const [, navigate] = useLocation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const home = `«${householdName}»`

  async function join() {
    if (busy || !user) return
    setBusy(true)
    setError(null)
    try {
      const { householdId } = await invitesApi.join(code)
      // Another household: the copy of the one before is of no use.
      useTasks.getState().reset()
      useSession.getState().updateUser({ ...user, householdId })
      showToast(`Ya estás en ${home}`)
      navigate('/', { replace: true })
    } catch (err) {
      setError(authErrorMessage(err))
      setBusy(false)
    }
  }

  const toList = (
    <Link href="/" className={buttonClass({ variant: 'primary', block: true })}>
      Ir a la lista
    </Link>
  )

  let body: ReactNode
  if (status === 'anonymous') {
    body = (
      <>
        <p className={styles.notice}>{ABOUT}</p>
        <Link
          href={`/registro?invite=${encodeURIComponent(code)}`}
          className={buttonClass({ variant: 'primary', block: true })}
        >
          Crear cuenta
        </Link>
        <Link
          href={`/entrar?next=${encodeURIComponent(joinPath(code))}`}
          className={buttonClass({ block: true })}
        >
          Entrar
        </Link>
        <p className={styles.small}>
          ¿Ya tienes cuenta? Entra con ella: si tu hogar está vacío, te cambias a este.
        </p>
      </>
    )
  } else if (status === 'can_join') {
    body = (
      <>
        <p className={styles.notice}>{ABOUT}</p>
        <Button variant="primary" block disabled={busy} onClick={() => void join()}>
          {busy ? 'Uniéndote…' : `Unirme a ${home}`}
        </Button>
        {error ? (
          <p className={styles.formError} role="alert">
            {error}
          </p>
        ) : null}
        {user ? (
          <p className={styles.small}>
            Entraste como <strong>{user.email}</strong>.
          </p>
        ) : null}
      </>
    )
  } else if (status === 'member') {
    body = (
      <>
        <p className={styles.notice}>Ya estás en este hogar.</p>
        {toList}
      </>
    )
  } else if (status === 'not_empty') {
    body = (
      <>
        <p className={styles.notice}>
          Tu hogar ya tiene pendientes o a otra persona. Para unirte a {home}, el tuyo tiene que
          estar vacío: así no se pierde nada. No se ha tocado nada.
        </p>
        {toList}
      </>
    )
  } else {
    body = (
      <>
        <p className={styles.notice}>{home} ya tiene 8 personas, el máximo.</p>
        {signedIn ? (
          toList
        ) : (
          <Link href="/entrar" className={buttonClass({ block: true })}>
            Entrar
          </Link>
        )}
      </>
    )
  }

  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.brand}>
          <AppIcon size={56} />
          <p className={styles.eyebrow}>Te invitaron a</p>
          <h1 className={styles.title}>{home}</h1>
          <p className={styles.lead}>{whoIsThere(firstMember, memberCount)}</p>
        </div>
        <div className={styles.card}>{body}</div>
      </div>
    </main>
  )
}

/** One account's look at the invitation: mounted again when the account changes. */
function JoinAs({ code, signedIn }: { code: string; signedIn: boolean }) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    if (attempt > 0) setLoaded({ kind: 'loading' })
    invitesApi.view(code).then(
      (info) => {
        if (current) setLoaded({ kind: 'ready', info })
      },
      (error: unknown) => {
        if (!current) return
        if (error instanceof ApiError && error.code === 'invalid_invite') {
          setLoaded({ kind: 'invalid' })
        } else {
          setLoaded({ kind: 'failed', message: authErrorMessage(error) })
        }
      },
    )
    return () => {
      current = false
    }
  }, [code, attempt])

  if (loaded.kind === 'loading') return <FullPageMessage busy />
  if (loaded.kind === 'invalid') {
    return (
      <FullPageMessage
        title="Este enlace no vale"
        actions={
          signedIn ? (
            <Link href="/" className={buttonClass({ variant: 'primary' })}>
              Ir a la lista
            </Link>
          ) : (
            <Link href="/entrar" className={buttonClass({ variant: 'primary' })}>
              Entrar
            </Link>
          )
        }
      >
        Puede que lo hayan cambiado o que esté mal copiado. Pide a quien te invitó el enlace de
        ahora.
      </FullPageMessage>
    )
  }
  if (loaded.kind === 'failed') {
    return (
      <FullPageMessage
        title="No se pudo abrir la invitación"
        actions={
          <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </Button>
        }
      >
        {loaded.message}
      </FullPageMessage>
    )
  }
  return <Invitation code={code} info={loaded.info} signedIn={signedIn} />
}

/** «/unirse/<código>»: with or without a session. */
export function Join({ code }: { code: string }) {
  useDocumentTitle('Invitación')
  const status = useSession((s) => s.status)
  const account = useSession((s) => (s.user ? `${s.user.id}:${s.user.householdId}` : 'nadie'))
  const signedIn = status === 'authenticated' || status === 'expired'
  return <JoinAs key={account} code={code} signedIn={signedIn} />
}
