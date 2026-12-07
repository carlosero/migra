import { type FormEvent, type ReactNode, useState } from 'react'
import { Link, useSearch } from 'wouter'
import {
  checkEmail,
  checkName,
  checkNewPassword,
  NAME_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../shared/account'
import { ApiError } from '../api'
import { joinPath } from '../invite'
import { useSession } from '../session'
import { AppIcon } from '../ui/AppIcon'
import { Button } from '../ui/Button'
import { FullPageMessage } from '../ui/FullPageMessage'
import { TextField } from '../ui/TextField'
import { useDocumentTitle } from '../useDocumentTitle'
import { useInvitation } from '../useInvitation'
import styles from './Auth.module.css'
import { InvalidInvitation, whoIsThere } from './Join'
import { authErrorMessage } from './LoginForm'

interface FieldErrors {
  name?: string
  email?: string
  password?: string
  repeat?: string
  form?: string
}

/** Checks the form before sending it, with the same rules as the server. */
export function validateRegistration(
  name: string,
  email: string,
  password: string,
  repeat: string,
): FieldErrors {
  const errors: FieldErrors = {}
  const nameCheck = checkName(name)
  if (!nameCheck.ok) errors.name = nameCheck.error
  const emailCheck = checkEmail(email)
  if (!emailCheck.ok) errors.email = emailCheck.error
  const passwordCheck = checkNewPassword(password)
  if (!passwordCheck.ok) errors.password = passwordCheck.error
  else if (repeat !== password) errors.repeat = 'Las dos contraseñas no coinciden.'
  return errors
}

/** With `invite`, the account is created in the household of that invitation. */
function RegisterForm({ invite }: { invite: string | null }) {
  const register = useSession((s) => s.register)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const found = validateRegistration(name, email, password, repeat)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      await register({ name, email, password, ...(invite ? { invite } : {}) })
    } catch (error) {
      const message = authErrorMessage(error)
      setErrors(
        error instanceof ApiError && error.code === 'email_taken'
          ? { email: message }
          : { form: message },
      )
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate>
      <TextField
        label="Tu nombre"
        name="name"
        autoComplete="given-name"
        autoCapitalize="words"
        maxLength={NAME_MAX_LENGTH}
        hint="Así te verán los demás del hogar."
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={errors.name}
      />
      <TextField
        label="Correo"
        type="email"
        name="email"
        autoComplete="username"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={errors.email}
      />
      <TextField
        label="Contraseña"
        type="password"
        name="new-password"
        autoComplete="new-password"
        hint={`Al menos ${PASSWORD_MIN_LENGTH} caracteres. No hay forma de recuperarla: guárdala bien.`}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password}
      />
      <TextField
        label="Repite la contraseña"
        type="password"
        name="repeat-password"
        autoComplete="new-password"
        value={repeat}
        onChange={(event) => setRepeat(event.target.value)}
        error={errors.repeat}
      />
      {errors.form ? (
        <p className={styles.formError} role="alert">
          {errors.form}
        </p>
      ) : null}
      <Button type="submit" variant="primary" block disabled={busy}>
        {busy ? 'Creando la cuenta…' : 'Crear cuenta'}
      </Button>
    </form>
  )
}

interface RegisterPageProps {
  lead: string
  /** Where «Entrar» goes. */
  login: string
  children: ReactNode
}

function RegisterPage({ lead, login, children }: RegisterPageProps) {
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.brand}>
          <AppIcon size={56} />
          <h1 className={styles.title}>Crear cuenta</h1>
          <p className={styles.lead}>{lead}</p>
        </div>
        <div className={styles.card}>{children}</div>
        <p className={styles.alternative}>
          ¿Ya tienes cuenta? <Link href={login}>Entrar</Link>
        </p>
      </div>
    </main>
  )
}

/**
 * From an invitation: whose household the account goes into, said before
 * anything is written. A link that opens nothing says so at once.
 */
function RegisterWithInvitation({ code }: { code: string }) {
  const [invitation] = useInvitation(code)
  // «Entrar» goes back to the invitation: with an empty household, you can join.
  const login = `/entrar?next=${encodeURIComponent(joinPath(code))}`
  if (invitation.kind === 'loading') return <FullPageMessage busy />
  if (invitation.kind === 'invalid') return <InvalidInvitation signedIn={false} />
  // Without an answer (no connection, too many tries), the form anyway: the server checks.
  const info = invitation.kind === 'ready' ? invitation.info : null
  const home = info ? `«${info.householdName}»` : null
  if (info?.status === 'full') {
    return (
      <RegisterPage lead={`Te invitaron a ${home}.`} login={login}>
        <p className={styles.notice}>{home} ya tiene 8 personas, el máximo.</p>
      </RegisterPage>
    )
  }
  const lead = info
    ? `Entras en ${home}, con ${whoIsThere(info.firstMember, info.memberCount)}.`
    : 'Al crearla, entras en el hogar que te invitó.'
  return (
    <RegisterPage lead={lead} login={login}>
      <RegisterForm invite={code} />
    </RegisterPage>
  )
}

/**
 * «Crear cuenta»: your name, the email as the user name, and no email is ever
 * sent. From an invitation (`?invite=<code>`), into that household, also with
 * signup closed.
 */
export function Register() {
  const signupOpen = useSession((s) => s.signupOpen)
  const search = useSearch()
  const invite = new URLSearchParams(search).get('invite')
  useDocumentTitle('Crear cuenta')
  if (invite) return <RegisterWithInvitation code={invite} />
  return (
    <RegisterPage
      lead="Tu nombre, tu correo y una contraseña. Nada más."
      login={`/entrar${search ? `?${search}` : ''}`}
    >
      {signupOpen ? (
        <RegisterForm invite={null} />
      ) : (
        <p className={styles.notice}>
          Ahora mismo solo se puede crear una cuenta con un enlace de invitación.
        </p>
      )}
    </RegisterPage>
  )
}
