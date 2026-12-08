import { useCallback, useEffect, useState } from 'react'
import type { ConnectionInfo } from '../../shared/oauth'
import { ApiError, connectionsApi } from '../api'
import styles from '../routes/Settings.module.css'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { showToast } from '../ui/toast'
import { problem } from './problem'
import { connectedSince, usedAgoFeminine } from './when'

/** «Apps conectadas»: the apps allowed with OAuth (Claude); each one can be disconnected. */
export function ConnectedApps() {
  const [connections, setConnections] = useState<ConnectionInfo[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [disconnecting, setDisconnecting] = useState<ConnectionInfo | null>(null)

  const load = useCallback(async (active: () => boolean = () => true) => {
    setFailed(false)
    try {
      const { connections } = await connectionsApi.list()
      if (active()) setConnections(connections)
    } catch {
      if (active()) setFailed(true)
    }
  }, [])

  useEffect(() => {
    let active = true
    void load(() => active)
    return () => {
      active = false
    }
  }, [load])

  async function disconnect(connection: ConnectionInfo) {
    setDisconnecting(null)
    try {
      await connectionsApi.disconnect(connection.clientId)
    } catch (failure) {
      // Already gone (disconnected somewhere else): the list only catches up.
      if (!(failure instanceof ApiError && failure.status === 404)) {
        showToast(
          problem(
            failure,
            'Sin conexión: la app sigue conectada. Vuelve a probar cuando tengas señal.',
            'No se pudo desconectar. Vuelve a probar en un momento.',
          ),
        )
        return
      }
    }
    setConnections(
      (current) => current?.filter((other) => other.clientId !== connection.clientId) ?? null,
    )
    showToast(`«${connection.clientName}» desconectada`)
  }

  return (
    <section id="apps" className={styles.group} aria-labelledby="ajustes-apps">
      <h2 id="ajustes-apps" className={styles.groupTitle}>
        Apps conectadas
      </h2>
      <div className={styles.card}>
        {connections === null && !failed ? (
          <div className={styles.line} role="status">
            <span className={styles.text}>Cargando…</span>
          </div>
        ) : null}
        {failed ? (
          <div className={styles.line}>
            <span className={styles.grow} role="alert">
              No se pudieron cargar las apps conectadas.
            </span>
            <button type="button" className={styles.action} onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : null}
        {connections && connections.length > 0 ? (
          <ul className={styles.rows} aria-label="Tus apps conectadas">
            {connections.map((connection) => (
              <li key={connection.clientId} className={styles.line}>
                <div className={styles.who}>
                  <span className={styles.name}>{connection.clientName}</span>
                  <span className={styles.small}>
                    {connectedSince(connection.connectedAt)} ·{' '}
                    {usedAgoFeminine(connection.lastUsedAt)}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${styles.action} ${styles.danger}`}
                  aria-label={`Desconectar ${connection.clientName}`}
                  onClick={() => setDisconnecting(connection)}
                >
                  Desconectar
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {connections && connections.length === 0 ? (
          <div className={styles.line}>
            <span className={styles.text}>
              Ninguna todavía. Sigue los pasos de arriba para conectar Claude.
            </span>
          </div>
        ) : null}
      </div>

      <Dialog
        open={disconnecting !== null}
        role="alertdialog"
        title={disconnecting ? `¿Desconectar «${disconnecting.clientName}»?` : 'Desconectar'}
        description="Dejará de poder usar los pendientes del hogar. Para volver a usarla, conéctala de nuevo desde la app."
        onClose={() => setDisconnecting(null)}
        footer={
          <>
            <Button onClick={() => setDisconnecting(null)}>Cancelar</Button>
            <Button
              variant="danger"
              onClick={() => disconnecting && void disconnect(disconnecting)}
            >
              Desconectar
            </Button>
          </>
        }
      />
    </section>
  )
}
