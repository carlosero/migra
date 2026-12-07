import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import type { InviteInfo, SessionInfo, SessionUserInfo } from '../../shared/api'
import { App } from '../App'
import { useSession } from '../session'
import { useTasks } from '../tasks/store'
import { type Handler, jsonResponse, mockApi } from '../test/fetch'
import { fakeHouseholdServer } from '../test/householdServer'
import { dismissToast } from '../ui/toast'
import { whoIsThere } from './Join'

const CODE = 'invitacion-0001x'
const LUIS: SessionUserInfo = {
  id: 'cuenta-de-luis',
  email: 'luis@example.com',
  name: 'Luis',
  householdId: 'hogar-de-luis',
}
const anonymous: SessionInfo = { authenticated: false, user: null, signupOpen: true }
const asLuis: SessionInfo = { authenticated: true, user: LUIS, signupOpen: true }
const invitation = (status: InviteInfo['status']): InviteInfo => ({
  householdName: 'Nuestra mudanza',
  firstMember: 'Ana',
  memberCount: 2,
  status,
})

function renderAt(path: string, routes: Record<string, Handler>) {
  const api = mockApi({ ...fakeHouseholdServer().routes, ...routes })
  const location = memoryLocation({ path, record: true })
  render(
    <Router hook={location.hook} searchHook={location.searchHook}>
      <App />
    </Router>,
  )
  return { location, ...api }
}

const findInvitation = () => screen.findByRole('heading', { level: 1, name: '«Nuestra mudanza»' })

beforeEach(() => {
  useSession.setState({ status: 'loading', user: null, signupOpen: true })
  useTasks.getState().reset()
  dismissToast()
})

afterEach(() => {
  useTasks.getState().reset()
  vi.unstubAllGlobals()
})

describe('whoIsThere', () => {
  it.each([
    ['Ana', 1, 'Ana'],
    ['Ana', 2, 'Ana y 1 persona más'],
    ['Ana', 4, 'Ana y 3 personas más'],
    ['Ana', 0, 'Ana'],
  ])('%s with %i in the household: «%s»', (first, count, expected) => {
    expect(whoIsThere(first, count)).toBe(expected)
  })
})

describe('an invitation without a session', () => {
  it('says whose household it is, and offers to create an account or log in', async () => {
    const { calls } = renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () => jsonResponse(invitation('anonymous')),
    })
    expect(await findInvitation()).toBeInTheDocument()
    expect(screen.getByText('Te invitaron a')).toBeInTheDocument()
    expect(screen.getByText('Ana y 1 persona más')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
      'href',
      `/registro?invite=${CODE}`,
    )
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      `/entrar?next=%2Funirse%2F${CODE}`,
    )
    expect(document.title).toBe('Invitación · Migra')
    expect(calls.map((call) => call.key)).toContain(`GET /api/invites/${CODE}`)
  })

  it('creates the account straight in that household', async () => {
    const { calls, location } = renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () => jsonResponse(invitation('anonymous')),
      'POST /api/auth/register': () => jsonResponse(asLuis, 201),
    })
    await userEvent.click(await screen.findByRole('link', { name: 'Crear cuenta' }))
    // Whose household it is, before writing anything.
    expect(
      await screen.findByText('Entras en «Nuestra mudanza», con Ana y 1 persona más.'),
    ).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Tu nombre'), 'Luis')
    await userEvent.type(screen.getByLabelText('Correo'), LUIS.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'una-clave-larga')
    await userEvent.type(screen.getByLabelText('Repite la contraseña'), 'una-clave-larga{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Migra' })).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'POST /api/auth/register')?.body).toEqual({
      name: 'Luis',
      email: LUIS.email,
      password: 'una-clave-larga',
      invite: CODE,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    expect(location.history.at(-1)).toBe('/')
  })

  it('creates it even when sign-up is closed, and says if the link stopped working meanwhile', async () => {
    renderAt(`/registro?invite=${CODE}`, {
      'GET /api/auth/session': () => jsonResponse({ ...anonymous, signupOpen: false }),
      'GET /api/invites/:code': () => jsonResponse(invitation('anonymous')),
      'POST /api/auth/register': () =>
        jsonResponse(
          {
            error:
              'Este enlace de invitación no vale: puede que lo hayan cambiado. Pide uno nuevo.',
            code: 'invalid_invite',
          },
          404,
        ),
    })
    await userEvent.type(await screen.findByLabelText('Tu nombre'), 'Luis')
    await userEvent.type(screen.getByLabelText('Correo'), LUIS.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'una-clave-larga')
    await userEvent.type(screen.getByLabelText('Repite la contraseña'), 'una-clave-larga{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este enlace de invitación no vale: puede que lo hayan cambiado. Pide uno nuevo.',
    )
  })

  it('says at once when the link of «Crear cuenta» opens nothing', async () => {
    const { calls } = renderAt('/registro?invite=otro-codigo-0000', {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () =>
        jsonResponse(
          {
            error:
              'Este enlace de invitación no vale: puede que lo hayan cambiado. Pide uno nuevo.',
            code: 'invalid_invite',
          },
          404,
        ),
    })
    expect(await screen.findByRole('heading', { name: 'Este enlace no vale' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Contraseña')).not.toBeInTheDocument()
    expect(calls.map((call) => call.key)).not.toContain('POST /api/auth/register')
  })

  it('does not offer the form for a full household', async () => {
    renderAt(`/registro?invite=${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () => jsonResponse({ ...invitation('full'), memberCount: 8 }),
    })
    expect(
      await screen.findByText('«Nuestra mudanza» ya tiene 8 personas, el máximo.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Contraseña')).not.toBeInTheDocument()
  })

  it('shows the form anyway when the invitation cannot be looked up', async () => {
    renderAt(`/registro?invite=${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () => Promise.reject(new TypeError('Failed to fetch')),
    })
    expect(
      await screen.findByText('Al crearla, entras en el hogar que te invitó.'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Contraseña')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      `/entrar?next=%2Funirse%2F${CODE}`,
    )
  })

  it('logs in and comes back to the invitation, which can then be accepted', async () => {
    let session = anonymous
    const { location } = renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(session),
      'GET /api/invites/:code': () =>
        jsonResponse(invitation(session.authenticated ? 'can_join' : 'anonymous')),
      'POST /api/auth/login': () => {
        session = asLuis
        return jsonResponse(asLuis)
      },
    })
    await userEvent.click(await screen.findByRole('link', { name: 'Entrar' }))
    // On the way, «Crear cuenta» still creates it in that household.
    expect(await screen.findByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
      'href',
      `/registro?invite=${CODE}`,
    )
    await userEvent.type(screen.getByLabelText('Correo'), LUIS.email)
    await userEvent.type(screen.getByLabelText('Contraseña'), 'una-clave-larga{Enter}')
    expect(
      await screen.findByRole('button', { name: 'Unirme a «Nuestra mudanza»' }),
    ).toBeInTheDocument()
    expect(location.history.at(-1)).toBe(`/unirse/${CODE}`)
  })

  it('offers «Crear cuenta» on «Entrar» toward an invitation, even with sign-up closed', async () => {
    renderAt(`/entrar?next=%2Funirse%2F${CODE}`, {
      'GET /api/auth/session': () => jsonResponse({ ...anonymous, signupOpen: false }),
    })
    expect(await screen.findByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
      'href',
      `/registro?invite=${CODE}`,
    )
  })

  it('says when the household is full', async () => {
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () => jsonResponse({ ...invitation('full'), memberCount: 8 }),
    })
    expect(
      await screen.findByText('«Nuestra mudanza» ya tiene 8 personas, el máximo.'),
    ).toBeVisible()
    expect(screen.getByText('Ana y 7 personas más')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Crear cuenta' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/entrar')
  })
})

describe('an invitation with a session', () => {
  it('joins the household and opens its list', async () => {
    const { calls, location } = renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(asLuis),
      'GET /api/invites/:code': () => jsonResponse(invitation('can_join')),
      'POST /api/invites/:code/join': () => jsonResponse({ householdId: 'hogar-1' }),
    })
    expect(await findInvitation()).toBeInTheDocument()
    expect(screen.getByText('luis@example.com')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Unirme a «Nuestra mudanza»' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Migra' })).toBeInTheDocument()
    expect(screen.getByText('Ya estás en «Nuestra mudanza»')).toBeInTheDocument()
    expect(location.history.at(-1)).toBe('/')
    expect(useSession.getState().user).toEqual({ ...LUIS, householdId: 'hogar-1' })
    expect(calls.map((call) => call.key)).toContain(`POST /api/invites/${CODE}/join`)
  })

  it('says why it could not join, without leaving', async () => {
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(asLuis),
      'GET /api/invites/:code': () => jsonResponse(invitation('can_join')),
      'POST /api/invites/:code/join': () =>
        jsonResponse(
          { error: 'Ese hogar ya tiene 8 personas, el máximo.', code: 'household_full' },
          409,
        ),
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Unirme a «Nuestra mudanza»' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ese hogar ya tiene 8 personas, el máximo.',
    )
    expect(useSession.getState().user).toEqual(LUIS)
    expect(screen.getByRole('button', { name: 'Unirme a «Nuestra mudanza»' })).toBeEnabled()
  })

  it('says when the account is already in it', async () => {
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(asLuis),
      'GET /api/invites/:code': () => jsonResponse(invitation('member')),
    })
    expect(await screen.findByText('Ya estás en este hogar.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir a la lista' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: /Unirme/ })).not.toBeInTheDocument()
  })

  it('does not join when its own household has something in it', async () => {
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(asLuis),
      'GET /api/invites/:code': () => jsonResponse(invitation('not_empty')),
    })
    const card = (await screen.findByText(/Tu hogar ya tiene pendientes o a otra persona/))
      .parentElement as HTMLElement
    expect(card).toHaveTextContent(
      'Para unirte a «Nuestra mudanza», el tuyo tiene que estar vacío: así no se pierde nada.',
    )
    expect(within(card).queryByRole('button', { name: /Unirme/ })).not.toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Ir a la lista' })).toBeInTheDocument()
  })
})

describe('a link that does not work', () => {
  const invalid = () =>
    jsonResponse(
      {
        error: 'Este enlace de invitación no vale: puede que lo hayan cambiado. Pide uno nuevo.',
        code: 'invalid_invite',
      },
      404,
    )

  it('says so, and goes to the list with a session', async () => {
    renderAt('/unirse/otro-codigo-0000', {
      'GET /api/auth/session': () => jsonResponse(asLuis),
      'GET /api/invites/:code': invalid,
    })
    expect(await screen.findByRole('heading', { name: 'Este enlace no vale' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir a la lista' })).toHaveAttribute('href', '/')
  })

  it('says so, and offers «Entrar» without one', async () => {
    renderAt('/unirse/otro-codigo-0000', {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': invalid,
    })
    expect(await screen.findByRole('heading', { name: 'Este enlace no vale' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/entrar')
  })

  it('tries again when the server could not be reached', async () => {
    let reachable = false
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () =>
        reachable
          ? jsonResponse(invitation('anonymous'))
          : Promise.reject(new TypeError('Failed to fetch')),
    })
    expect(
      await screen.findByRole('heading', { name: 'No se pudo abrir la invitación' }),
    ).toBeInTheDocument()
    reachable = true
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await findInvitation()).toBeInTheDocument()
  })

  it('asks to wait after too many tries', async () => {
    renderAt(`/unirse/${CODE}`, {
      'GET /api/auth/session': () => jsonResponse(anonymous),
      'GET /api/invites/:code': () =>
        jsonResponse({ error: 'Demasiados intentos.', code: 'too_many_attempts' }, 429, {
          'retry-after': '900',
        }),
    })
    expect(
      await screen.findByText('Demasiados intentos. Espera 15 minutos y vuelve a probar.'),
    ).toBeInTheDocument()
  })
})
