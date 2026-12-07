import { type FormEvent, useState } from 'react'
import { checkName, NAME_MAX_LENGTH } from '../../shared/account'
import { ApiError, householdApi } from '../api'
import styles from '../routes/Settings.module.css'
import { useSession } from '../session'
import { Button } from '../ui/Button'
import { TextField } from '../ui/TextField'
import { showToast } from '../ui/toast'

/** What a failed change of Ajustes says: without a network, what was written stays. */
export function settingsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network') {
      return 'Sin conexión: no se guardó. Vuelve a probar cuando tengas señal.'
    }
    return error.message
  }
  return 'Algo salió mal. Vuelve a probar en un momento.'
}

/** «Tu nombre»: how the household sees you. */
function NameForm({ current }: { current: string }) {
  const updateUser = useSession((s) => s.updateUser)
  const [name, setName] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const check = checkName(name)
  const changed = check.ok ? check.value !== current : name.trim() !== current

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    if (!check.ok) {
      setError(check.error)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { user } = await householdApi.updateMe(check.value)
      updateUser(user)
      setName(user.name)
      showToast('Nombre guardado')
    } catch (err) {
      setError(settingsErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={`${styles.line} ${styles.column}`} onSubmit={onSubmit} noValidate>
      <TextField
        className={styles.wide}
        label="Tu nombre"
        name="name"
        autoComplete="given-name"
        maxLength={NAME_MAX_LENGTH}
        hint="Así te ven los demás del hogar."
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={error}
      />
      <Button type="submit" variant="primary" size="sm" disabled={busy || !changed}>
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  )
}

/** «Tu cuenta»: the email, the name and «Salir». */
export function AccountSection() {
  const user = useSession((s) => s.user)
  const logout = useSession((s) => s.logout)
  if (!user) return null
  return (
    <section className={styles.group} aria-labelledby="ajustes-cuenta">
      <h2 id="ajustes-cuenta" className={styles.groupTitle}>
        Tu cuenta
      </h2>
      <div className={styles.card}>
        <div className={styles.line}>
          <span className={styles.email}>{user.email}</span>
          <button type="button" className={styles.action} onClick={() => void logout()}>
            Salir
          </button>
        </div>
        <div className={styles.divided}>
          <NameForm key={user.name} current={user.name} />
        </div>
      </div>
    </section>
  )
}
