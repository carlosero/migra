import {
  type APIRequestContext,
  type APIResponse,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test'
import { addTasks, circle, inviteCode, register } from './helpers'

// Without a connection: what the device keeps (its copy of the household and
// the changes waiting, per account), what the list says meanwhile, and how it
// catches up with the server and with the rest of the household once the
// connection is back.

test.describe.configure({ timeout: 60_000 })

/** A task as GET /api/household gives it: the fields these tests look at. */
interface ServerTask {
  id: string
  number: number
  title: string
  important: boolean
  labels: string[]
  doneAt: string | null
  doneBy: string | null
  createdBy: string | null
}

/** The household's tasks as the server has them, by number; null without an answer. */
async function serverTasks(request: APIRequestContext): Promise<ServerTask[] | null> {
  const res = await request.get('/api/household')
  if (!res.ok()) return null
  return ((await res.json()) as { tasks: ServerTask[] }).tasks
}

/** One line per task on the server, by number: «#2 Vender el carro ✓» once done. */
async function serverLines(request: APIRequestContext): Promise<string[] | null> {
  const tasks = await serverTasks(request)
  return tasks?.map((task) => `#${task.number} ${task.title}${task.doneAt ? ' ✓' : ''}`) ?? null
}

/** A task by its number, as the server has it; null while it is not there. */
async function serverTask(request: APIRequestContext, number: number): Promise<ServerTask | null> {
  const tasks = await serverTasks(request)
  return tasks?.find((task) => task.number === number) ?? null
}

/** The id of a task by its number, to change it through the API. */
async function idOf(request: APIRequestContext, number: number): Promise<string> {
  const task = await serverTask(request, number)
  if (!task) throw new Error(`The household has no task #${number}`)
  return task.id
}

/** The server took a change made through the API, as another person (or Claude) makes them. */
async function expectOk(answer: Promise<APIResponse>): Promise<void> {
  const res = await answer
  expect(res.status(), await res.text()).toBe(200)
}

/** A topic of the list by its name. */
function section(page: Page, name: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${name} · `) })
}

/** The elements of `list` are these, in this order, by their accessible names. */
async function expectNames(list: Locator, names: string[]): Promise<void> {
  await expect(list).toHaveCount(names.length)
  for (const [index, name] of names.entries()) {
    await expect(list.nth(index)).toHaveAccessibleName(name)
  }
}

/** A notice in a status region (under the header, or a toast): a screen reader hears it. */
function notice(page: Page, text: string): Locator {
  return page.getByRole('status').getByText(text, { exact: true })
}

/** Any of the notices of the connection. */
function connectionNotices(page: Page): Locator {
  return page.getByRole('status').getByText(/Sin conexión|Enviando/)
}

/** A new account with its list open, and these tasks on the server (numbered from #1). */
async function listWith(page: Page, titles: string[]): Promise<void> {
  await register(page.request, 'Ana')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()
  await addTasks(page, titles)
  // Numbered: the server answered, and the device keeps that copy.
  const last = titles.at(-1) ?? ''
  await expect(circle(page, last)).toHaveAccessibleName(`#${titles.length} ${last}`)
}

/** The service worker controls the page: from now on the app opens without a network. */
async function underServiceWorker(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state), {
      timeout: 20_000,
    })
    .toBe('activated')
  // As it activates it takes the pages already open (clientsClaim).
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
}

test.describe('con el service worker, que abre la app sin red', () => {
  test('lo que cambias sin conexión (añadir, marcar, editar en la ficha y borrar) sigue ahí al recargar sin red, y se envía al volver', async ({
    page,
    context,
  }) => {
    await listWith(page, [
      'Sacar el pasaporte',
      'Vender el carro',
      'Certificado de salud de los perros',
      'Cotizar un contenedor',
    ])
    await underServiceWorker(page)

    await context.setOffline(true)
    await expect(notice(page, 'Sin conexión')).toBeVisible()
    await addTasks(page, ['Comprar los pasajes'])
    await circle(page, 'Vender el carro').click()
    await page.getByRole('button', { name: 'Sacar el pasaporte', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Pendiente #1' })
    await sheet.getByRole('textbox', { name: 'Pendiente #1' }).fill('Renovar el pasaporte')
    await sheet.getByRole('button', { name: 'Importante' }).click()
    await sheet.getByRole('textbox', { name: 'Etiquetas' }).fill('allá')
    await sheet.getByRole('textbox', { name: 'Etiquetas' }).press('Enter')
    await sheet.getByRole('button', { name: 'Listo' }).click()
    await page.getByRole('button', { name: 'Cotizar un contenedor', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Pendiente #4' })
      .getByRole('button', { name: 'Borrar' })
      .click()
    await expect(notice(page, 'Sin conexión · 4 cambios por enviar')).toBeVisible()

    /** The list with the four changes, the one added still without a number. */
    const changedHere = async () => {
      await expectNames(page.getByRole('checkbox'), [
        '#1 Renovar el pasaporte',
        '#3 Certificado de salud de los perros',
        'Comprar los pasajes',
      ])
      await expect(
        page.getByRole('button', { name: 'Importante Renovar el pasaporte' }),
      ).toBeVisible()
      await expect(
        section(page, 'Legal').getByRole('button', { name: 'Ver solo #allá' }),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Hechos · 1 (Ventas)' })).toBeVisible()
      await expect(section(page, 'Envíos')).toHaveCount(0)
    }
    await changedHere()

    // Closed and opened again, still without a network: the service worker
    // opens the app, and the device has its copy and what waits.
    await page.reload()
    await expect(notice(page, 'Sin conexión · 4 cambios por enviar')).toBeVisible()
    await changedHere()

    // The connection is back: everything goes, in order, and the screen is the server's.
    await context.setOffline(false)
    await expect(connectionNotices(page)).toHaveCount(0)
    await expect(circle(page, 'Comprar los pasajes')).toHaveAccessibleName('#5 Comprar los pasajes')
    await expect
      .poll(() => serverLines(page.request))
      .toEqual([
        '#1 Renovar el pasaporte',
        '#2 Vender el carro ✓',
        '#3 Certificado de salud de los perros',
        '#5 Comprar los pasajes',
      ])
    expect(await serverTask(page.request, 1)).toMatchObject({ important: true, labels: ['allá'] })
    expect(await serverTask(page.request, 2)).toMatchObject({ doneBy: 'Ana' })

    await page.reload()
    await expectNames(page.getByRole('checkbox'), [
      '#1 Renovar el pasaporte',
      '#3 Certificado de salud de los perros',
      '#5 Comprar los pasajes',
    ])
    await expect(page.getByRole('button', { name: 'Hechos · 1 (Ventas)' })).toBeVisible()
    await expect(connectionNotices(page)).toHaveCount(0)
  })

  test('la app abre sin conexión con la última copia del hogar', async ({ page, context }) => {
    await listWith(page, ['Sacar el pasaporte', 'Vender el carro', 'Comprar los pasajes'])
    await underServiceWorker(page)

    // The app is closed, and opened again without a network.
    await context.setOffline(true)
    await page.close()
    const app = await context.newPage()
    await app.goto('/')
    await expect(notice(app, 'Sin conexión')).toBeVisible()
    await expectNames(app.getByRole('checkbox'), [
      '#1 Sacar el pasaporte',
      '#2 Vender el carro',
      '#3 Comprar los pasajes',
    ])
    await expect(app.getByText('0 de 3 hechos', { exact: true })).toBeVisible()

    await context.setOffline(false)
    await expect(connectionNotices(app)).toHaveCount(0)
  })
})

test.describe('con la app abierta', () => {
  // Nothing here opens the app again, so no service worker: Playwright's
  // routing does not see the requests that go through one, and one test here
  // holds them on their way.
  test.use({ serviceWorkers: 'block' })

  test('avisa: «Sin conexión», «Sin conexión · N cambios por enviar» y «Enviando…»', async ({
    page,
    context,
  }) => {
    await listWith(page, ['Vender el carro'])
    await expect(connectionNotices(page)).toHaveCount(0)

    await context.setOffline(true)
    await expect(notice(page, 'Sin conexión')).toBeVisible()
    await circle(page, 'Vender el carro').click()
    await expect(notice(page, 'Sin conexión · 1 cambio por enviar')).toBeVisible()
    // Each task added counts.
    await addTasks(page, ['Comprar los pasajes', 'Sacar el pasaporte'])
    await expect(notice(page, 'Sin conexión · 3 cambios por enviar')).toBeVisible()
    // At once in their topics, without a number until the server gives one.
    await expect(circle(page, 'Comprar los pasajes')).toHaveAccessibleName('Comprar los pasajes')
    await expect(circle(page, 'Sacar el pasaporte')).toHaveAccessibleName('Sacar el pasaporte')

    // The changes are held on their way once the connection is back, to see them going.
    let release = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/tasks**', async (route) => {
      await released
      await route.continue()
    })
    await context.setOffline(false)
    await expect(notice(page, 'Enviando…')).toBeVisible()
    await expect(page.getByRole('status').getByText(/Sin conexión/)).toHaveCount(0)

    release()
    await expect(connectionNotices(page)).toHaveCount(0)
    await expect(circle(page, 'Comprar los pasajes')).toHaveAccessibleName('#2 Comprar los pasajes')
    await expect(circle(page, 'Sacar el pasaporte')).toHaveAccessibleName('#3 Sacar el pasaporte')
    await expect
      .poll(() => serverLines(page.request))
      .toEqual(['#1 Vender el carro ✓', '#2 Comprar los pasajes', '#3 Sacar el pasaporte'])
  })

  test('lo que otra persona cambia mientras no tienes conexión aparece al volver', async ({
    page,
    context,
    request,
  }) => {
    await listWith(page, ['Sacar el pasaporte', 'Vender el carro', 'Cotizar un contenedor'])
    // Luis joins the household; he uses the API, as Claude would.
    const luis = request
    await register(luis, 'Luis', { invite: await inviteCode(page.request) })

    await context.setOffline(true)
    await expect(notice(page, 'Sin conexión')).toBeVisible()
    // Meanwhile Luis writes down something, marks one as done and stars another…
    await expectOk(luis.post('/api/tasks', { data: { tasks: [{ title: 'Comprar los pasajes' }] } }))
    await expectOk(luis.patch(`/api/tasks/${await idOf(luis, 2)}`, { data: { done: true } }))
    await expectOk(luis.patch(`/api/tasks/${await idOf(luis, 1)}`, { data: { important: true } }))
    // …and Ana, without a network, writes down something too, and labels the
    // task Luis starred (she does not know).
    await addTasks(page, ['Certificado de salud de los perros'])
    await page.getByRole('button', { name: 'Sacar el pasaporte', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Pendiente #1' })
    await sheet.getByRole('textbox', { name: 'Etiquetas' }).fill('acá')
    await sheet.getByRole('textbox', { name: 'Etiquetas' }).press('Enter')
    await sheet.getByRole('button', { name: 'Listo' }).click()
    await expect(notice(page, 'Sin conexión · 2 cambios por enviar')).toBeVisible()
    await expect(circle(page, 'Comprar los pasajes')).toHaveCount(0)
    await expect(circle(page, 'Vender el carro')).not.toBeChecked()
    await expect(page.getByRole('img', { name: 'Importante' })).toHaveCount(0)

    // Back: what waited goes, and what Luis did comes.
    await context.setOffline(false)
    await expect(circle(page, 'Comprar los pasajes')).toHaveAccessibleName(
      '#4 Comprar los pasajes',
      { timeout: 30_000 },
    )
    await expect(circle(page, 'Certificado de salud de los perros')).toHaveAccessibleName(
      '#5 Certificado de salud de los perros',
    )
    // Each one sent only what they changed: his star and her label, both.
    await expect(page.getByRole('button', { name: 'Importante Sacar el pasaporte' })).toBeVisible()
    await expect(
      section(page, 'Legal').getByRole('button', { name: 'Ver solo #acá' }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Hechos · 1 (Ventas)' }).click()
    await expect(circle(page, 'Vender el carro')).toBeChecked()
    // Who did it, and which day.
    await expect(section(page, 'Ventas')).toContainText(/Luis · \d{1,2} [a-z]{3}/)
    await expect(connectionNotices(page)).toHaveCount(0)

    // And Luis has what Ana wrote down without a network.
    await expect
      .poll(() => serverLines(luis))
      .toEqual([
        '#1 Sacar el pasaporte',
        '#2 Vender el carro ✓',
        '#3 Cotizar un contenedor',
        '#4 Comprar los pasajes',
        '#5 Certificado de salud de los perros',
      ])
    await expect.poll(() => serverTask(luis, 1)).toMatchObject({ important: true, labels: ['acá'] })
    expect(await serverTask(luis, 5)).toMatchObject({ createdBy: 'Ana' })
  })

  test('si otra persona apuntó el mismo título mientras tanto, no queda repetido: lo añadido se junta con lo suyo y el cambio de nombre se rechaza con un aviso', async ({
    page,
    context,
    request,
  }) => {
    await listWith(page, ['Vender el carro', 'Sacar el pasaporte'])
    const luis = request
    await register(luis, 'Luis', { invite: await inviteCode(page.request) })

    await context.setOffline(true)
    await expect(notice(page, 'Sin conexión')).toBeVisible()
    // Luis writes down two things…
    await expectOk(
      luis.post('/api/tasks', {
        data: { tasks: [{ title: 'Vender la moto' }, { title: 'Comprar los pasajes' }] },
      }),
    )
    // …and Ana, without knowing it, the same: one added, and another one renamed to it.
    await addTasks(page, ['Comprar los pasajes'])
    await page.getByRole('button', { name: 'Sacar el pasaporte', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Pendiente #2' })
    await sheet.getByRole('textbox', { name: 'Pendiente #2' }).fill('Vender la moto')
    await sheet.getByRole('button', { name: 'Listo' }).click()
    await expect(circle(page, 'Vender la moto')).toHaveAccessibleName('#2 Vender la moto')
    await expect(notice(page, 'Sin conexión · 2 cambios por enviar')).toBeVisible()

    await context.setOffline(false)
    // The server refuses the new name: it says why, and the task keeps the one it had.
    await expect(notice(page, 'Ya hay un pendiente igual.')).toBeVisible()
    await expect(circle(page, 'Sacar el pasaporte')).toHaveAccessibleName('#2 Sacar el pasaporte')
    // The one added is Luis's, which was already there: each title, once.
    await expectNames(page.getByRole('checkbox', { name: /Comprar los pasajes$/ }), [
      '#4 Comprar los pasajes',
    ])
    await expectNames(page.getByRole('checkbox', { name: /Vender la moto$/ }), [
      '#3 Vender la moto',
    ])
    await expect(connectionNotices(page)).toHaveCount(0)
    expect(await serverLines(page.request)).toEqual([
      '#1 Vender el carro',
      '#2 Sacar el pasaporte',
      '#3 Vender la moto',
      '#4 Comprar los pasajes',
    ])
    expect(await serverTask(page.request, 4)).toMatchObject({ createdBy: 'Luis' })
  })

  test('si otra persona borró el pendiente que editaste, tu cambio se descarta y el pendiente se va de la lista', async ({
    page,
    context,
    request,
  }) => {
    await listWith(page, ['Certificado de salud de los perros', 'Vender el carro'])
    const luis = request
    await register(luis, 'Luis', { invite: await inviteCode(page.request) })

    await context.setOffline(true)
    await expect(notice(page, 'Sin conexión')).toBeVisible()
    await expectOk(luis.delete(`/api/tasks/${await idOf(luis, 1)}`, { data: {} }))
    // Ana, without a network, still has it: she stars it and writes a note.
    await page
      .getByRole('button', { name: 'Certificado de salud de los perros', exact: true })
      .click()
    const sheet = page.getByRole('dialog', { name: 'Pendiente #1' })
    await sheet.getByRole('button', { name: 'Importante' }).click()
    await sheet.getByRole('textbox', { name: 'Notas' }).fill('Pedir cita en el veterinario.')
    await sheet.getByRole('button', { name: 'Listo' }).click()
    await expect(
      page.getByRole('button', { name: 'Importante Certificado de salud de los perros' }),
    ).toBeVisible()
    await expect(notice(page, 'Sin conexión · 1 cambio por enviar')).toBeVisible()

    // Back: the change has nowhere to go. It is dropped without a word (a task
    // that is gone needs no explaining), nothing stays waiting, and the task
    // leaves the list as it left the household.
    await context.setOffline(false)
    await expect(circle(page, 'Certificado de salud de los perros')).toHaveCount(0)
    await expectNames(page.getByRole('checkbox'), ['#2 Vender el carro'])
    await expect(connectionNotices(page)).toHaveCount(0)
    await expect(notice(page, 'Ese pendiente ya no está.')).toHaveCount(0)
    expect(await serverLines(page.request)).toEqual(['#2 Vender el carro'])
  })
})
