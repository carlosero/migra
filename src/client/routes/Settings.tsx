import { useEffect } from 'react'
import { Link } from 'wouter'
import { useSession } from '../session'
import { AccountSection } from '../settings/Account'
import { HouseholdSection } from '../settings/Household'
import { MoveSection } from '../settings/Move'
import { PersonalTokens } from '../settings/PersonalTokens'
import { useTasks } from '../tasks/store'
import { BackIcon } from '../ui/icons'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Settings.module.css'

/** «Ajustes»: your account, the household, the move and the tokens for Claude. */
export function Settings() {
  useDocumentTitle('Ajustes')
  const account = useSession((s) => s.user?.id ?? null)

  // Who is in the household comes with the list: opened here too.
  useEffect(() => {
    if (account) useTasks.getState().open(account)
  }, [account])

  // «/ajustes#hogar» (from the empty list): straight to that section.
  useEffect(() => {
    const section = window.location.hash.slice(1)
    if (section) document.getElementById(section)?.scrollIntoView?.({ block: 'start' })
  }, [])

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
      <HouseholdSection />
      <MoveSection />
      <PersonalTokens />
    </main>
  )
}
