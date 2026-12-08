import { useEffect, useState } from 'react'
import { ApiError, householdApi } from '../api'
import { inviteLink } from '../invite'
import styles from '../routes/Settings.module.css'
import { useSession } from '../session'
import { useTasks } from '../tasks/store'
import { Button } from '../ui/Button'
import { showToast } from '../ui/toast'
import { settingsErrorMessage } from './Account'
import { HouseholdNameForm, TimeZoneForm } from './HouseholdFields'

/** «Ana (tú) · Luis»: in order of arrival. */
export function membersLine(members: readonly { id: string; name: string }[], me: string): string {
  return members
    .map((member) => (member.id === me ? `${member.name} (tú)` : member.name))
    .join(' · ')
}

/** Why the link is not there. */
function loadProblem(error: unknown): string {
  if (error instanceof ApiError && error.code === 'network') {
    return 'Sin conexión: el enlace aparece cuando vuelvas a tener señal.'
  }
  return 'No se pudo cargar el enlace.'
}

/** Why the link did not change. */
function changeProblem(error: unknown): string {
  if (error instanceof ApiError && error.code === 'network') {
    return 'Sin conexión: el enlace no cambió. Vuelve a probar cuando tengas señal.'
  }
  return settingsErrorMessage(error)
}

/** Whether this browser can hand a link to another app (the phone's share sheet). */
function canShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function'
}

/** The invitation link: to copy, share or change (the one before stops working). */
function InviteLink({ householdName }: { householdName: string }) {
  const [code, setCode] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const link = code === null ? null : inviteLink(code)

  useEffect(() => {
    let current = true
    if (attempt > 0) setProblem(null)
    householdApi.invite().then(
      (answer) => {
        if (current) setCode(answer.code)
      },
      (error: unknown) => {
        if (current) setProblem(loadProblem(error))
      },
    )
    return () => {
      current = false
    }
  }, [attempt])

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      showToast('Enlace copiado')
    } catch {
      showToast('No se pudo copiar: selecciona el enlace y cópialo a mano')
    }
  }

  async function share() {
    if (!link) return
    const where = householdName ? `«${householdName}»` : 'nuestro hogar'
    try {
      await navigator.share({
        title: 'Migra',
        text: `Te invito a ${where} en Migra, la lista de la mudanza.`,
        url: link,
      })
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        showToast('No se pudo compartir: copia el enlace')
      }
    }
  }

  async function change() {
    if (changing) return
    setChanging(true)
    try {
      const answer = await householdApi.changeInvite()
      setCode(answer.code)
      setProblem(null)
      showToast('Enlace cambiado: el anterior ya no vale')
    } catch (error) {
      showToast(changeProblem(error))
    } finally {
      setChanging(false)
    }
  }

  return (
    <div className={`${styles.line} ${styles.column} ${styles.divided}`}>
      <span className={styles.label}>Enlace de invitación</span>
      {link ? (
        <span className={styles.code}>{link}</span>
      ) : problem ? (
        <span className={styles.text}>
          <span role="alert">{problem}</span>{' '}
          <button type="button" className={styles.action} onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </button>
        </span>
      ) : (
        <span className={styles.text}>Cargando…</span>
      )}
      <div className={styles.buttons}>
        <Button variant="primary" size="sm" disabled={!link} onClick={() => void copy()}>
          Copiar
        </Button>
        {canShare() ? (
          <Button size="sm" disabled={!link} onClick={() => void share()}>
            Compartir
          </Button>
        ) : null}
        <button
          type="button"
          className={styles.action}
          disabled={!link || changing}
          onClick={() => void change()}
        >
          {changing ? 'Cambiando…' : 'Cambiar el enlace'}
        </button>
      </div>
      <p className={styles.text}>
        Con él, tu pareja crea su cuenta y entra en este hogar. Hasta 8 personas.
      </p>
    </div>
  )
}

/** «Hogar»: its name, who is in it, the link to invite someone and its time zone. */
export function HouseholdSection() {
  const user = useSession((s) => s.user)
  const members = useTasks((s) => s.base?.members ?? null)
  const household = useTasks((s) => s.base?.household ?? null)
  if (!user) return null
  return (
    <section id="hogar" className={styles.group} aria-labelledby="ajustes-hogar">
      <h2 id="ajustes-hogar" className={styles.groupTitle}>
        Hogar
      </h2>
      <div className={styles.card}>
        {household ? <HouseholdNameForm current={household.name} /> : null}
        <div className={`${styles.line} ${styles.column} ${household ? styles.divided : ''}`}>
          <span className={styles.label}>Quiénes están</span>
          <span>{members ? membersLine(members, user.id) : 'Cargando…'}</span>
        </div>
        <InviteLink householdName={household?.name ?? ''} />
        {household ? <TimeZoneForm current={household.timezone} /> : null}
      </div>
    </section>
  )
}
