import { type FormEvent, useId, useMemo, useState } from 'react'
import { HOUSEHOLD_NAME_MAX_LENGTH } from '../../shared/household'
import { collapse } from '../../shared/text'
import styles from '../routes/Settings.module.css'
import { Button } from '../ui/Button'
import { TextField } from '../ui/TextField'
import fieldStyles from '../ui/TextField.module.css'
import { showToast } from '../ui/toast'
import { settingsErrorMessage } from './Account'
import { saveHousehold } from './Move'
import { useServerValue } from './serverValue'

/** «Nombre»: how the household is called, for everyone in it. */
export function HouseholdNameForm({ current }: { current: string }) {
  const [name, setName] = useServerValue(current, collapse)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const clean = collapse(name)
  const changed = clean !== current

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    if (clean === '') {
      setError('Escribe un nombre para el hogar.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await saveHousehold({ name: clean })
      setName(clean)
      showToast('Nombre del hogar guardado')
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
        label="Nombre del hogar"
        name="household-name"
        autoComplete="off"
        maxLength={HOUSEHOLD_NAME_MAX_LENGTH}
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={error}
      />
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={busy || !changed}
        aria-label="Guardar el nombre del hogar"
      >
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  )
}

/** Every time zone the browser knows, with the current one always among them. */
function timeZones(current: string): string[] {
  const known =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return known.includes(current) ? known : [current, ...known].sort()
}

/** «Zona horaria»: where «Hoy» and «Atrasado» are counted, the same for everyone. */
export function TimeZoneForm({ current }: { current: string }) {
  const id = useId()
  const [zone, setZone] = useServerValue(current)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const zones = useMemo(() => timeZones(current), [current])
  const changed = zone !== current

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true)
    setError(null)
    try {
      await saveHousehold({ timezone: zone })
      showToast('Zona horaria guardada')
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
      <div className={`${fieldStyles.field} ${styles.wide}`}>
        <label htmlFor={id} className={fieldStyles.label}>
          Zona horaria
        </label>
        <select
          id={id}
          className={`${fieldStyles.input} ${fieldStyles.select}`}
          value={zone}
          aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => setZone(event.target.value)}
        >
          {zones.map((name) => (
            <option key={name} value={name}>
              {name.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
        <p id={`${id}-hint`} className={fieldStyles.hint}>
          «Hoy» y «Atrasado» se cuentan en esta zona, igual para todos.
        </p>
        {error ? (
          <p id={`${id}-error`} className={fieldStyles.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={busy || !changed}
        aria-label="Guardar la zona horaria"
      >
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  )
}
