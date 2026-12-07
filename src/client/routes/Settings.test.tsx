import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import type { SessionUserInfo } from '../../shared/api'
import { useSession } from '../session'
import { rememberedAccount } from '../storage'
import { jsonResponse, mockApi } from '../test/fetch'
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

function setup() {
  const user = userEvent.setup()
  render(
    <Router hook={memoryLocation({ path: '/ajustes' }).hook}>
      <Settings />
      <Toaster />
    </Router>,
  )
  const account = screen.getByRole('region', { name: 'Tu cuenta' })
  return { user, account }
}

beforeEach(() => {
  useSession.setState({ status: 'authenticated', user: ANA })
})

afterEach(() => {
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
    const { calls } = mockApi({
      'PATCH /api/me': () => jsonResponse({ revision: 4, user: { ...ANA, name: 'Anita' } }),
    })
    const { user, account } = setup()
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, '  Anita ')
    await user.click(within(account).getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Nombre guardado')).toBeInTheDocument()
    expect(calls[0]?.body).toEqual({ name: 'Anita' })
    expect(useSession.getState().user?.name).toBe('Anita')
    expect(rememberedAccount()?.name).toBe('Anita')
    expect(within(account).getByLabelText('Tu nombre')).toHaveValue('Anita')
  })

  it('says what is wrong with the name before sending it', async () => {
    const { calls } = mockApi({})
    const { user, account } = setup()
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, '   ')
    await user.click(within(account).getByRole('button', { name: 'Guardar' }))
    expect(name).toHaveAccessibleDescription(/Escribe tu nombre\./)
    expect(calls).toEqual([])
  })

  it('keeps what was written when there is no connection', async () => {
    mockApi({ 'PATCH /api/me': () => Promise.reject(new TypeError('Failed to fetch')) })
    const { user, account } = setup()
    const name = within(account).getByLabelText('Tu nombre')
    await user.clear(name)
    await user.type(name, 'Anita{Enter}')
    expect(await within(account).findByText(/Sin conexión: no se guardó/)).toBeInTheDocument()
    expect(name).toHaveValue('Anita')
    expect(useSession.getState().user?.name).toBe('Ana')
  })
})
