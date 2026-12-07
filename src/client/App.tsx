import { Link, Route, Switch } from 'wouter'
import styles from './App.module.css'
import { AppIcon } from './ui/AppIcon'

export function App() {
  return (
    <Switch>
      <Route path="/">
        <main className={styles.page}>
          <div className={styles.box}>
            <AppIcon />
            <h1 className={styles.title}>Migra</h1>
            <p className={styles.text}>La lista compartida de pendientes de la mudanza.</p>
            <p className={styles.hint}>En construcción.</p>
          </div>
        </main>
      </Route>
      <Route>
        <main className={styles.page}>
          <div className={styles.box}>
            <h1 className={styles.title}>Esta página no existe</h1>
            <Link href="/">Volver al inicio</Link>
          </div>
        </main>
      </Route>
    </Switch>
  )
}
