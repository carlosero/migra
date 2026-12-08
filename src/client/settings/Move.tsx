import { type FormEvent, useState } from 'react'
import { countdown, longDay, todayIn } from '../../shared/dates'
import { CONTEXT_MAX_LENGTH, type HouseholdPatchInput } from '../../shared/household'
import { charLength } from '../../shared/text'
import { householdApi } from '../api'
import styles from '../routes/Settings.module.css'
import { useTasks } from '../tasks/store'
import { Button } from '../ui/Button'
import { TextAreaField, TextField } from '../ui/TextField'
import { showToast } from '../ui/toast'
import { settingsErrorMessage } from './Account'
import { useServerValue } from './serverValue'

/** Saves a change of the household, and brings the copy on this device up to date. */
export async function saveHousehold(patch: HouseholdPatchInput): Promise<void> {
  await householdApi.update(patch)
  void useTasks.getState().load()
}

/** «lun 1 mar 2027 · faltan 84 días», or «… · ya pasó». */
export function moveDateHint(moveDate: string, today: string): string {
  const left = countdown(moveDate, today)
  const rest = left ? left.charAt(0).toLowerCase() + left.slice(1) : 'ya pasó'
  return `${longDay(moveDate)} · ${rest}`
}

/** «Fecha»: the day of the move, which the list counts down to. */
function MoveDateForm({ current, today }: { current: string | null; today: string }) {
  const [value, setValue] = useServerValue(current ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const changed = value !== (current ?? '')

  async function save(moveDate: string | null) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await saveHousehold({ moveDate })
      setValue(moveDate ?? '')
      showToast(moveDate ? 'Fecha guardada' : 'Fecha quitada')
    } catch (err) {
      setError(settingsErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (changed) void save(value === '' ? null : value)
  }

  return (
    <form className={`${styles.line} ${styles.column}`} onSubmit={onSubmit} noValidate>
      <TextField
        className={styles.wide}
        label="Fecha"
        type="date"
        name="move-date"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        hint={value ? moveDateHint(value, today) : 'Sin fecha. Con ella, la lista cuenta los días.'}
        error={error}
      />
      <div className={styles.buttons}>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={busy || !changed}
          aria-label="Guardar la fecha"
        >
          {busy ? 'Guardando…' : 'Guardar'}
        </Button>
        {current ? (
          <button
            type="button"
            className={styles.action}
            disabled={busy}
            onClick={() => void save(null)}
            aria-label="Quitar la fecha"
          >
            Quitar
          </button>
        ) : null}
      </div>
    </form>
  )
}

/** «Sobre la mudanza»: what Claude reads first. */
function ContextForm({ current }: { current: string }) {
  const [value, setValue] = useServerValue(current, (text) => text.trim())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const changed = value.trim() !== current
  const length = charLength(value.trim())

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    if (length > CONTEXT_MAX_LENGTH) {
      setError(`Puede tener como mucho ${CONTEXT_MAX_LENGTH} caracteres.`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await saveHousehold({ context: value })
      setValue(value.trim())
      showToast('Guardado')
    } catch (err) {
      setError(settingsErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={`${styles.line} ${styles.column} ${styles.divided}`}
      onSubmit={onSubmit}
      noValidate
    >
      <TextAreaField
        className={styles.wide}
        label="Sobre la mudanza"
        name="context"
        rows={6}
        maxLength={CONTEXT_MAX_LENGTH}
        placeholder="De dónde a dónde, cuándo, quiénes van, mascotas…"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        hint={`${length} de ${CONTEXT_MAX_LENGTH}`}
        error={error}
      />
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={busy || !changed}
        aria-label="Guardar «Sobre la mudanza»"
      >
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  )
}

/** «La mudanza»: the date and «Sobre la mudanza». */
export function MoveSection() {
  const household = useTasks((s) => s.base?.household ?? null)
  return (
    <section id="mudanza" className={styles.group} aria-labelledby="ajustes-mudanza">
      <h2 id="ajustes-mudanza" className={styles.groupTitle}>
        La mudanza
      </h2>
      <div className={styles.card}>
        {household ? (
          <>
            <MoveDateForm current={household.moveDate} today={todayIn(household.timezone)} />
            <ContextForm current={household.context} />
          </>
        ) : (
          <p className={styles.line}>Cargando…</p>
        )}
      </div>
      <p className={styles.foot}>
        Claude lo lee antes de responder sobre la mudanza: de dónde a dónde, cuándo, quiénes van,
        mascotas y lo que deba tener en cuenta.
      </p>
    </section>
  )
}
