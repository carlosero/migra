import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import type { SessionUserInfo } from '../../shared/api'
import type { ConnectionInfo } from '../../shared/oauth'
import type { PersonalTokenInfo } from '../../shared/tokens'
import { usePwa } from '../pwa/state'
import { useSession } from '../session'
import { deviceStorage, rememberedAccount } from '../storage'
import { saveBase } from '../tasks/outbox'
import { useTasks } from '../tasks/store'
import { type Handler, jsonResponse, mockApi } from '../test/fetch'
import { fakeHouseholdServer } from '../test/householdServer'
import { Toaster } from '../ui/Toaster'
import { useToast } from '../ui/toast'
import { Settings } from './Settings'

const ANA: SessionUserInfo = {
  id: 'cuenta-de-ana',
  email: 'ana@example.com',
  name: 'Ana',
  householdId: 'hogar-1',
}
const session = useSession.getState()
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

/**
 * Ajustes, with the household server in memory (with its `tokens` and
 * `connections`) and `extra` routes on top.
 */
function setup(
  extra: Record<string, Handler> = {},
  tokens: PersonalTokenInfo[] = [],
  connections: ConnectionInfo[] = [],
) {
  const server = fakeHouseholdServer()
  server.state.tokens = tokens
  server.state.connections = connections
  const api = mockApi({ ...server.routes, ...extra })
  const user = userEvent.setup()
  render(
    <Router hook={memoryLocation({ path: '/ajustes' }).hook}>
      <Settings />
      <Toaster />
    </Router>,
  )
  const account = screen.getByRole('region', { name: 'Tu cuenta' })
  const household = screen.getByRole('region', { name: 'Hogar' })
  return { user, account, household, server, ...api }
}

/** The link to send, as this page writes it. */
const linkTo = (code: string) => `${window.location.origin}/unirse/${code}`

beforeEach(() => {
  useSession.setState({ status: 'authenticated', user: ANA })
  useTasks.getState().reset()
})

afterEach(() => {
  useTasks.getState().reset()
  useSession.setState(session, true)
  useToast.setState({ toast: null })
  vi.unstubAllGlobals()
  // A clipboard that refused once must not refuse in the next test.
  vi.restoreAllMocks()
})

describe('Ajustes › Tu cuenta', () => {
  it('shows the email, the name and «Salir»', () => {
    const { account } = setup()
    expect(within(account).getByText('ana@example.com')).toBeInTheDocument()
    expect(within(account).getByLabelText('Tu nombre')).toHaveValue('Ana')
    expect(within(account).getByRole('button', { name: 'Salir' })).toBeInTheDocument()
    expect(within(account).getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('changes the name the household sees', async () => {
    const { user, account, calls } = setup({
      'PATCH /api/me': () => jsonResponse({ revision: 4, user: { ...ANA, name: 'Anita' } }),
    })
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, '  Anita ')
    await user.click(within(account).getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Nombre guardado')).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'PATCH /api/me')?.body).toEqual({ name: 'Anita' })
    expect(useSession.getState().user?.name).toBe('Anita')
    expect(rememberedAccount()?.name).toBe('Anita')
    expect(within(account).getByLabelText('Tu nombre')).toHaveValue('Anita')
  })

  it('says what is wrong with the name before sending it', async () => {
    const { user, account, calls } = setup()
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, '   ')
    await user.click(within(account).getByRole('button', { name: 'Guardar' }))
    expect(name).toHaveAccessibleDescription(/Escribe tu nombre\./)
    expect(calls.map((call) => call.key)).not.toContain('PATCH /api/me')
  })

  it('keeps what was written when there is no connection', async () => {
    const { user, account } = setup({ 'PATCH /api/me': offline })
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, 'Anita{Enter}')
    expect(await within(account).findByText(/Sin conexión: no se guardó/)).toBeInTheDocument()
    expect(name).toHaveValue('Anita')
    expect(useSession.getState().user?.name).toBe('Ana')
  })
})

describe('Ajustes › Hogar', () => {
  it('says who is in it, in order of arrival, and shows the link to invite', async () => {
    const server = fakeHouseholdServer()
    server.state.members = [
      { id: 'cuenta-de-luis', name: 'Luis' },
      { id: 'cuenta-de-ana', name: 'Ana' },
    ]
    mockApi(server.routes)
    render(
      <Router hook={memoryLocation({ path: '/ajustes' }).hook}>
        <Settings />
      </Router>,
    )
    const household = screen.getByRole('region', { name: 'Hogar' })
    expect(await within(household).findByText('Luis · Ana (tú)')).toBeInTheDocument()
    expect(await within(household).findByText(linkTo('invitacion-0001x'))).toBeInTheDocument()
    expect(
      within(household).getByText(
        'Con él, tu pareja crea su cuenta y entra en este hogar. Hasta 8 personas.',
      ),
    ).toBeInTheDocument()
  })

  it('copies the link', async () => {
    const { user, household } = setup()
    await within(household).findByText(linkTo('invitacion-0001x'))
    await user.click(within(household).getByRole('button', { name: 'Copiar' }))
    expect(await screen.findByText('Enlace copiado')).toBeInTheDocument()
    expect(await navigator.clipboard.readText()).toBe(linkTo('invitacion-0001x'))
  })

  it('says how to copy it by hand when the browser does not let it', async () => {
    const { user, household } = setup()
    await within(household).findByText(linkTo('invitacion-0001x'))
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'))
    await user.click(within(household).getByRole('button', { name: 'Copiar' }))
    expect(
      await screen.findByText('No se pudo copiar: selecciona el enlace y cópialo a mano'),
    ).toBeInTheDocument()
  })

  it('changes the link, and the one before no longer works', async () => {
    const { user, household, server, calls } = setup()
    await within(household).findByText(linkTo('invitacion-0001x'))
    await user.click(within(household).getByRole('button', { name: 'Cambiar el enlace' }))
    expect(await screen.findByText('Enlace cambiado: el anterior ya no vale')).toBeInTheDocument()
    expect(within(household).getByText(linkTo('invitacion-0002x'))).toBeInTheDocument()
    expect(within(household).queryByText(linkTo('invitacion-0001x'))).not.toBeInTheDocument()
    expect(server.state.inviteCode).toBe('invitacion-0002x')
    expect(calls.filter((call) => call.key === 'POST /api/household/invite')).toHaveLength(1)
  })

  it('keeps the link when it cannot change it', async () => {
    const { user, household } = setup({ 'POST /api/household/invite': offline })
    await within(household).findByText(linkTo('invitacion-0001x'))
    await user.click(within(household).getByRole('button', { name: 'Cambiar el enlace' }))
    expect(await screen.findByText(/Sin conexión: el enlace no cambió/)).toBeInTheDocument()
    expect(within(household).getByText(linkTo('invitacion-0001x'))).toBeInTheDocument()
  })

  it('says when the link cannot be loaded, and tries again', async () => {
    let fail = true
    const { user, household } = setup({
      'GET /api/household/invite': () =>
        fail ? offline() : jsonResponse({ code: 'invitacion-0001x' }),
    })
    expect(await within(household).findByRole('alert')).toHaveTextContent(
      'Sin conexión: el enlace aparece cuando vuelvas a tener señal.',
    )
    expect(within(household).getByRole('button', { name: 'Copiar' })).toBeDisabled()
    fail = false
    await user.click(within(household).getByRole('button', { name: 'Reintentar' }))
    expect(await within(household).findByText(linkTo('invitacion-0001x'))).toBeInTheDocument()
    expect(within(household).queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('«Compartir»', () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>()

    beforeEach(() => {
      share.mockReset()
      Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    })

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'share')
    })

    it('hands the link to the phone, with a few words', async () => {
      share.mockResolvedValue(undefined)
      const { user, household } = setup()
      await within(household).findByText('Ana (tú)')
      await within(household).findByText(linkTo('invitacion-0001x'))
      await user.click(within(household).getByRole('button', { name: 'Compartir' }))
      expect(share).toHaveBeenCalledWith({
        title: 'Migra',
        text: 'Te invito a «Nuestra mudanza» en Migra, la lista de la mudanza.',
        url: linkTo('invitacion-0001x'),
      })
    })

    it('says nothing when the share sheet is closed, and says so when it fails', async () => {
      share.mockRejectedValueOnce(new DOMException('Share canceled', 'AbortError'))
      share.mockRejectedValueOnce(new Error('Not allowed'))
      const { user, household } = setup()
      await within(household).findByText(linkTo('invitacion-0001x'))
      await user.click(within(household).getByRole('button', { name: 'Compartir' }))
      expect(share).toHaveBeenCalledTimes(1)
      expect(useToast.getState().toast).toBeNull()
      await user.click(within(household).getByRole('button', { name: 'Compartir' }))
      expect(await screen.findByText('No se pudo compartir: copia el enlace')).toBeInTheDocument()
    })
  })

  it('has no «Compartir» where the browser cannot share', async () => {
    const { household } = setup()
    await within(household).findByText(linkTo('invitacion-0001x'))
    expect(within(household).queryByRole('button', { name: 'Compartir' })).not.toBeInTheDocument()
  })

  it.each([
    ['hogar', 'Hogar'],
    ['claude', 'Conectar con Claude'],
  ])('«/ajustes#%s» goes straight to it, also once the household arrives', async (hash, name) => {
    const scrolled: Element[] = []
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        scrolled.push(this)
      },
    })
    const before = window.location.href
    window.history.replaceState(null, '', `/ajustes#${hash}`)
    try {
      const { household } = setup()
      const section = screen.getByRole('region', { name })
      expect(scrolled).toEqual([section])
      // The sections above take their height when the household arrives.
      await within(household).findByText(linkTo('invitacion-0001x'))
      await waitFor(() => expect(scrolled).toEqual([section, section]))
    } finally {
      window.history.replaceState(null, '', before)
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
})

describe('Ajustes › La mudanza', () => {
  beforeEach(() => {
    // Monday 7 December 2026 (only the date: timers stay real).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const section = () => screen.getByRole('region', { name: 'La mudanza' })

  it('saves the date, says how long is left, and «Quitar» takes it away', async () => {
    const { user, server } = setup()
    const date = await within(section()).findByLabelText('Fecha')
    expect(date).toHaveAccessibleDescription('Sin fecha. Con ella, la lista cuenta los días.')
    fireEvent.change(date, { target: { value: '2027-03-01' } })
    expect(date).toHaveAccessibleDescription('lun 1 mar 2027 · faltan 84 días')
    await user.click(within(section()).getByRole('button', { name: 'Guardar la fecha' }))
    expect(await screen.findByText('Fecha guardada')).toBeInTheDocument()
    expect(server.state.household.moveDate).toBe('2027-03-01')

    await user.click(await within(section()).findByRole('button', { name: 'Quitar la fecha' }))
    expect(await screen.findByText('Fecha quitada')).toBeInTheDocument()
    expect(server.state.household.moveDate).toBeNull()
    expect(date).toHaveValue('')
  })

  it('keeps «Sobre la mudanza», and counts what is written', async () => {
    const { user, server } = setup()
    const context = await within(section()).findByLabelText('Sobre la mudanza')
    expect(context).toHaveAccessibleDescription('0 de 4000')
    await user.type(context, '  De acá para allá, con los perros. ')
    expect(context).toHaveAccessibleDescription('33 de 4000')
    await user.click(within(section()).getByRole('button', { name: 'Guardar «Sobre la mudanza»' }))
    expect(await screen.findByText('Guardado')).toBeInTheDocument()
    expect(server.state.household.context).toBe('De acá para allá, con los perros.')
  })

  it('keeps what was written when there is no connection', async () => {
    const { user } = setup({ 'PATCH /api/household': offline })
    const context = await within(section()).findByLabelText('Sobre la mudanza')
    await user.type(context, 'Vamos los dos')
    await user.click(within(section()).getByRole('button', { name: 'Guardar «Sobre la mudanza»' }))
    expect(await within(section()).findByText(/Sin conexión: no se guardó/)).toBeInTheDocument()
    expect(context).toHaveValue('Vamos los dos')
  })
})

describe('Ajustes › Hogar: nombre y zona horaria', () => {
  it('renames the household for everyone in it', async () => {
    const { user, household, server } = setup()
    const name = await within(household).findByLabelText('Nombre del hogar')
    expect(name).toHaveValue('Nuestra mudanza')
    await user.clear(name)
    await user.type(name, '  De acá   a allá {Enter}')
    expect(await screen.findByText('Nombre del hogar guardado')).toBeInTheDocument()
    expect(server.state.household.name).toBe('De acá a allá')
    expect(name).toHaveValue('De acá a allá')
  })

  it('does not send an empty name', async () => {
    const { user, household, calls } = setup()
    const name = await within(household).findByLabelText('Nombre del hogar')
    await user.clear(name)
    await user.click(within(household).getByRole('button', { name: 'Guardar el nombre del hogar' }))
    expect(name).toHaveAccessibleDescription('Escribe un nombre para el hogar.')
    expect(calls.map((call) => call.key)).not.toContain('PATCH /api/household')
  })

  it('changes the time zone where «Hoy» is counted', async () => {
    const { user, household, server } = setup()
    const zone = await within(household).findByLabelText('Zona horaria')
    expect(zone).toHaveValue('UTC')
    expect(zone).toHaveAccessibleDescription(
      '«Hoy» y «Atrasado» se cuentan en esta zona, igual para todos.',
    )
    await user.selectOptions(zone, 'America/Bogota')
    await user.click(within(household).getByRole('button', { name: 'Guardar la zona horaria' }))
    expect(await screen.findByText('Zona horaria guardada')).toBeInTheDocument()
    expect(server.state.household.timezone).toBe('America/Bogota')
  })
})

describe('Ajustes con una copia vieja en el dispositivo', () => {
  beforeEach(() => {
    // Monday 7 December 2026 (only the date: timers stay real).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows what the server says once it arrives, and keeps what is being written', async () => {
    // The copy kept on this device is from before someone else, or Claude, changed the household.
    const now = fakeHouseholdServer().state
    saveBase(deviceStorage(), ANA.id, {
      revision: 0,
      household: {
        ...now.household,
        name: 'Casa de antes',
        timezone: 'Europe/Madrid',
        moveDate: '2027-01-15',
        context: 'Lo de antes.',
      },
      members: now.members,
      tasks: [],
    })
    const { user, household, server } = setup()
    const move = screen.getByRole('region', { name: 'La mudanza' })
    const context = within(move).getByLabelText('Sobre la mudanza')
    const date = within(move).getByLabelText('Fecha')
    const name = within(household).getByLabelText('Nombre del hogar')
    const zone = within(household).getByLabelText('Zona horaria')
    // At once, the copy on the device…
    expect(context).toHaveValue('Lo de antes.')
    expect(name).toHaveValue('Casa de antes')

    // …and, by itself, what the server says, with nothing to save.
    await waitFor(() => expect(context).toHaveValue(''))
    expect(date).toHaveValue('')
    expect(name).toHaveValue('Nuestra mudanza')
    expect(zone).toHaveValue('UTC')
    for (const button of ['Guardar «Sobre la mudanza»', 'Guardar el nombre del hogar']) {
      expect(screen.getByRole('button', { name: button })).toBeDisabled()
    }

    // Claude changes the move while «Sobre la mudanza» is being written: that
    // stays as it is, and the date, untouched here, follows.
    await user.type(context, 'Lo que escribo')
    server.state.household = {
      ...server.state.household,
      context: 'De acá a allá.',
      moveDate: '2027-03-01',
    }
    server.state.revision++
    await act(() => useTasks.getState().load())
    expect(date).toHaveValue('2027-03-01')
    expect(context).toHaveValue('Lo que escribo')
    expect(screen.getByRole('button', { name: 'Guardar «Sobre la mudanza»' })).toBeEnabled()
  })
})

const HOUR = 60 * 60_000

/** A token as the server lists it: made now and unused, unless `fields` says otherwise. */
function token(name: string, fields: Partial<PersonalTokenInfo> = {}): PersonalTokenInfo {
  return {
    id: `id-${name.toLowerCase().replace(/\W+/g, '-')}`,
    name,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    ...fields,
  }
}

/** Opens «Crear un token», writes the name and sends it. */
async function createToken(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: 'Crear token' }))
  const form = screen.getByRole('dialog', { name: 'Crear un token' })
  await user.type(within(form).getByLabelText('Nombre'), name)
  await user.click(within(form).getByRole('button', { name: 'Crear' }))
  return form
}

describe('Ajustes › Instalar la app', () => {
  const initial = usePwa.getState()
  afterEach(() => usePwa.setState(initial, true))

  /** What Chrome sends when it can install the app, answered as the person will. */
  function offer(outcome: 'accepted' | 'dismissed') {
    const prompt = vi.fn(async () => {})
    const event = Object.assign(new Event('beforeinstallprompt'), {
      prompt,
      userChoice: Promise.resolve({ outcome }),
    })
    return { event, prompt }
  }

  it('gives the steps when the browser offers nothing', () => {
    setup()
    const section = screen.getByRole('region', { name: 'Instalar la app' })
    expect(within(section).queryByRole('button', { name: 'Instalar' })).not.toBeInTheDocument()
    expect(
      within(within(section).getByRole('list', { name: 'Cómo instalarla' }))
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'En el ordenador, con Chrome: menú ⋮ → Enviar, guardar y compartir → Instalar página como app.',
      'En Android, con Chrome: menú ⋮ → Instalar app.',
      'En iPhone, con Safari: Compartir → Añadir a pantalla de inicio.',
    ])
  })

  it('opens the browser’s own dialog when it offers one', async () => {
    const { event, prompt } = offer('accepted')
    usePwa.setState({ installOffer: event })
    const { user } = setup()
    const section = screen.getByRole('region', { name: 'Instalar la app' })
    expect(within(section).queryByRole('list')).not.toBeInTheDocument()
    await user.click(within(section).getByRole('button', { name: 'Instalar' }))
    expect(prompt).toHaveBeenCalledOnce()
    // An offer opens the dialog once: the steps come back.
    expect(await within(section).findByRole('list', { name: 'Cómo instalarla' })).toBeVisible()
  })

  it('says so inside the installed app', () => {
    usePwa.setState({ installed: true })
    setup()
    const section = screen.getByRole('region', { name: 'Instalar la app' })
    expect(within(section).getByText('Ya la tienes instalada.')).toBeVisible()
    expect(within(section).queryByRole('list')).not.toBeInTheDocument()
  })
})

const MCP = `${window.location.origin}/mcp`

describe('Ajustes › Conectar con Claude', () => {
  it('comes after installing the app, before the apps and the tokens', () => {
    setup()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Tu cuenta',
      'Hogar',
      'La mudanza',
      'Instalar la app',
      'Conectar con Claude',
      'Apps conectadas',
      'Tokens personales',
    ])
  })

  it('shows the address of the MCP, the steps, and copies it', async () => {
    const { user } = setup()
    const claude = screen.getByRole('region', { name: 'Conectar con Claude' })
    expect(within(claude).getByText(MCP)).toBeInTheDocument()
    expect(
      within(within(claude).getByRole('list', { name: 'Cómo conectar Claude' }))
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'En Claude (web, escritorio o teléfono), abre Ajustes → Conectores.',
      'Añadir conector personalizado: nombre migra y esta dirección.',
      'Conectar y luego Permitir aquí.',
    ])
    expect(
      within(claude).getByText('Cada persona del hogar conecta su cuenta.'),
    ).toBeInTheDocument()

    await user.click(within(claude).getByRole('button', { name: 'Copiar la dirección' }))
    expect(await navigator.clipboard.readText()).toBe(MCP)
    expect(await screen.findByText('Dirección copiada')).toBeInTheDocument()
  })

  it('«/ajustes#claude» (from the empty list) is this section', () => {
    setup()
    expect(document.getElementById('claude')).toBe(
      screen.getByRole('region', { name: 'Conectar con Claude' }),
    )
  })
})

/** An app as the server lists it: connected a day ago and unused, unless `fields` says otherwise. */
function connection(name: string, fields: Partial<ConnectionInfo> = {}): ConnectionInfo {
  return {
    clientId: `cliente-${name.toLowerCase().replace(/\W+/g, '-')}`,
    clientName: name,
    connectedAt: new Date(Date.now() - 24 * HOUR).toISOString(),
    lastUsedAt: null,
    ...fields,
  }
}

describe('Ajustes › Apps conectadas', () => {
  it('lists each app with since when it is connected and its last use', async () => {
    setup(
      {},
      [],
      [
        connection('Claude', { lastUsedAt: new Date(Date.now() - 3 * 60_000).toISOString() }),
        connection('App sin nombre'),
      ],
    )
    const apps = screen.getByRole('region', { name: 'Apps conectadas' })
    const rows = within(
      await within(apps).findByRole('list', { name: 'Tus apps conectadas' }),
    ).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^ClaudeDesde el \d+ \S+ · usada hace 3 minDesconectar$/),
      expect.stringMatching(/^App sin nombreDesde el \d+ \S+ · sin usarDesconectar$/),
    ])
  })

  it('says there are none yet and points to the steps', async () => {
    setup()
    const apps = screen.getByRole('region', { name: 'Apps conectadas' })
    expect(
      await within(apps).findByText(
        'Ninguna todavía. Sigue los pasos de arriba para conectar Claude.',
      ),
    ).toBeInTheDocument()
    expect(within(apps).queryByRole('list')).not.toBeInTheDocument()
  })

  it('asks before disconnecting, and then the app goes', async () => {
    const { user, calls, server } = setup({}, [], [connection('Claude'), connection('Otra app')])
    await user.click(await screen.findByRole('button', { name: 'Desconectar Claude' }))
    const confirm = screen.getByRole('alertdialog', { name: '¿Desconectar «Claude»?' })
    expect(confirm).toHaveTextContent('Dejará de poder usar los pendientes del hogar.')
    await user.click(within(confirm).getByRole('button', { name: 'Cancelar' }))
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Desconectar Claude' }))
    await user.click(
      within(screen.getByRole('alertdialog', { name: '¿Desconectar «Claude»?' })).getByRole(
        'button',
        { name: 'Desconectar' },
      ),
    )
    expect(calls.at(-1)?.key).toBe('DELETE /api/connections/cliente-claude')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Desconectar Claude' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Desconectar Otra app' })).toBeInTheDocument()
    expect(await screen.findByText('«Claude» desconectada')).toBeInTheDocument()
    expect(server.state.connections.map((one) => one.clientName)).toEqual(['Otra app'])
  })

  it('takes an app already gone as disconnected', async () => {
    const { user, server } = setup({}, [], [connection('Claude')])
    await screen.findByRole('button', { name: 'Desconectar Claude' })
    server.state.connections = []
    await user.click(screen.getByRole('button', { name: 'Desconectar Claude' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desconectar' }),
    )
    expect(await screen.findByText('«Claude» desconectada')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Desconectar Claude' })).not.toBeInTheDocument()
  })

  it('keeps the app and says why when it cannot disconnect it', async () => {
    const { user } = setup(
      { 'DELETE /api/connections/:clientId': offline },
      [],
      [connection('Claude')],
    )
    await user.click(await screen.findByRole('button', { name: 'Desconectar Claude' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desconectar' }),
    )
    expect(
      await screen.findByText(
        'Sin conexión: la app sigue conectada. Vuelve a probar cuando tengas señal.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Desconectar Claude' })).toBeInTheDocument()
  })

  it('offers to try again when the apps do not load', async () => {
    let fail = true
    const { user } = setup({
      'GET /api/connections': () =>
        fail ? offline() : jsonResponse({ connections: [connection('Claude')] }),
    })
    const apps = screen.getByRole('region', { name: 'Apps conectadas' })
    expect(await within(apps).findByRole('alert')).toHaveTextContent(
      'No se pudieron cargar las apps conectadas.',
    )
    fail = false
    await user.click(within(apps).getByRole('button', { name: 'Reintentar' }))
    expect(await within(apps).findByText('Claude')).toBeInTheDocument()
    expect(within(apps).queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Ajustes › Tokens personales', () => {
  it('lists each token with when it was made and last used, never the token', async () => {
    setup({}, [
      token('Claude Code (portátil)', {
        lastUsedAt: new Date(Date.now() - 2 * HOUR).toISOString(),
      }),
      token('Servidor'),
    ])
    const tokens = screen.getByRole('region', { name: 'Tokens personales' })
    const rows = within(
      await within(tokens).findByRole('list', { name: 'Tus tokens' }),
    ).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Claude Code \(portátil\)Creado el \d+ \S+ · usado hace 2 hRevocar$/),
      expect.stringMatching(/^ServidorCreado el \d+ \S+ · sin usarRevocar$/),
    ])
    expect(within(tokens).getByText(/x-api-key: mpat_…/)).toBeInTheDocument()
  })

  it('creates a token and shows it once, with the command for Claude Code', async () => {
    const { user, server, calls } = setup()
    const tokens = screen.getByRole('region', { name: 'Tokens personales' })
    await createToken(user, 'Portátil')
    expect(calls.at(-1)).toMatchObject({ key: 'POST /api/tokens', body: { name: 'Portátil' } })

    const shown = await screen.findByRole('dialog', { name: 'Tu token' })
    const secret = `mpat_${'1'.padStart(43, 'x')}`
    expect(within(shown).getByText(secret)).toBeInTheDocument()
    const command = `claude mcp add --transport http migra ${window.location.origin}/mcp --header "x-api-key: ${secret}"`
    expect(within(shown).getByText(command)).toBeInTheDocument()
    await user.click(within(shown).getByRole('button', { name: 'Copiar comando' }))
    expect(await navigator.clipboard.readText()).toBe(command)
    await user.click(within(shown).getByRole('button', { name: 'Copiar token' }))
    expect(await navigator.clipboard.readText()).toBe(secret)

    await user.click(within(shown).getByRole('button', { name: 'Listo' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(within(tokens).getByRole('listitem')).toHaveTextContent('Portátil')
    expect(screen.queryByText(secret)).not.toBeInTheDocument()
    expect(server.state.tokens.map((one) => one.name)).toEqual(['Portátil'])
  })

  it('cannot be closed while the token is being made, so it is never lost', async () => {
    let answer: (response: Response) => void = () => undefined
    const { user } = setup({
      'POST /api/tokens': () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    const form = await createToken(user, 'Portátil')
    expect(within(form).getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Crear un token' })).toBeInTheDocument()

    answer(jsonResponse({ ...token('Portátil'), token: 'mpat_ejemplo' }, 201))
    expect(await screen.findByRole('dialog', { name: 'Tu token' })).toBeInTheDocument()
  })

  it.each([
    [
      'what the server says',
      () =>
        jsonResponse(
          { error: 'Ya tienes 20 tokens. Revoca alguno que ya no uses.', code: 'too_many_tokens' },
          409,
        ),
      'Ya tienes 20 tokens. Revoca alguno que ya no uses.',
    ],
    ['that there is no connection', offline, 'Sin conexión: no se creó.'],
  ])('says %s when it cannot create one, and keeps the name', async (_why, answer, expected) => {
    const { user } = setup({ 'POST /api/tokens': answer })
    const form = await createToken(user, 'Otro más')
    expect(await within(form).findByRole('alert')).toHaveTextContent(expected)
    expect(within(form).getByLabelText('Nombre')).toHaveValue('Otro más')
  })

  it('asks for a name before sending anything', async () => {
    const { user, calls } = setup()
    const form = await createToken(user, '   ')
    expect(within(form).getByRole('alert')).toHaveTextContent('Ponle un nombre')
    expect(calls.some((call) => call.key === 'POST /api/tokens')).toBe(false)
  })

  it('asks before revoking, and then the token goes', async () => {
    const { user, server, calls } = setup({}, [token('Portátil'), token('Servidor')])
    await user.click(await screen.findByRole('button', { name: 'Revocar Portátil' }))
    const confirm = screen.getByRole('alertdialog', { name: '¿Revocar «Portátil»?' })
    await user.click(within(confirm).getByRole('button', { name: 'Cancelar' }))
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Revocar Portátil' }))
    const again = screen.getByRole('alertdialog', { name: '¿Revocar «Portátil»?' })
    await user.click(within(again).getByRole('button', { name: 'Revocar' }))
    expect(calls.at(-1)?.key).toBe('DELETE /api/tokens/id-port-til')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Revocar Portátil' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Revocar Servidor' })).toBeInTheDocument()
    expect(await screen.findByText('Token revocado')).toBeInTheDocument()
    expect(server.state.tokens.map((one) => one.name)).toEqual(['Servidor'])
  })

  it('takes off the list a token already revoked elsewhere', async () => {
    const { user, server } = setup({}, [token('Portátil')])
    await screen.findByRole('button', { name: 'Revocar Portátil' })
    server.state.tokens = []
    await user.click(screen.getByRole('button', { name: 'Revocar Portátil' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Revocar' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Revocar Portátil' })).not.toBeInTheDocument(),
    )
  })

  it('keeps the token when it cannot revoke it', async () => {
    const { user } = setup({ 'DELETE /api/tokens/:id': offline }, [token('Portátil')])
    await user.click(await screen.findByRole('button', { name: 'Revocar Portátil' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Revocar' }),
    )
    expect(await screen.findByText(/Sin conexión: el token sigue valiendo/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revocar Portátil' })).toBeInTheDocument()
  })

  it('offers to try again when the tokens do not load', async () => {
    let fail = true
    const { user } = setup({
      'GET /api/tokens': () => (fail ? offline() : jsonResponse({ tokens: [token('Portátil')] })),
    })
    const tokens = screen.getByRole('region', { name: 'Tokens personales' })
    expect(await within(tokens).findByRole('alert')).toHaveTextContent(
      'No se pudieron cargar los tokens.',
    )
    fail = false
    await user.click(within(tokens).getByRole('button', { name: 'Reintentar' }))
    expect(await within(tokens).findByText('Portátil')).toBeInTheDocument()
    expect(within(tokens).queryByRole('alert')).not.toBeInTheDocument()
  })
})
