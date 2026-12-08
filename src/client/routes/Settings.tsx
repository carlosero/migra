import { useEffect } from 'react'
import { Link } from 'wouter'
import { useSession } from '../session'
import { AccountSection } from '../settings/Account'
import { ConnectClaude } from '../settings/ConnectClaude'
import { ConnectedApps } from '../settings/ConnectedApps'
import { HouseholdSection } from '../settings/Household'
import { InstallApp } from '../settings/InstallApp'
import { MoveSection } from '../settings/Move'
import { PersonalTokens } from '../settings/PersonalTokens'
import { useTasks } from '../tasks/store'
import { BackIcon } from '../ui/icons'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Settings.module.css'

/** The section that the address names after «#», at the top of the screen. */
function scrollToHash() {
  const section = window.location.hash.slice(1)
  if (section) document.getElementById(section)?.scrollIntoView?.({ block: 'start' })
}

/** «Ajustes»: your account, the household, the move, installing the app and how Claude gets in. */
export function Settings() {
  useDocumentTitle('Ajustes')
  const account = useSession((s) => s.user?.id ?? null)

  // Who is in the household comes with the list: opened here too.
  useEffect(() => {
    if (account) useTasks.getState().open(account)
  }, [account])

  // «/ajustes#hogar» or «/ajustes#claude» (from the empty list): straight to
  // that section, and again once the household arrives, when the sections
  // above it take their height.
  const loaded = useTasks((s) => s.base !== null)
  useEffect(() => {
    scrollToHash()
  }, [])
  useEffect(() => {
    if (loaded) scrollToHash()
  }, [loaded])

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
      <InstallApp />
      <ConnectClaude />
      <ConnectedApps />
      <PersonalTokens />
    </main>
  )
}
