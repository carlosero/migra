import { install } from '../pwa/install'
import { usePwa } from '../pwa/state'
import styles from '../routes/Settings.module.css'
import { Button } from '../ui/Button'

/** «Instalar la app»: the browser's own dialog when it offers one; if not, the steps. */
export function InstallApp() {
  const offered = usePwa((state) => state.installOffer !== null)
  const installed = usePwa((state) => state.installed)
  return (
    <section id="instalar" className={styles.group} aria-labelledby="ajustes-instalar">
      <h2 id="ajustes-instalar" className={styles.groupTitle}>
        Instalar la app
      </h2>
      <div className={styles.card}>
        {installed ? (
          <div className={styles.line}>
            <span className={styles.text}>Ya la tienes instalada.</span>
          </div>
        ) : (
          <>
            <div className={`${styles.line} ${styles.column}`}>
              <span className={styles.text}>
                Tenla en el teléfono y en el ordenador como una app más. Abre también sin conexión.
              </span>
              {offered ? (
                <Button variant="primary" size="sm" onClick={() => void install()}>
                  Instalar
                </Button>
              ) : null}
            </div>
            {offered ? null : (
              <ol className={styles.steps} aria-label="Cómo instalarla">
                <li>
                  En el ordenador, con Chrome: menú <b>⋮</b> → <b>Enviar, guardar y compartir</b> →{' '}
                  <b>Instalar página como app</b>.
                </li>
                <li>
                  En Android, con Chrome: menú <b>⋮</b> → <b>Instalar app</b>.
                </li>
                <li>
                  En iPhone, con Safari: <b>Compartir</b> → <b>Añadir a pantalla de inicio</b>.
                </li>
              </ol>
            )}
          </>
        )}
      </div>
    </section>
  )
}
