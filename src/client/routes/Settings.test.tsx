import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import type { SessionUserInfo } from '../../shared/api'
import { useSession } from '../session'
import { rememberedAccount } from '../storage'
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

/** Ajustes, with the household server in memory and `extra` routes on top. */
function setup(extra: Record<string, Handler> = {}) {
  const server = fakeHouseholdServer()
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

  it('«/ajustes#hogar» goes straight to it', () => {
    const scrolled: Element[] = []
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        scrolled.push(this)
      },
    })
    const before = window.location.href
    window.history.replaceState(null, '', '/ajustes#hogar')
    try {
      const { household } = setup()
      expect(scrolled).toHaveLength(1)
      expect(scrolled[0]).toBe(household)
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
