import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionUserInfo } from '../../shared/api'
import { shortDay } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { useSession } from '../session'
import { useTasks } from '../tasks/store'
import { type Handler, mockApi } from '../test/fetch'
import { fakeHouseholdServer, makeTask } from '../test/householdServer'
import { Toaster } from '../ui/Toaster'
import { dismissToast } from '../ui/toast'
import { Board } from './Board'

const ANA: SessionUserInfo = {
  id: 'cuenta-de-ana',
  email: 'ana@example.com',
  name: 'Ana',
  householdId: 'hogar-1',
}

function renderBoard(
  tasks: Task[] = [],
  change: (routes: Record<string, Handler>) => Record<string, Handler> = () => ({}),
) {
  const server = fakeHouseholdServer(tasks)
  mockApi({ ...server.routes, ...change(server.routes) })
  useSession.setState({ status: 'authenticated', user: ANA })
  render(
    <>
      <Board />
      <Toaster />
    </>,
  )
  return { server }
}

const addField = () => screen.getByLabelText('Añadir pendientes, uno por línea')

beforeEach(() => {
  useTasks.getState().reset()
  dismissToast()
})

afterEach(() => {
  useTasks.getState().reset()
  vi.unstubAllGlobals()
})

describe('the list', () => {
  it('adds each line pasted as a task, and highlights the one that was already there', async () => {
    const { server } = renderBoard([makeTask(1, 'Vender el carro')])
    await screen.findByRole('checkbox', { name: '#1 Vender el carro' })

    await userEvent.click(addField())
    await userEvent.paste('- comprar los pasajes\n• vender el carro\n1. Sacar el pasaporte')
    await userEvent.keyboard('{Enter}')

    expect(await screen.findByRole('checkbox', { name: '#2 Comprar los pasajes' })).toBeVisible()
    expect(await screen.findByRole('checkbox', { name: '#3 Sacar el pasaporte' })).toBeVisible()
    expect(screen.getAllByRole('checkbox', { name: /vender el carro/i })).toHaveLength(1)
    expect(screen.getByText('Ya estaba: #1 Vender el carro')).toBeVisible()
    expect(addField()).toHaveValue('')
    expect(addField()).toHaveFocus()
    expect(screen.getByText('0 de 3 hechos')).toBeVisible()
    expect(server.state.tasks.map((task) => [task.number, task.title])).toEqual([
      [1, 'Vender el carro'],
      [2, 'Comprar los pasajes'],
      [3, 'Sacar el pasaporte'],
    ])
  })

  it('adds with Intro, and Mayús+Intro starts another line', async () => {
    const { server } = renderBoard()
    await screen.findByRole('heading', { name: 'Aquí va todo lo de la mudanza' })
    await userEvent.type(addField(), 'vender el carro{Shift>}{Enter}{/Shift}comprar los pasajes')
    expect(addField()).toHaveValue('vender el carro\ncomprar los pasajes')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('checkbox', { name: '#2 Comprar los pasajes' })).toBeVisible()
    expect(screen.getByText('Añadidos 2 pendientes')).toBeInTheDocument()
    expect(server.state.tasks).toHaveLength(2)
  })

  it('leaves the text when there is nothing to add in it', async () => {
    renderBoard()
    await screen.findByRole('heading', { name: 'Aquí va todo lo de la mudanza' })
    await userEvent.type(addField(), '- ...{Enter}')
    expect(addField()).toHaveValue('- ...')
  })

  it('marks as done with «Hecho · Deshacer», and keeps it under «Hechos» with who and when', async () => {
    const { server } = renderBoard([makeTask(1, 'Vender el carro'), makeTask(2, 'Comprar')])
    await userEvent.click(await screen.findByRole('checkbox', { name: '#1 Vender el carro' }))

    expect(screen.getByText('Hecho')).toBeVisible()
    expect(screen.queryByRole('checkbox', { name: '#1 Vender el carro' })).toBeNull()
    expect(screen.getByText('1 de 2 hechos')).toBeVisible()
    await waitFor(() => expect(server.state.tasks[0]).toMatchObject({ doneBy: 'Ana' }))

    const fold = screen.getByRole('button', { name: 'Hechos · 1' })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('checkbox', { name: '#1 Vender el carro' })).toBeChecked()
    const day = shortDay(server.state.tasks[0]?.doneAt ?? '', 'UTC')
    expect(screen.getByText(`Ana · ${day}`)).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(screen.getByRole('checkbox', { name: '#1 Vender el carro' })).not.toBeChecked()
    expect(screen.queryByRole('button', { name: /Hechos/ })).toBeNull()
    await waitFor(() => expect(server.state.tasks[0]).toMatchObject({ doneAt: null, doneBy: null }))
  })

  it('moves the focus to the next one when marking from the keyboard', async () => {
    renderBoard([makeTask(1, 'Uno'), makeTask(2, 'Dos'), makeTask(3, 'Tres')])
    ;(await screen.findByRole('checkbox', { name: '#2 Dos' })).focus()
    await userEvent.keyboard(' ')
    expect(screen.getByRole('checkbox', { name: '#3 Tres' })).toHaveFocus()
  })

  it('opens a task in its sheet: title and notes with their links, and who wrote it and when', async () => {
    const { server } = renderBoard([makeTask(1, 'Vender el carro')])
    await userEvent.click(await screen.findByRole('button', { name: 'Vender el carro' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })
    expect(within(sheet).getByText('Apuntado por Ana el 3 dic')).toBeVisible()

    const title = within(sheet).getByLabelText('Pendiente #1')
    await userEvent.clear(title)
    await userEvent.type(title, 'vender el carro y la moto')
    await userEvent.type(
      within(sheet).getByLabelText('Notas'),
      'Anuncio: https://example.com/anuncio.',
    )
    const link = within(sheet).getByRole('link', { name: 'example.com/anuncio' })
    expect(link).toHaveAttribute('href', 'https://example.com/anuncio')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')

    await userEvent.click(within(sheet).getByRole('button', { name: 'Listo' }))
    expect(screen.queryByRole('dialog', { name: 'Pendiente #1' })).toBeNull()
    expect(screen.getByRole('checkbox', { name: '#1 Vender el carro y la moto' })).toBeVisible()
    await waitFor(() =>
      expect(server.state.tasks[0]).toMatchObject({
        title: 'Vender el carro y la moto',
        notes: 'Anuncio: https://example.com/anuncio.',
      }),
    )
  })

  it('keeps the sheet open while its title is the one of another pending task', async () => {
    renderBoard([makeTask(1, 'Vender el carro'), makeTask(2, 'Comprar los pasajes')])
    await userEvent.click(await screen.findByRole('button', { name: 'Comprar los pasajes' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #2' })
    const title = within(sheet).getByLabelText('Pendiente #2')
    await userEvent.clear(title)
    await userEvent.type(title, 'VENDER el carro{Enter}')
    expect(within(sheet).getByRole('alert')).toHaveTextContent('Ya hay un pendiente igual.')
    expect(screen.getByRole('dialog', { name: 'Pendiente #2' })).toBeVisible()
  })

  it('deletes with «Borrado · Deshacer», and the task comes back with its number', async () => {
    const { server } = renderBoard([makeTask(1, 'Vender el carro'), makeTask(2, 'Comprar')])
    await userEvent.click(await screen.findByRole('button', { name: 'Vender el carro' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Borrar' }))

    expect(screen.queryByRole('checkbox', { name: '#1 Vender el carro' })).toBeNull()
    expect(screen.getByText('Borrado')).toBeVisible()
    await waitFor(() => expect(server.state.deleted).toHaveLength(1))

    await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(screen.getByRole('checkbox', { name: '#1 Vender el carro' })).toBeVisible()
    await waitFor(() => expect(server.state.deleted).toHaveLength(0))
    expect(server.state.tasks.find((task) => task.number === 1)?.title).toBe('Vender el carro')
  })

  it('invites to write the first task in an empty household', async () => {
    renderBoard()
    expect(
      await screen.findByRole('heading', { name: 'Aquí va todo lo de la mudanza' }),
    ).toBeVisible()
    expect(screen.queryByText(/hechos$/)).toBeNull()
  })

  it('says when the list cannot be loaded, and tries again', async () => {
    let reachable = false
    renderBoard([makeTask(1, 'Vender el carro')], (routes) => ({
      'GET /api/household': (init, url) => {
        const get = routes['GET /api/household']
        return reachable && get ? get(init, url) : Promise.reject(new TypeError('Failed to fetch'))
      },
    }))
    expect(await screen.findByText('No se pudo cargar la lista.')).toBeVisible()
    reachable = true
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('checkbox', { name: '#1 Vender el carro' })).toBeVisible()
  })
})
