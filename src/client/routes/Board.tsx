import { useLocation } from 'wouter'
import { useSession } from '../session'
import { MoreIcon } from '../ui/icons'
import { Menu } from '../ui/Menu'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Board.module.css'

/** The suitcase, empty: nothing written down yet. */
function EmptySuitcase() {
  return (
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true" focusable="false">
      <path
        d="M25 22.5V19a3.5 3.5 0 0 1 3.5-3.5h7A3.5 3.5 0 0 1 39 19v3.5"
        fill="none"
        stroke="var(--ink-3)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect
        x="13"
        y="22"
        width="38"
        height="28"
        rx="5.5"
        fill="var(--surface)"
        stroke="var(--ink-3)"
        strokeWidth="2"
      />
      <path d="M22 23v26M42 23v26" stroke="var(--line)" strokeWidth="2" />
    </svg>
  )
}

function EmptyBoard() {
  return (
    <section className={styles.empty} aria-labelledby="lista-vacia">
      <EmptySuitcase />
      <h2 id="lista-vacia" className={styles.emptyTitle}>
        Aquí va todo lo de la mudanza
      </h2>
      <p>
        Escribe arriba lo primero que haya que hacer: una línea, un pendiente. La lista lo ordena
        sola por temas.
      </p>
      <p>
        O pídeselo a Claude: <q>apunta vender el carro y comprar los pasajes</q>.
      </p>
    </section>
  )
}

/** «/»: the household's list. */
export function Board() {
  useDocumentTitle(null)
  const logout = useSession((s) => s.logout)
  const [, navigate] = useLocation()
  return (
    <main className={styles.page}>
      <header className={styles.appbar}>
        <h1 className={styles.title}>Migra</h1>
        <Menu
          label="Menú"
          icon={<MoreIcon />}
          items={[
            { label: 'Ajustes', onSelect: () => navigate('/ajustes') },
            { label: 'Salir', onSelect: () => void logout() },
          ]}
        />
      </header>
      <EmptyBoard />
    </main>
  )
}
