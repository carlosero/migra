import { Link, useSearch } from 'wouter'
import { inviteInPath } from '../invite'
import { useSession } from '../session'
import { AppIcon } from '../ui/AppIcon'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Auth.module.css'
import { LoginForm } from './LoginForm'

export function Login() {
  const signupOpen = useSession((s) => s.signupOpen)
  const search = useSearch()
  // On the way to an invitation, «Crear cuenta» creates it in that household.
  const invite = inviteInPath(new URLSearchParams(search).get('next'))
  const register = invite ? `/registro?invite=${invite}` : `/registro${search ? `?${search}` : ''}`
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
        {signupOpen || invite ? (
          <p className={styles.alternative}>
            ¿Aún no tienes cuenta? <Link href={register}>Crear cuenta</Link>
          </p>
        ) : null}
      </div>
    </main>
  )
}
