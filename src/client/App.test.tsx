import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import type { SessionInfo, SessionUserInfo } from '../shared/api'
import { App } from './App'
import { safeReturnPath, useSession } from './session'
import { accountKey, rememberAccount, rememberedAccount, writeJson } from './storage'
import { useTasks } from './tasks/store'
import { jsonResponse, mockApi } from './test/fetch'
import { fakeHouseholdServer } from './test/householdServer'
import { dismissToast } from './ui/toast'

const ANA: SessionUserInfo = {
  id: 'cuenta-de-ana',
  email: 'ana@example.com',
  name: 'Ana',
  householdId: 'hogar-1',
}
const anonymous: SessionInfo = { authenticated: false, user: null, signupOpen: true }
const loggedIn: SessionInfo = { authenticated: true, user: ANA, signupOpen: true }

/** The list screen is there. */
const findBoard = () => screen.findByRole('heading', { level: 1, name: 'Migra' })

function renderAt(path: string) {
  const location = memoryLocation({ path, record: true })
  render(
    <Router hook={location.hook} searchHook={location.searchHook}>
      <App />
    </Router>,
  )
  return location
}

/** The household of the account that enters: empty. */
const household = () => fakeHouseholdServer().routes

beforeEach(() => {
  useSession.setState({ status: 'loading', user: null, signupOpen: true })
  useTasks.getState().reset()
  dismissToast()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('session guard', () => {
  it('sends visitors without a session to «Entrar», remembering the page', async () => {
    mockApi({ 'GET /api/auth/session': () => jsonResponse(anonymous) })
    const location = renderAt('/ajustes')
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument()
    expect(screen.getByLabelText('Contraseña')).toBeInTheDocument()
    expect(location.history.at(-1)).toBe('/entrar?next=%2Fajustes')
    expect(document.title).toBe('Entrar · Migra')
  })

  it('logs in with email and password and goes back to the page', async () => {
    const { calls } = mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () => jsonResponse(loggedIn),
    })
    const location = renderAt('/entrar')
    await userEvent.type(await screen.findByLabelText('Correo'), ANA.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mi-clave-larga{Enter}')
    expect(await findBoard()).toBeInTheDocument()
    expect(calls.find((c) => c.key === 'POST /api/auth/login')?.body).toEqual({
      email: ANA.email,
      password: 'mi-clave-larga',
    })
    expect(location.history.at(-1)).toBe('/')
    expect(document.title).toBe('Migra')
  })

  it('goes back only to own pages after logging in', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () => jsonResponse(loggedIn),
    })
    const location = renderAt('/entrar?next=https%3A%2F%2Fevil.example')
    await userEvent.type(await screen.findByLabelText('Correo'), ANA.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mi-clave-larga{Enter}')
    await findBoard()
    expect(location.history.at(-1)).toBe('/')
  })

  it('shows the same kind message for a wrong email or password', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () =>
        jsonResponse(
          { error: 'El correo o la contraseña no son correctos.', code: 'wrong_credentials' },
          401,
        ),
    })
    renderAt('/entrar')
    await userEvent.type(await screen.findByLabelText('Correo'), ANA.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mala{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El correo o la contraseña no son correctos. Vuelve a probar.',
    )
  })

  it('asks to wait after too many attempts', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () =>
        jsonResponse(
          { error: 'Demasiados intentos.', code: 'too_many_attempts', retryAfterSeconds: 600 },
          429,
        ),
    })
    renderAt('/entrar')
    await userEvent.type(await screen.findByLabelText('Correo'), ANA.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mala{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Espera 10 minutos')
  })

  it('shows the empty list with what to do first', async () => {
    mockApi({ ...household(), 'GET /api/auth/session': () => jsonResponse(loggedIn) })
    renderAt('/')
    await findBoard()
    expect(
      screen.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/apunta vender el carro y comprar los pasajes/)).toBeInTheDocument()
  })

  it('logs out with «Salir» in the menu, and forgets the account on this device', async () => {
    const { calls } = mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(loggedIn),
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    renderAt('/')
    await findBoard()
    expect(rememberedAccount()).toEqual(ANA)
    await userEvent.click(screen.getByRole('button', { name: 'Menú' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Salir' }))
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument()
    expect(calls.map((c) => c.key)).toContain('POST /api/auth/logout')
    expect(Object.keys(localStorage)).toEqual([])
  })

  it('opens «Ajustes» from the menu, which shows the account and also logs out', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(loggedIn),
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    const location = renderAt('/')
    await findBoard()
    await userEvent.click(screen.getByRole('button', { name: 'Menú' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Ajustes' }))
    expect(await screen.findByRole('heading', { name: 'Ajustes' })).toBeInTheDocument()
    expect(location.history.at(-1)).toBe('/ajustes')
    expect(document.title).toBe('Ajustes · Migra')
    expect(screen.getByText(ANA.email)).toBeInTheDocument()
    expect(screen.getByLabelText('Tu nombre')).toHaveValue('Ana')

    await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
    expect(await findBoard()).toBeInTheDocument()
    expect(location.history.at(-1)).toBe('/')

    location.navigate('/ajustes')
    await userEvent.click(await screen.findByRole('button', { name: 'Salir' }))
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument()
  })

  it('says when a page does not exist', async () => {
    mockApi({ ...household(), 'GET /api/auth/session': () => jsonResponse(loggedIn) })
    renderAt('/nada')
    expect(
      await screen.findByRole('heading', { name: 'Esta página no existe' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Volver a la lista' })).toBeInTheDocument()
  })

  it('says when the server cannot be reached, and retries', async () => {
    let online = false
    mockApi({
      ...household(),
      'GET /api/auth/session': () => {
        if (!online) throw new TypeError('Failed to fetch')
        return jsonResponse(anonymous)
      },
    })
    renderAt('/')
    expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeInTheDocument()
    online = true
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument()
  })

  it('opens with the account kept on this device when there is no network', async () => {
    rememberAccount(ANA)
    mockApi({ 'GET /api/auth/session': () => Promise.reject(new TypeError('Failed to fetch')) })
    renderAt('/')
    expect(await findBoard()).toBeInTheDocument()
  })
})

describe('«Conectar» without a session', () => {
  it('logs in first and comes back with the whole request', async () => {
    // «%25» and «+» must survive the round trip unchanged (decoded only once).
    const query =
      'response_type=code&client_id=cliente-1&redirect_uri=https%3A%2F%2Fclaude.example%2Fcb&state=a%2541+b%2Bc'
    const { calls } = mockApi({
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () => jsonResponse(loggedIn),
      'GET /api/oauth/client': () =>
        jsonResponse({
          clientName: 'Claude',
          householdName: 'Nuestra mudanza',
          redirectHost: 'claude.example',
        }),
    })
    const location = renderAt(`/conectar?${query}`)
    await userEvent.type(await screen.findByLabelText('Correo'), ANA.email)
    expect(location.history.at(-1)).toBe(`/entrar?next=${encodeURIComponent(`/conectar?${query}`)}`)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mi-clave-larga{Enter}')
    expect(
      await screen.findByRole('heading', {
        name: '«Claude» quiere usar los pendientes de «Nuestra mudanza»',
      }),
    ).toBeInTheDocument()
    expect(location.history.at(-1)).toBe(`/conectar?${query}`)
    expect(screen.getByText(/Entraste como Ana \(ana@example\.com\)/)).toBeInTheDocument()
    expect(calls.map((c) => c.key)).toContain('GET /api/oauth/client')
    // The board is not loaded for nothing on the way.
    expect(calls.map((c) => c.key)).not.toContain('GET /api/household')
  })
})

describe('«Crear cuenta»', () => {
  async function fill(fields: {
    name?: string
    email?: string
    password?: string
    repeat?: string
  }) {
    await screen.findByLabelText('Correo')
    if (fields.name) await userEvent.type(screen.getByLabelText('Tu nombre'), fields.name)
    if (fields.email) await userEvent.type(screen.getByLabelText('Correo'), fields.email)
    if (fields.password) await userEvent.type(screen.getByLabelText('Contraseña'), fields.password)
    if (fields.repeat) {
      await userEvent.type(screen.getByLabelText('Repite la contraseña'), fields.repeat)
    }
  }

  it('is linked from «Entrar», keeping where to go back', async () => {
    mockApi({ 'GET /api/auth/session': () => jsonResponse(anonymous) })
    const location = renderAt('/entrar?next=%2Fajustes')
    await userEvent.click(await screen.findByRole('link', { name: 'Crear cuenta' }))
    expect(await screen.findByRole('heading', { name: 'Crear cuenta' })).toBeInTheDocument()
    expect(location.history.at(-1)).toBe('/registro?next=%2Fajustes')
    expect(document.title).toBe('Crear cuenta · Migra')
  })

  it('warns that the password cannot be recovered', async () => {
    mockApi({ 'GET /api/auth/session': () => jsonResponse(anonymous) })
    renderAt('/registro')
    expect(await screen.findByLabelText('Contraseña')).toHaveAccessibleDescription(
      'Al menos 10 caracteres. No hay forma de recuperarla: guárdala bien.',
    )
    expect(screen.getByLabelText('Tu nombre')).toHaveAccessibleDescription(
      'Así te verán los demás del hogar.',
    )
  })

  it('checks the fields before sending anything', async () => {
    const { calls } = mockApi({ 'GET /api/auth/session': () => jsonResponse(anonymous) })
    renderAt('/registro')
    await fill({ email: 'ana@', password: 'corta' })
    await userEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))
    expect(await screen.findByText('Escribe tu nombre.')).toBeInTheDocument()
    expect(screen.getByText(/no parece válido/)).toBeInTheDocument()
    expect(screen.getByText('La contraseña necesita al menos 10 caracteres.')).toBeInTheDocument()

    await fill({ name: 'Ana' })
    await userEvent.clear(screen.getByLabelText('Correo'))
    await userEvent.clear(screen.getByLabelText('Contraseña'))
    await fill({ email: ANA.email, password: 'una-clave-larga', repeat: 'otra-clave-larga' })
    await userEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))
    expect(await screen.findByText('Las dos contraseñas no coinciden.')).toBeInTheDocument()
    expect(calls.map((c) => c.key)).not.toContain('POST /api/auth/register')
  })

  it('creates the account with its household and goes straight in', async () => {
    const { calls } = mockApi({
      ...household(),
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/register': () => jsonResponse(loggedIn, 201),
    })
    const location = renderAt('/registro')
    await fill({
      name: 'Ana',
      email: ANA.email,
      password: 'una-clave-larga',
      repeat: 'una-clave-larga{Enter}',
    })
    expect(
      await screen.findByRole('heading', { name: 'Aquí va todo lo de la mudanza' }),
    ).toBeInTheDocument()
    expect(calls.find((c) => c.key === 'POST /api/auth/register')?.body).toEqual({
      name: 'Ana',
      email: ANA.email,
      password: 'una-clave-larga',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(location.history.at(-1)).toBe('/')
  })

  it('says so next to the email when it already has an account', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/register': () =>
        jsonResponse(
          {
            error: 'Ya hay una cuenta con ese correo. Si es tuya, entra con tu contraseña.',
            code: 'email_taken',
          },
          409,
        ),
    })
    renderAt('/registro')
    await fill({
      name: 'Ana',
      email: ANA.email,
      password: 'una-clave-larga',
      repeat: 'una-clave-larga{Enter}',
    })
    expect(await screen.findByText(/Ya hay una cuenta con ese correo/)).toBeInTheDocument()
    expect(screen.getByLabelText('Correo')).toHaveAccessibleDescription(
      /Ya hay una cuenta con ese correo/,
    )
  })

  it('is closed when the server says so, and «Entrar» does not offer it', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse({ ...anonymous, signupOpen: false }),
    })
    renderAt('/registro')
    expect(
      await screen.findByText(/solo se puede crear una cuenta con un enlace/),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Correo')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Entrar' }))
    expect(await screen.findByLabelText('Correo')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Crear cuenta' })).not.toBeInTheDocument()
  })
})

describe('safeReturnPath', () => {
  it('only allows own paths that are not the login pages', () => {
    expect(safeReturnPath('/ajustes')).toBe('/ajustes')
    expect(safeReturnPath('/conectar?client_id=x')).toBe('/conectar?client_id=x')
    expect(safeReturnPath(null)).toBe('/')
    expect(safeReturnPath('https://evil.example')).toBe('/')
    expect(safeReturnPath('//evil.example')).toBe('/')
    expect(safeReturnPath('/\\evil.example')).toBe('/')
    // The browser drops tabs and line breaks: «/\t/evil.example» is «//evil.example».
    expect(safeReturnPath('/\t/evil.example')).toBe('/')
    expect(safeReturnPath('/\n/evil.example')).toBe('/')
    expect(safeReturnPath('/ajustes\\..')).toBe('/')
    expect(safeReturnPath('/entrar')).toBe('/')
    expect(safeReturnPath('/registro?next=%2F')).toBe('/')
  })
})

describe('expired session', () => {
  it('keeps the page and asks only for the password of the same account', async () => {
    rememberAccount(ANA)
    writeJson(localStorage, accountKey(ANA.id, 'household'), { revision: 3 })
    const { calls } = mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/login': () => jsonResponse(loggedIn),
    })
    renderAt('/')
    const dialog = await screen.findByRole('dialog', { name: 'Tu sesión terminó' })
    // The page stays behind, with what this device kept.
    expect(
      screen.getByRole('heading', { level: 1, name: 'Migra', hidden: true }),
    ).toBeInTheDocument()
    expect(within(dialog).getByText(ANA.email)).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Correo')).not.toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Contraseña'), 'mi-clave-larga{Enter}')
    await vi.waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Tu sesión terminó' })).not.toBeInTheDocument(),
    )
    expect(calls.find((c) => c.key === 'POST /api/auth/login')?.body).toEqual({
      email: ANA.email,
      password: 'mi-clave-larga',
    })
    expect(localStorage.getItem(accountKey(ANA.id, 'household'))).not.toBeNull()
  })

  it('can switch to another account instead', async () => {
    rememberAccount(ANA)
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    renderAt('/')
    const dialog = await screen.findByRole('dialog', { name: 'Tu sesión terminó' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Entrar con otra cuenta' }))
    expect(await screen.findByLabelText('Correo')).toHaveValue('')
    expect(rememberedAccount()).toBeNull()
  })

  it('appears when a request finds the session ended', async () => {
    mockApi({
      ...household(),
      'GET /api/auth/session': () => jsonResponse(loggedIn),
      'PATCH /api/me': () =>
        jsonResponse({ error: 'Necesitas entrar de nuevo.', code: 'unauthorized' }, 401),
    })
    renderAt('/ajustes')
    const name = await screen.findByLabelText('Tu nombre')
    await userEvent.clear(name)
    await userEvent.type(name, 'Anita{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Tu sesión terminó' })).toBeInTheDocument()
  })
})
