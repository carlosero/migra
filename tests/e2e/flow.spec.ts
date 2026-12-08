import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'
import { addTasks, anotherIp, circle, newEmail, PASSWORD } from './helpers'

/** A task as GET /api/household gives it: the fields this test looks at. */
interface ServerTask {
  number: number
  title: string
  topic: string
  notes: string
  dueDate: string | null
  important: boolean
  labels: string[]
  doneAt: string | null
  doneBy: string | null
}

/** The household's tasks as the server has them, by number; null without an answer. */
async function serverTasks(request: APIRequestContext): Promise<ServerTask[] | null> {
  const res = await request.get('/api/household')
  if (!res.ok()) return null
  return ((await res.json()) as { tasks: ServerTask[] }).tasks
}

/** One line per task on the server, by number: «#5 Cotizar un contenedor ✓» once done. */
async function serverLines(request: APIRequestContext): Promise<string[] | null> {
  const tasks = await serverTasks(request)
  return tasks?.map((task) => `#${task.number} ${task.title}${task.doneAt ? ' ✓' : ''}`) ?? null
}

/** A task by its number, as the server has it; null while it is not there. */
async function serverTask(request: APIRequestContext, number: number): Promise<ServerTask | null> {
  const tasks = await serverTasks(request)
  return tasks?.find((task) => task.number === number) ?? null
}

/** A topic of the list, or a group of «Por fecha», by its name. */
function section(page: Page, name: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${name} · `) })
}

/** The elements of `list` are these, in this order, by their accessible names. */
async function expectNames(list: Locator, names: (string | RegExp)[]): Promise<void> {
  await expect(list).toHaveCount(names.length)
  for (const [index, name] of names.entries()) {
    await expect(list.nth(index)).toHaveAccessibleName(name)
  }
}

/**
 * The name of a topic's heading: what is left, and its progress for a screen
 * reader (the visible «0/1» is hidden from it). Chromium reads a space before
 * the hidden part, which is laid out as a block.
 */
function topicHeading(topic: string, pending: number, done: number, total: number): RegExp {
  return new RegExp(`^${topic} · ${pending} ?, ${done} de ${total} hechos$`)
}

/** A notice in a status region (under the header, or a toast): a screen reader hears it. */
function notice(page: Page, text: string | RegExp): Locator {
  return page.getByRole('status').getByText(text, { exact: true })
}

/** What is written in «Añadir…»: one per line, with labels and dates. */
const ENTRIES = [
  'Sacar el pasaporte #acá para el 15/1/2030',
  'Abrir una cuenta en un banco de allá',
  'Certificado de salud de los perros #acá para hoy',
  'Vender el carro #allá',
  'Cotizar un contenedor',
  'Comprar los pasajes',
  'Cancelar el internet',
]

/** Where each one goes on its own, with the number the server gives it. */
const SORTED: [topic: string, task: string][] = [
  ['Legal', '#1 Sacar el pasaporte'],
  ['Dinero', '#2 Abrir una cuenta en un banco de allá'],
  ['Mascotas', '#3 Certificado de salud de los perros'],
  ['Ventas', '#4 Vender el carro'],
  ['Envíos', '#5 Cotizar un contenedor'],
  ['Viaje', '#6 Comprar los pasajes'],
  ['Casa', '#7 Cancelar el internet'],
]

test('una persona de punta a punta: crea su cuenta, apunta, edita en la ficha, marca, borra, busca, filtra, ve por fecha, sigue sin conexión y sale', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  // «Crear cuenta» is driven in the browser: an address of its own for the
  // limits. No service worker: nothing here opens the app without a network.
  const context = await browser.newContext({
    extraHTTPHeaders: { 'cf-connecting-ip': anotherIp() },
    serviceWorkers: 'block',
  })
  const page = await context.newPage()

  // A new account goes straight to its empty list, in a household of its own.
  const email = newEmail('Ana')
  await page.goto('/registro')
  await page.getByLabel('Tu nombre').fill('Ana')
  await page.getByLabel('Correo').fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Repite la contraseña').fill(PASSWORD)
  await page.getByRole('button', { name: 'Crear cuenta' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()
  const session = await page.request.get('/api/auth/session')
  expect(await session.json()).toMatchObject({ authenticated: true, user: { email, name: 'Ana' } })

  // Several at once: each one to its topic, with its labels and its date.
  await addTasks(page, ENTRIES)
  await expect(circle(page, 'Cancelar el internet')).toHaveAccessibleName('#7 Cancelar el internet')
  await expectNames(
    page.getByRole('heading', { level: 2 }),
    SORTED.map(([topic]) => topicHeading(topic, 1, 0, 1)),
  )
  for (const [topic, task] of SORTED) {
    await expectNames(section(page, topic).getByRole('checkbox'), [task])
  }
  await expect(page.getByText('0 de 7 hechos', { exact: true })).toBeVisible()
  const legal = section(page, 'Legal')
  await expect(legal.getByText('mar 15 ene 2030', { exact: true })).toBeVisible()
  await expect(legal.getByRole('button', { name: 'Ver solo #acá' })).toBeVisible()
  await expect(section(page, 'Mascotas').getByText('Hoy', { exact: true })).toBeVisible()
  await expect(
    section(page, 'Mascotas').getByRole('button', { name: 'Ver solo #acá' }),
  ).toBeVisible()
  await expect(
    section(page, 'Ventas').getByRole('button', { name: 'Ver solo #allá' }),
  ).toBeVisible()
  expect(await serverTask(page.request, 1)).toMatchObject({
    title: 'Sacar el pasaporte',
    topic: 'legal',
    labels: ['acá'],
    dueDate: '2030-01-15',
  })

  // The sheet: title, topic, date, important, labels and notes.
  await page.getByRole('button', { name: 'Comprar los pasajes', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Pendiente #6' })
  await sheet
    .getByRole('textbox', { name: 'Pendiente #6' })
    .fill('Comprar los pasajes de los perros')
  const topics = sheet.getByRole('group', { name: 'Tema' })
  await expect(topics.getByRole('button', { name: 'Viaje' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await topics.getByRole('button', { name: 'Mascotas' }).click()
  await expect(topics.getByRole('button', { name: 'Mascotas' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await sheet.getByLabel('Fecha').fill('2030-02-01')
  await sheet.getByRole('button', { name: 'Importante' }).click()
  const labels = sheet.getByRole('textbox', { name: 'Etiquetas' })
  await labels.fill('urgente')
  await labels.press('Enter')
  // The household's labels are suggested.
  await sheet.getByRole('button', { name: 'Añadir #allá' }).click()
  await expect(sheet.getByRole('button', { name: 'Quitar #urgente' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Quitar #allá' })).toBeVisible()
  await sheet.getByRole('textbox', { name: 'Notas' }).fill('Preguntar si la jaula va en cabina.')
  await sheet.getByRole('button', { name: 'Listo' }).click()
  await expect(sheet).toBeHidden()

  // On the list: in its new topic, first for being important, with its date and labels.
  await expect(section(page, 'Viaje')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: topicHeading('Mascotas', 2, 0, 2) })).toBeVisible()
  const pets = section(page, 'Mascotas')
  await expectNames(pets.getByRole('checkbox'), [
    '#6 Comprar los pasajes de los perros',
    '#3 Certificado de salud de los perros',
  ])
  await expect(
    pets.getByRole('button', { name: 'Importante Comprar los pasajes de los perros' }),
  ).toBeVisible()
  await expect(pets.getByText('vie 1 feb 2030', { exact: true })).toBeVisible()
  await expect(pets.getByRole('button', { name: 'Ver solo #urgente' })).toBeVisible()
  await expect(pets.getByRole('button', { name: 'Ver solo #allá' })).toBeVisible()
  await expect
    .poll(() => serverTask(page.request, 6))
    .toMatchObject({
      title: 'Comprar los pasajes de los perros',
      topic: 'pets',
      dueDate: '2030-02-01',
      important: true,
      labels: ['urgente', 'allá'],
      notes: 'Preguntar si la jaula va en cabina.',
    })

  // Marked as done, it goes under «Hechos»; «Deshacer» brings it back.
  await circle(page, 'Vender el carro').click()
  await expect(page.getByText('1 de 7 hechos', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hechos · 1 (Ventas)' })).toBeVisible()
  await expect(notice(page, 'Hecho')).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(circle(page, 'Vender el carro')).not.toBeChecked()
  await expect(page.getByRole('button', { name: /^Hechos/ })).toHaveCount(0)
  await expect(page.getByText('0 de 7 hechos', { exact: true })).toBeVisible()

  // Deleted from its sheet; «Deshacer» brings it back with its number.
  await page.getByRole('button', { name: 'Cancelar el internet', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Pendiente #7' })
    .getByRole('button', { name: 'Borrar' })
    .click()
  await expect(section(page, 'Casa')).toHaveCount(0)
  await expect(notice(page, 'Borrado')).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expectNames(section(page, 'Casa').getByRole('checkbox'), ['#7 Cancelar el internet'])

  // Searching: in the notes, by number, and nothing.
  await page.getByRole('button', { name: 'Buscar' }).click()
  const search = page.getByRole('searchbox', { name: 'Buscar' })
  await expect(search).toBeFocused()
  await search.fill('jaula')
  await expectNames(page.getByRole('checkbox'), ['#6 Comprar los pasajes de los perros'])
  await search.fill('#2')
  await expectNames(page.getByRole('checkbox'), ['#2 Abrir una cuenta en un banco de allá'])
  await search.fill('mudanceros')
  await expect(page.getByText('Nada coincide.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar la búsqueda' }).click()
  await expect(page.getByRole('checkbox')).toHaveCount(7)

  // A label of a row: only what has it.
  await legal.getByRole('button', { name: 'Ver solo #acá' }).click()
  const chip = page.getByRole('button', { name: 'Quitar el filtro #acá' })
  await expect(chip).toBeVisible()
  await expectNames(page.getByRole('checkbox'), [
    '#1 Sacar el pasaporte',
    '#3 Certificado de salud de los perros',
  ])
  await chip.click()
  await expect(page.getByRole('checkbox')).toHaveCount(7)

  // «Por fecha»: what is pending, by when; «Sin fecha» folded.
  await page.getByRole('button', { name: 'Por fecha' }).click()
  await expect(page.getByRole('button', { name: 'Por fecha' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expectNames(page.getByRole('heading', { level: 2 }), [
    'Hoy · 1',
    'Más adelante · 2',
    'Sin fecha · 4',
  ])
  await expectNames(section(page, 'Hoy').getByRole('checkbox'), [
    '#3 Certificado de salud de los perros',
  ])
  // Each row says its topic, which no heading does here.
  await expect(section(page, 'Hoy')).toContainText('Mascotas')
  await expectNames(section(page, 'Más adelante').getByRole('checkbox'), [
    '#1 Sacar el pasaporte',
    '#6 Comprar los pasajes de los perros',
  ])
  await expect(section(page, 'Sin fecha').getByRole('checkbox')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sin fecha · 4' }).click()
  await expectNames(section(page, 'Sin fecha').getByRole('checkbox'), [
    '#2 Abrir una cuenta en un banco de allá',
    '#4 Vender el carro',
    '#5 Cotizar un contenedor',
    '#7 Cancelar el internet',
  ])
  await page.getByRole('button', { name: 'Por tema' }).click()
  await expect(page.getByRole('heading', { name: /^Legal · 1/ })).toBeVisible()

  // Without a connection the list still works, and says what waits.
  await context.setOffline(true)
  await expect(notice(page, 'Sin conexión')).toBeVisible()
  await circle(page, 'Cotizar un contenedor').click()
  await expect(notice(page, 'Sin conexión · 1 cambio por enviar')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hechos · 1 (Envíos)' })).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByRole('status').getByText(/Sin conexión|Enviando/)).toHaveCount(0)
  await expect.poll(() => serverTask(page.request, 5)).toMatchObject({ doneBy: 'Ana' })
  // Sent in order: by now, «Deshacer» of marking and of deleting are there too.
  expect(await serverLines(page.request)).toEqual([
    '#1 Sacar el pasaporte',
    '#2 Abrir una cuenta en un banco de allá',
    '#3 Certificado de salud de los perros',
    '#4 Vender el carro',
    '#5 Cotizar un contenedor ✓',
    '#6 Comprar los pasajes de los perros',
    '#7 Cancelar el internet',
  ])

  // «Salir»: back on «Entrar», the session closed, and nothing of it on the device.
  await page.getByRole('button', { name: 'Menú' }).click()
  await page.getByRole('menuitem', { name: 'Salir' }).click()
  await expect(page).toHaveURL(/\/entrar$/)
  await expect(page.getByLabel('Correo')).toBeVisible()
  expect((await page.request.get('/api/household')).status()).toBe(401)
  const kept = await page.evaluate(() =>
    Object.keys(localStorage).filter(
      (key) => key.startsWith('migra:v1:') && key !== 'migra:v1:view',
    ),
  )
  expect(kept).toEqual([])
  await page.goto('/')
  await expect(page).toHaveURL(/\/entrar$/)
  await expect(page.getByLabel('Correo')).toBeVisible()

  await context.close()
})
