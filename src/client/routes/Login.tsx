import { Link, useSearch } from 'wouter'
import { useSession } from '../session'
import { AppIcon } from '../ui/AppIcon'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Auth.module.css'
import { LoginForm } from './LoginForm'

export function Login() {
  const signupOpen = useSession((s) => s.signupOpen)
  const search = useSearch()
  useDocumentTitle('Entrar')
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.brand}>
          <AppIcon size={56} />
          <h1 className={styles.title}>Migra</h1>
          <p className={styles.lead}>La lista compartida de pendientes de la mudanza.</p>
        </div>
        <div className={styles.card}>
          <LoginForm />
        </div>
        {signupOpen ? (
          <p className={styles.alternative}>
            ¿Aún no tienes cuenta?{' '}
            <Link href={`/registro${search ? `?${search}` : ''}`}>Crear cuenta</Link>
          </p>
        ) : null}
      </div>
    </main>
  )
}
