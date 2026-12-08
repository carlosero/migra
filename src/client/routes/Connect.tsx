import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'wouter'
import { ApiError, oauthApi } from '../api'
import { useSession } from '../session'
import { AppIcon } from '../ui/AppIcon'
import { Button } from '../ui/Button'
import { FullPageMessage } from '../ui/FullPageMessage'
import { useDocumentTitle } from '../useDocumentTitle'
import { useRawSearch } from '../useRawSearch'
import styles from './Connect.module.css'

/** What a connected app can do: everything the MCP tools do. */
const PERMISSIONS = [
  'Ver los pendientes, lo hecho y «Sobre la mudanza»',
  'Añadir y cambiar pendientes',
  'Marcarlos como hechos',
  'Borrar pendientes',
  'Cambiar la fecha y «Sobre la mudanza»',
]

/** «Permitir» waits this long with the page in front and focused. */
export const ARM_AFTER_MS = 1000

/**
 * True once the page has been visible and focused for `delayMs`, and false
 * again as soon as it is not. Against clickjacking with two clicks (a page
 * swaps this one in under the pointer between them): «Permitir» needs a
 * moment of attention first.
 */
function useArmed(delayMs: number): boolean {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const disarm = () => {
      clearTimeout(timer)
      setArmed(false)
    }
    const arm = () => {
      disarm()
      timer = setTimeout(() => setArmed(true), delayMs)
    }
    const follow = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) arm()
      else disarm()
    }
    follow()
    window.addEventListener('focus', arm)
    window.addEventListener('blur', disarm)
    document.addEventListener('visibilitychange', follow)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', arm)
      window.removeEventListener('blur', disarm)
      document.removeEventListener('visibilitychange', follow)
    }
  }, [delayMs])
  return armed
}

type Client =
  | { state: 'loading' }
  /** `host`: where the browser goes back to, as the server read the registered redirect_uri. */
  | { state: 'ready'; name: string; household: string; host: string }
  /** No client_id, or the server does not know it: nothing to retry here. */
  | { state: 'invalid' }
  /** No connection or a server error: worth another try. */
  | { state: 'failed' }

/** «Conectar»: an app (Claude) asks for the household's tasks; «Permitir» or «Cancelar». */
export function Connect({ armAfterMs = ARM_AFTER_MS }: { armAfterMs?: number } = {}) {
  useDocumentTitle('Conectar')
  // Raw: it goes back to the server exactly as it arrived.
  const query = useRawSearch()
  const [, navigate] = useLocation()
  const user = useSession((state) => state.user)
  const params = new URLSearchParams(query)
  const clientId = params.get('client_id')
  const redirectUri = params.get('redirect_uri')
  const [client, setClient] = useState<Client>({ state: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const armed = useArmed(armAfterMs)

  const load = useCallback(
    async (active: () => boolean = () => true) => {
      if (!clientId || !redirectUri) {
        setClient({ state: 'invalid' })
        return
      }
      setClient({ state: 'loading' })
      try {
        const answer = await oauthApi.client(clientId, redirectUri)
        if (!active()) return
        setClient({
          state: 'ready',
          name: answer.clientName,
          household: answer.householdName,
          host: answer.redirectHost,
        })
      } catch (failure) {
        if (!active()) return
        const invalid =
          failure instanceof ApiError && (failure.status === 400 || failure.status === 404)
        setClient({ state: invalid ? 'invalid' : 'failed' })
      }
    },
    [clientId, redirectUri],
  )

  useEffect(() => {
    let active = true
    void load(() => active)
    return () => {
      active = false
    }
  }, [load])

  async function decide(approve: boolean) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const { redirectTo } = await oauthApi.authorize({ approve, query })
      // Stays busy: the browser is leaving for the app.
      window.location.assign(redirectTo)
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.code !== 'network'
          ? failure.message
          : 'No se pudo completar: revisa la conexión y vuelve a intentarlo.',
      )
      setBusy(false)
    }
  }

  if (client.state === 'loading') return <FullPageMessage busy />
  if (client.state === 'invalid') {
    return (
      <FullPageMessage
        title="Esta petición no es válida"
        actions={
          <Button variant="primary" onClick={() => navigate('/')}>
            Ir a la lista
          </Button>
        }
      >
        Vuelve a Claude e inténtalo de nuevo desde allí.
      </FullPageMessage>
    )
  }
  if (client.state === 'failed') {
    return (
      <FullPageMessage
        title="No se pudo cargar"
        actions={
          <Button variant="primary" onClick={() => void load()}>
            Reintentar
          </Button>
        }
      >
        No se pudo hablar con el servidor.
      </FullPageMessage>
    )
  }

  // The name is the client's own word (registration is open); the host is
  // where the code really goes, so it is shown plainly.
  const { name, household, host } = client
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.pair} aria-hidden="true">
          <AppIcon size={64} />
          <span className={styles.dots}>··· ⇄ ···</span>
          <span className={styles.client}>{name.trim().charAt(0).toUpperCase() || '?'}</span>
        </div>
        <h1 className={styles.title}>
          «{name}» quiere usar los pendientes de «{household}»
        </h1>
        <ul className={styles.permissions} aria-label="Lo que podrá hacer">
          {PERMISSIONS.map((permission) => (
            <li key={permission}>{permission}</li>
          ))}
        </ul>
        <p className={styles.destination}>
          Al permitir, volverás a <strong className={styles.host}>{host}</strong>.
        </p>
        {user ? (
          <p className={styles.small}>
            Entraste como {user.name} ({user.email}). Puedes desconectarla cuando quieras en
            Ajustes.
          </p>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.stack}>
          <Button
            variant="primary"
            block
            disabled={busy || !armed}
            onClick={() => void decide(true)}
          >
            Permitir
          </Button>
          <Button block disabled={busy} onClick={() => void decide(false)}>
            Cancelar
          </Button>
        </div>
      </div>
    </main>
  )
}
