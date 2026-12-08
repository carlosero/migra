import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionUserInfo } from '../../shared/api'
import { shortDay } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { usePwa } from '../pwa/state'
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
  const api = mockApi({ ...server.routes, ...change(server.routes) })
  useSession.setState({ status: 'authenticated', user: ANA })
  const { unmount } = render(
    <>
      <Board />
      <Toaster />
    </>,
  )
  return { server, api, unmount }
}

/** The row of a task, by the name of its circle. */
function rowOf(name: string | RegExp): HTMLElement {
  const row = screen.getByRole('checkbox', { name }).closest<HTMLElement>('[data-task]')
  if (!row) throw new Error(`No row for ${name}`)
  return row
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

    const fold = screen.getByRole('button', { name: 'Hechos · 1 (Otros)' })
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

  it('invites to write the first task in an empty household, to invite and to connect Claude', async () => {
    renderBoard()
    expect(
      await screen.findByRole('heading', { name: 'Aquí va todo lo de la mudanza' }),
    ).toBeVisible()
    expect(screen.queryByText(/hechos$/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Invitar a tu pareja' })).toHaveAttribute(
      'href',
      '/ajustes#hogar',
    )
    expect(screen.getByRole('link', { name: 'Conectar Claude' })).toHaveAttribute(
      'href',
      '/ajustes#claude',
    )
    // Nothing to see another way, search or filter yet.
    expect(screen.queryByRole('button', { name: 'Buscar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Por fecha' })).toBeNull()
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

describe('the header', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function renderWithMove(moveDate: string | null) {
    const server = fakeHouseholdServer([makeTask(1, 'Vender el carro')])
    server.state.household.moveDate = moveDate
    mockApi(server.routes)
    useSession.setState({ status: 'authenticated', user: ANA })
    render(<Board />)
  }

  it('counts the days left to the move', async () => {
    renderWithMove('2027-03-01')
    expect(await screen.findByText('Faltan 84 días')).toBeVisible()
  })

  it('counts «Hoy» and «Atrasado» in the time zone of the household', async () => {
    // At noon UTC on 7 December it is already the 8th in Kiritimati (UTC+14).
    const server = fakeHouseholdServer([makeTask(1, 'Vender el carro', { dueDate: '2026-12-07' })])
    server.state.household.timezone = 'Pacific/Kiritimati'
    server.state.household.moveDate = '2026-12-09'
    mockApi(server.routes)
    useSession.setState({ status: 'authenticated', user: ANA })
    render(<Board />)
    expect(await screen.findByText('Falta 1 día')).toBeVisible()
    expect(screen.getByText('Atrasado · 7 dic')).toBeVisible()
  })

  it('says nothing without a date, or once it has passed', async () => {
    renderWithMove('2026-12-06')
    await screen.findByRole('checkbox', { name: '#1 Vender el carro' })
    expect(screen.queryByText(/Falta|Es hoy/)).not.toBeInTheDocument()
  })
})

describe('a new version', () => {
  const initial = usePwa.getState()
  afterEach(() => usePwa.setState(initial, true))

  it('says so under the header and puts it in when asked, not before', async () => {
    const applyUpdate = vi.fn(async () => {})
    usePwa.setState({ updateReady: false, applyUpdate })
    renderBoard([makeTask(1, 'Vender el carro')])
    await screen.findByRole('checkbox', { name: '#1 Vender el carro' })
    expect(screen.queryByText('Nueva versión')).not.toBeInTheDocument()

    act(() => usePwa.setState({ updateReady: true }))
    expect(screen.getByText('Nueva versión')).toBeVisible()
    expect(applyUpdate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    expect(applyUpdate).toHaveBeenCalledOnce()
  })
})

describe('with the keyboard', () => {
  it('moves with the arrows, opens with E or Intro and deletes with Supr', async () => {
    renderBoard([makeTask(1, 'Uno'), makeTask(2, 'Dos'), makeTask(3, 'Tres')])
    const circle = (name: string) => screen.getByRole('checkbox', { name })
    await screen.findByRole('checkbox', { name: '#1 Uno' })

    // From the page itself, the arrows go to the first or the last row.
    await userEvent.keyboard('{ArrowUp}')
    expect(circle('#3 Tres')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(circle('#3 Tres')).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(circle('#1 Uno')).toHaveFocus()

    await userEvent.keyboard('e')
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })
    // With the sheet open, the keys are the sheet's.
    await userEvent.keyboard('{Delete}')
    expect(screen.getByRole('dialog', { name: 'Pendiente #1' })).toBeVisible()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Listo' }))
    expect(screen.getByRole('button', { name: 'Uno' })).toHaveFocus()

    circle('#2 Dos').focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Pendiente #2' })).toBeVisible()
    expect(circle('#2 Dos')).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Listo' }))

    circle('#2 Dos').focus()
    await userEvent.keyboard('{Delete}')
    expect(screen.queryByRole('checkbox', { name: '#2 Dos' })).toBeNull()
    expect(circle('#3 Tres')).toHaveFocus()
    expect(screen.getByText('Borrado')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(await screen.findByRole('checkbox', { name: '#2 Dos' })).toHaveFocus()

    await userEvent.keyboard('{Backspace}')
    expect(screen.queryByRole('checkbox', { name: '#2 Dos' })).toBeNull()
  })

  it('writes in «Añadir…» with / or N, and never takes a key while typing', async () => {
    renderBoard([makeTask(1, 'Uno')])
    await screen.findByRole('checkbox', { name: '#1 Uno' })
    await userEvent.keyboard('/')
    expect(addField()).toHaveFocus()
    expect(addField()).toHaveValue('')
    await userEvent.keyboard('n?e')
    expect(addField()).toHaveValue('n?e')
    expect(screen.queryByRole('dialog')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await userEvent.keyboard('N')
    expect(screen.getByRole('searchbox', { name: 'Buscar' })).toHaveValue('N')
  })

  it('shows the shortcuts with ?, and in the menu when there is a mouse', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(any-pointer: fine)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    renderBoard([makeTask(1, 'Uno')])
    await screen.findByRole('checkbox', { name: '#1 Uno' })
    await userEvent.keyboard('?')
    const help = await screen.findByRole('dialog', { name: 'Atajos de teclado' })
    expect(within(help).getByText('Abrir la ficha')).toBeVisible()
    await userEvent.click(within(help).getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByRole('dialog', { name: 'Atajos de teclado' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Menú' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Atajos de teclado' }))
    expect(await screen.findByRole('dialog', { name: 'Atajos de teclado' })).toBeVisible()
  })

  it('leaves the shortcuts out of the menu on a touch screen', async () => {
    renderBoard([makeTask(1, 'Uno')])
    await screen.findByRole('checkbox', { name: '#1 Uno' })
    await userEvent.click(screen.getByRole('button', { name: 'Menú' }))
    expect(screen.getByRole('menuitem', { name: 'Ajustes' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Atajos de teclado' })).toBeNull()
  })
})

describe('without a connection', () => {
  it('says so, with how many changes wait, and «Enviando…» once it is back', async () => {
    let connected = false
    let release = () => {}
    const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))
    renderBoard([makeTask(1, 'Vender el carro')], (routes) => {
      const add = routes['POST /api/tasks']
      const patch = routes['PATCH /api/tasks/:id']
      return {
        'POST /api/tasks': (init, url) =>
          connected && add
            ? new Promise((resolve) => {
                release = () => resolve(add(init, url))
              })
            : noNetwork(),
        'PATCH /api/tasks/:id': (init, url) =>
          connected && patch ? patch(init, url) : noNetwork(),
      }
    })
    await screen.findByRole('checkbox', { name: '#1 Vender el carro' })
    expect(screen.queryByText(/Sin conexión|Enviando/)).not.toBeInTheDocument()

    act(() => useTasks.getState().connectionLost())
    expect(screen.getByText('Sin conexión')).toBeVisible()

    await userEvent.click(screen.getByRole('checkbox', { name: '#1 Vender el carro' }))
    expect(await screen.findByText('Sin conexión · 1 cambio por enviar')).toBeVisible()
    await userEvent.click(addField())
    await userEvent.paste('comprar los pasajes\nvender la moto')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText('Sin conexión · 3 cambios por enviar')).toBeVisible()
    // At once, in their topic, without a number until the server gives one.
    expect(screen.getByRole('checkbox', { name: 'Comprar los pasajes' })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'Vender la moto' })).toBeVisible()

    connected = true
    act(() => useTasks.getState().connectionBack())
    expect(await screen.findByText('Enviando…')).toBeVisible()
    await waitFor(() => {
      release()
      expect(screen.queryByText('Enviando…')).not.toBeInTheDocument()
    })
    expect(await screen.findByRole('checkbox', { name: '#2 Comprar los pasajes' })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: '#3 Vender la moto' })).toBeVisible()
    expect(screen.queryByText(/Sin conexión/)).not.toBeInTheDocument()
  })
})

describe('the list by topic', () => {
  beforeEach(() => {
    // Monday 7 December 2026, at noon (only the date: timers stay real).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('goes topic by topic with what is left and its progress; the important and the dated first', async () => {
    renderBoard([
      makeTask(1, 'Comprar un colchón', { topic: 'shopping' }),
      makeTask(2, 'Averiguar requisitos de residencia', { topic: 'legal' }),
      makeTask(3, 'Renovar los pasaportes', {
        topic: 'legal',
        labels: ['allá'],
        dueDate: '2026-12-11',
      }),
      makeTask(4, 'Apostillar los títulos', { topic: 'legal', important: true }),
      makeTask(5, 'Sacar las actas', {
        topic: 'legal',
        doneAt: '2026-12-05T10:00:00.000Z',
        doneBy: 'Luis',
      }),
      makeTask(6, 'Certificado de salud de los perros', { topic: 'pets', dueDate: '2026-12-05' }),
      makeTask(7, 'Vacunas de los perros', { topic: 'pets', dueDate: '2026-12-07' }),
    ])
    await screen.findByRole('checkbox', { name: '#1 Comprar un colchón' })

    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.id)).toEqual([
      'tema-legal',
      'tema-pets',
      'tema-shopping',
    ])
    expect(screen.getByRole('heading', { name: 'Legal · 3, 1 de 4 hechos' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Mascotas · 2, 0 de 2 hechos' })).toBeVisible()
    expect(screen.getByText('1 de 7 hechos')).toBeVisible()

    const legal = screen.getByRole('region', { name: /^Legal/ })
    expect(
      within(legal)
        .getAllByRole('checkbox')
        .map((check) => check.getAttribute('aria-label')),
    ).toEqual([
      '#4 Apostillar los títulos',
      '#3 Renovar los pasaportes',
      '#2 Averiguar requisitos de residencia',
    ])
    expect(within(legal).getByRole('button', { name: 'Hechos · 1 (Legal)' })).toBeVisible()
    expect(within(rowOf('#4 Apostillar los títulos')).getByRole('img')).toHaveAccessibleName(
      'Importante',
    )
    expect(rowOf('#3 Renovar los pasaportes')).toHaveTextContent('vie 11 dic')
    expect(rowOf('#3 Renovar los pasaportes')).toHaveTextContent('#allá')
    expect(rowOf('#6 Certificado de salud de los perros')).toHaveTextContent('Atrasado · 5 dic')
    expect(rowOf('#7 Vacunas de los perros')).toHaveTextContent('Hoy')
  })

  it('shows what is added at once in its topic, with its labels and its date', async () => {
    const { server } = renderBoard([makeTask(1, 'Comprar un colchón', { topic: 'shopping' })])
    await screen.findByRole('checkbox', { name: '#1 Comprar un colchón' })
    await userEvent.type(addField(), 'vender el carro #acá para el 15/1{Enter}')

    const selling = screen.getByRole('region', { name: /^Ventas/ })
    expect(within(selling).getByRole('checkbox', { name: /Vender el carro$/ })).toBeVisible()
    const row = rowOf(/Vender el carro$/)
    expect(row).toHaveTextContent('vie 15 ene')
    expect(row).toHaveTextContent('#acá')
    expect(screen.getByText('Añadido a Ventas: Vender el carro')).toBeInTheDocument()
    await waitFor(() =>
      expect(server.state.tasks.at(-1)).toMatchObject({
        number: 2,
        title: 'Vender el carro',
        topic: 'selling',
        labels: ['acá'],
        dueDate: '2027-01-15',
      }),
    )
  })

  it('moves a task to the topic chosen in its sheet at once, and saves it', async () => {
    const { server, api } = renderBoard([
      makeTask(1, 'Llamar a la abuela'),
      makeTask(2, 'Cancelar el internet', { topic: 'home' }),
    ])
    await userEvent.click(await screen.findByRole('button', { name: 'Llamar a la abuela' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })
    const topics = within(sheet).getByRole('group', { name: 'Tema' })
    expect(
      within(topics)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      'Legal',
      'Dinero',
      'Salud',
      'Mascotas',
      'Ventas',
      'Envíos',
      'Viaje',
      'Casa',
      'Compras',
      'Otros',
    ])
    expect(within(topics).getByRole('button', { name: 'Otros' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(within(topics).getByRole('button', { name: 'Casa' }))
    expect(within(topics).getByRole('button', { name: 'Casa' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(within(sheet).getByRole('button', { name: 'Listo' }))

    const home = screen.getByRole('region', { name: /^Casa/ })
    expect(within(home).getByRole('checkbox', { name: '#1 Llamar a la abuela' })).toBeVisible()
    expect(screen.queryByRole('region', { name: /^Otros/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Llamar a la abuela' })).toHaveFocus()
    await waitFor(() => expect(server.state.tasks[0]?.topic).toBe('home'))
    expect(api.calls.find((call) => call.key.startsWith('PATCH'))?.body).toEqual({ topic: 'home' })
  })

  it('changes the date, important and the labels in the sheet, suggesting those of the household', async () => {
    const { server, api } = renderBoard([
      makeTask(1, 'Vender el carro', { topic: 'selling', dueDate: '2026-12-11' }),
      makeTask(2, 'Renovar los pasaportes', { topic: 'legal', labels: ['urgente', 'Acá'] }),
    ])
    await userEvent.click(await screen.findByRole('button', { name: 'Vender el carro' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })

    const date = within(sheet).getByLabelText<HTMLInputElement>('Fecha')
    expect(date.value).toBe('2026-12-11')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Quitar' }))
    expect(date.value).toBe('')
    expect(date).toHaveFocus()
    expect(within(sheet).queryByRole('button', { name: 'Quitar' })).toBeNull()

    const important = within(sheet).getByRole('button', { name: 'Importante' })
    await userEvent.click(important)
    expect(important).toHaveAttribute('aria-pressed', 'true')

    const labels = within(sheet).getByLabelText('Etiquetas')
    expect(within(sheet).getByRole('button', { name: 'Añadir #urgente' })).toBeVisible()
    await userEvent.type(labels, 'AC')
    expect(within(sheet).queryByRole('button', { name: 'Añadir #urgente' })).toBeNull()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Añadir #Acá' }))
    expect(labels).toHaveValue('')
    expect(labels).toHaveFocus()
    // A comma adds it, in the household's form; what is left is added on closing.
    await userEvent.type(labels, 'URGENTE,allá')
    expect(within(sheet).getByRole('button', { name: 'Quitar #urgente' })).toBeVisible()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Quitar #Acá' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Listo' }))

    const row = rowOf('#1 Vender el carro')
    expect(row).toHaveTextContent('#urgente#allá')
    expect(within(row).getByRole('img', { name: 'Importante' })).toBeVisible()
    await waitFor(() =>
      expect(server.state.tasks[0]).toMatchObject({
        dueDate: null,
        important: true,
        labels: ['urgente', 'allá'],
      }),
    )
    // Only what changed goes.
    expect(api.calls.find((call) => call.key.startsWith('PATCH'))?.body).toEqual({
      dueDate: null,
      important: true,
      labels: ['urgente', 'allá'],
    })
  })

  it('takes up to five labels: then the field goes, and the focus stays on the last one', async () => {
    renderBoard([makeTask(1, 'Vender el carro')])
    await userEvent.click(await screen.findByRole('button', { name: 'Vender el carro' }))
    const sheet = await screen.findByRole('dialog', { name: 'Pendiente #1' })
    await userEvent.type(within(sheet).getByLabelText('Etiquetas'), 'a,b,c,d,e{Enter}')
    expect(within(sheet).queryByRole('textbox', { name: 'Etiquetas' })).toBeNull()
    expect(within(sheet).getByRole('button', { name: 'Quitar #e' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(within(sheet).queryByRole('button', { name: 'Quitar #e' })).toBeNull()
    expect(within(sheet).getByRole('textbox', { name: 'Etiquetas' })).toHaveFocus()
  })
})

describe('views, search and labels', () => {
  beforeEach(() => {
    // Monday 7 December 2026, at noon (only the date: timers stay real).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const regionNames = () =>
    screen.getAllByRole('region').map((region) => region.getAttribute('aria-labelledby'))
  const checksIn = (region: HTMLElement) =>
    within(region)
      .queryAllByRole('checkbox')
      .map((check) => check.getAttribute('aria-label'))

  it('shows by date only what is pending, with its topic; «Sin fecha» folded; and remembers the view', async () => {
    const tasks = [
      makeTask(1, 'Certificado de salud de los perros', { topic: 'pets', dueDate: '2026-12-05' }),
      makeTask(2, 'Vacunas de los perros', { topic: 'pets', dueDate: '2026-12-07' }),
      makeTask(3, 'Renovar los pasaportes', { topic: 'legal', dueDate: '2026-12-13' }),
      makeTask(4, 'Vender el carro', { topic: 'selling', dueDate: '2026-12-14' }),
      makeTask(5, 'Comprar un colchón', { topic: 'shopping' }),
      makeTask(6, 'Sacar las actas', { topic: 'legal', doneAt: '2026-12-05T10:00:00.000Z' }),
      makeTask(7, 'Pagar la renta', { topic: 'money', dueDate: '2026-12-13', important: true }),
    ]
    const { unmount } = renderBoard(tasks)
    await screen.findByRole('checkbox', { name: '#5 Comprar un colchón' })
    expect(screen.getByRole('button', { name: 'Por tema' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Por fecha' }))
    expect(screen.getByRole('button', { name: 'Por fecha' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(regionNames()).toEqual([
      'fecha-overdue',
      'fecha-today',
      'fecha-week',
      'fecha-later',
      'fecha-none',
    ])
    expect(checksIn(screen.getByRole('region', { name: 'Atrasados · 1' }))).toEqual([
      '#1 Certificado de salud de los perros',
    ])
    expect(checksIn(screen.getByRole('region', { name: 'Hoy · 1' }))).toEqual([
      '#2 Vacunas de los perros',
    ])
    // To Sunday; on the same day, the important first.
    expect(checksIn(screen.getByRole('region', { name: 'Esta semana · 2' }))).toEqual([
      '#7 Pagar la renta',
      '#3 Renovar los pasaportes',
    ])
    expect(checksIn(screen.getByRole('region', { name: 'Más adelante · 1' }))).toEqual([
      '#4 Vender el carro',
    ])
    expect(rowOf('#1 Certificado de salud de los perros')).toHaveTextContent('Mascotas')
    expect(rowOf('#4 Vender el carro')).toHaveTextContent('Ventas')
    // What is done is not there.
    expect(screen.queryByRole('checkbox', { name: '#6 Sacar las actas' })).toBeNull()

    const noDate = screen.getByRole('button', { name: 'Sin fecha · 1' })
    expect(noDate).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox', { name: '#5 Comprar un colchón' })).toBeNull()
    await userEvent.click(noDate)
    expect(noDate).toHaveAttribute('aria-expanded', 'true')
    expect(rowOf('#5 Comprar un colchón')).toHaveTextContent('Compras')

    // The next time, on this device, it opens by date.
    unmount()
    useTasks.getState().reset()
    renderBoard(tasks)
    await screen.findByRole('checkbox', { name: '#4 Vender el carro' })
    expect(screen.getByRole('button', { name: 'Por fecha' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('finds by number and by words without accents, also what is done', async () => {
    renderBoard([
      makeTask(1, 'Apostillar los títulos', {
        topic: 'legal',
        doneAt: '2026-12-05T10:00:00.000Z',
        doneBy: 'Luis',
      }),
      makeTask(2, 'Pagar 12 meses de seguro', { topic: 'money' }),
      makeTask(12, 'Vender el carro', { topic: 'selling', notes: 'Preguntar al vecino' }),
    ])
    await screen.findByRole('checkbox', { name: '#12 Vender el carro' })

    const open = screen.getByRole('button', { name: 'Buscar' })
    await userEvent.click(open)
    expect(open).toHaveAttribute('aria-expanded', 'true')
    const search = screen.getByRole('searchbox', { name: 'Buscar' })
    expect(search).toHaveFocus()

    await userEvent.type(search, '#12')
    expect(
      screen.getAllByRole('checkbox').map((check) => check.getAttribute('aria-label')),
    ).toEqual(['#12 Vender el carro'])

    await userEvent.clear(search)
    await userEvent.type(search, 'TITULOS')
    expect(screen.getByRole('checkbox', { name: '#1 Apostillar los títulos' })).toBeChecked()
    // Its progress, of the whole topic, is not said while searching.
    expect(screen.getByRole('heading', { name: 'Legal · 0' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Hechos/ })).toBeNull()

    await userEvent.clear(search)
    await userEvent.type(search, 'vecino')
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)

    await userEvent.clear(search)
    await userEvent.type(search, 'mudanza')
    expect(screen.getByText('Nada coincide.')).toBeVisible()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(open).toHaveFocus()
    expect(open).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Hechos · 1 (Legal)' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('shows only what has a label touched, in both views, until the filter goes', async () => {
    renderBoard([
      makeTask(1, 'Renovar los pasaportes', { topic: 'legal', labels: ['urgente'] }),
      makeTask(2, 'Vender el carro', { topic: 'selling', labels: ['Acá'] }),
      makeTask(3, 'Pagar la renta', { topic: 'money', labels: ['URGENTE'], dueDate: '2026-12-09' }),
    ])
    await screen.findByRole('checkbox', { name: '#2 Vender el carro' })

    await userEvent.click(
      within(rowOf('#3 Pagar la renta')).getByRole('button', { name: 'Ver solo #URGENTE' }),
    )
    expect(
      screen.getAllByRole('checkbox').map((check) => check.getAttribute('aria-label')),
    ).toEqual(['#1 Renovar los pasaportes', '#3 Pagar la renta'])
    // As the household wrote it first.
    const chip = screen.getByRole('button', { name: 'Quitar el filtro #urgente' })
    expect(chip).toHaveFocus()
    expect(screen.getByText('Solo #URGENTE')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Por fecha' }))
    expect(checksIn(screen.getByRole('region', { name: 'Esta semana · 1' }))).toEqual([
      '#3 Pagar la renta',
    ])
    // Filtering, «Sin fecha» is open.
    expect(checksIn(screen.getByRole('region', { name: 'Sin fecha · 1' }))).toEqual([
      '#1 Renovar los pasaportes',
    ])

    await userEvent.click(chip)
    expect(screen.queryByRole('button', { name: /Quitar el filtro/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Buscar' })).toHaveFocus()
    expect(screen.getByText('Sin filtro')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sin fecha · 2' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('leaves the search and the filter when adding, to show what was added', async () => {
    renderBoard([makeTask(1, 'Renovar los pasaportes', { topic: 'legal', labels: ['urgente'] })])
    await userEvent.click(await screen.findByRole('button', { name: 'Ver solo #urgente' }))
    await userEvent.click(screen.getByRole('button', { name: 'Por fecha' }))
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar' }), 'pasaportes')

    await userEvent.type(addField(), 'llamar al banco{Enter}')
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Quitar el filtro/ })).toBeNull()
    // In «Sin fecha», which opens to show it.
    expect(checksIn(screen.getByRole('region', { name: 'Sin fecha · 2' }))).toContain(
      '#2 Llamar al banco',
    )
  })
})
