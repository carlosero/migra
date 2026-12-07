import { Link } from 'wouter'
import { AccountSection } from '../settings/Account'
import { BackIcon } from '../ui/icons'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Settings.module.css'

/** «Ajustes»: your account, and later the household, the move and Claude. */
export function Settings() {
  useDocumentTitle('Ajustes')
  return (
    <main className={styles.page}>
      <nav className={styles.nav}>
        <Link href="/" className={styles.back}>
          <BackIcon />
          Lista
        </Link>
      </nav>
      <h1 className={styles.title}>Ajustes</h1>
      <AccountSection />
    </main>
  )
}
