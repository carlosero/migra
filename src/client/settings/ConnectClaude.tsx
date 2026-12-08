import styles from '../routes/Settings.module.css'
import { copy, mcpAddress } from './copy'

/** «Conectar con Claude»: the address to add as a custom connector, and how. */
export function ConnectClaude() {
  const address = mcpAddress()
  return (
    <section id="claude" className={styles.group} aria-labelledby="ajustes-claude">
      <h2 id="ajustes-claude" className={styles.groupTitle}>
        Conectar con Claude
      </h2>
      <div className={styles.card}>
        <div className={styles.line}>
          <code className={styles.address}>{address}</code>
          <button
            type="button"
            className={styles.action}
            aria-label="Copiar la dirección"
            onClick={() => void copy(address, 'Dirección copiada')}
          >
            Copiar
          </button>
        </div>
        <ol className={styles.steps} aria-label="Cómo conectar Claude">
          <li>
            En Claude (web, escritorio o teléfono), abre <b>Ajustes → Conectores</b>.
          </li>
          <li>
            <b>Añadir conector personalizado</b>: nombre <b>migra</b> y esta dirección.
          </li>
          <li>
            <b>Conectar</b> y luego <b>Permitir</b> aquí.
          </li>
        </ol>
      </div>
      <p className={styles.foot}>Cada persona del hogar conecta su cuenta.</p>
    </section>
  )
}
