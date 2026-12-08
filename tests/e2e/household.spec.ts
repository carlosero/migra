import {
  type APIRequestContext,
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test'
import type { HouseholdSnapshot } from '../../src/shared/household'
import { addTasks, anotherIp, circle, inviteCode, newEmail, PASSWORD, register } from './helpers'

/**
 * `newPerson()`: someone with a browser of their own. Its own cookies, its
 * own address (the limits of sign-ups and invitations go by IP) and no
 * service worker in between.
 */
const test = base.extend<{ newPerson: () => Promise<Page> }>({
  newPerson: async ({ browser }, use) => {
    const contexts: BrowserContext[] = []
    await use(async () => {
      const context = await browser.newContext({
        extraHTTPHeaders: { 'cf-connecting-ip': anotherIp() },
        serviceWorkers: 'block',
      })
      contexts.push(context)
      return context.newPage()
    })
    for (const context of contexts) await context.close()
  },
})

/** An open list asks for what changed elsewhere every 15 s: what another page did shows within that. */
const BY_ITSELF = { timeout: 30_000 }

/** The rows of the list as a screen reader names them («#3 Vender el carro»), in screen order. */
function rows(page: Page): Promise<string[]> {
  return page
    .getByRole('checkbox')
    .evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label') ?? ''))
}

/** The household's tasks as the server has them, by number: «#5 Comprar los pasajes ✓ ★». */
async function serverTasks(request: APIRequestContext): Promise<string[]> {
  const res = await request.get('/api/household')
  if (!res.ok()) return [`HTTP ${res.status()}`]
  const { tasks } = (await res.json()) as HouseholdSnapshot
  return tasks.map(
    (task) =>
      `#${task.number} ${task.title}${task.doneAt ? ' ✓' : ''}${task.important ? ' ★' : ''}`,
  )
}

/** The invitation link of Ajustes › Hogar, as the path it opens: /unirse/<code>. */
async function invitationPath(page: Page): Promise<string> {
  const link = page.getByRole('region', { name: 'Hogar' }).getByText(/\/unirse\//)
  await expect(link).toBeVisible()
  return new URL((await link.textContent()) ?? '').pathname
}

/** The sheet of a task, opened from its title. */
async function openSheet(page: Page, title: string): Promise<Locator> {
  await page.getByRole('button', { name: title, exact: true }).click()
  const sheet = page.getByRole('dialog', { name: /^Pendiente #\d+$/ })
  await expect(sheet).toBeVisible()
  return sheet
}

/** «Crear cuenta», filled in and sent. */
async function signUp(page: Page, name: string): Promise<void> {
  await page.getByLabel('Tu nombre').fill(name)
  await page.getByLabel('Correo').fill(newEmail(name))
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Repite la contraseña').fill(PASSWORD)
  await page.getByRole('button', { name: 'Crear cuenta' }).click()
}

test('Luis se une con el enlace de Ana, los dos ven la misma lista y lo que cambia uno aparece solo en la pantalla del otro', async ({
  newPerson,
}) => {
  // Two rounds of changes, each seen by the other page at its next look (up to 15 s).
  test.setTimeout(120_000)

  const ana = await newPerson()
  await register(ana.request, 'Ana')
  await ana.goto('/')
  await addTasks(ana, [
    'Sacar el pasaporte',
    'Vender el carro',
    'Certificado de salud de los perros',
    'Cotizar un contenedor',
  ])
  await expect
    .poll(() => serverTasks(ana.request))
    .toEqual([
      '#1 Sacar el pasaporte',
      '#2 Vender el carro',
      '#3 Certificado de salud de los perros',
      '#4 Cotizar un contenedor',
    ])

  // Ana takes the link from Ajustes › Hogar.
  await ana.goto('/ajustes')
  const link = await invitationPath(ana)
  await ana.goto('/')
  await expect(circle(ana, 'Cotizar un contenedor')).toBeVisible()

  // Luis opens it without an account, and creates his from there.
  const luis = await newPerson()
  await luis.goto(link)
  await expect(luis.getByText('Te invitaron a')).toBeVisible()
  await expect(luis.getByRole('heading', { name: '«Nuestra mudanza»' })).toBeVisible()
  await expect(luis.getByText('Ana', { exact: true })).toBeVisible()
  await luis.getByRole('link', { name: 'Crear cuenta' }).click()
  await expect(luis.getByText('Entras en «Nuestra mudanza», con Ana.')).toBeVisible()
  await signUp(luis, 'Luis')

  // He lands in Ana's household: both see the same list.
  await expect(luis).toHaveURL(/\/$/)
  await expect(circle(luis, 'Cotizar un contenedor')).toBeVisible()
  const shared = await rows(ana)
  expect(shared).toHaveLength(4)
  await expect.poll(() => rows(luis)).toEqual(shared)
  // An open list only looks for changes while it is in view: both are.
  for (const page of [ana, luis]) {
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
  }

  // Ana adds, marks, edits and deletes…
  await addTasks(ana, ['Comprar los pasajes'])
  await circle(ana, 'Sacar el pasaporte').click()
  const edited = await openSheet(ana, 'Vender el carro')
  await edited.getByRole('textbox', { name: /^Pendiente/ }).fill('Vender el carro usado')
  await edited.getByRole('button', { name: 'Listo' }).click()
  await (await openSheet(ana, 'Cotizar un contenedor'))
    .getByRole('button', { name: 'Borrar' })
    .click()
  await expect
    .poll(() => serverTasks(ana.request))
    .toEqual([
      '#1 Sacar el pasaporte ✓',
      '#2 Vender el carro usado',
      '#3 Certificado de salud de los perros',
      '#5 Comprar los pasajes',
    ])

  // …and Luis's open list shows it by itself, without reloading.
  await expect(circle(luis, 'Comprar los pasajes')).toBeVisible(BY_ITSELF)
  await expect(circle(luis, 'Vender el carro usado')).toBeVisible(BY_ITSELF)
  await expect(circle(luis, 'Vender el carro')).toHaveCount(0)
  await expect(circle(luis, 'Cotizar un contenedor')).toHaveCount(0, BY_ITSELF)
  await expect(luis.getByText('1 de 4 hechos', { exact: true })).toBeVisible(BY_ITSELF)
  await luis.getByRole('button', { name: 'Hechos · 1 (Legal)' }).click()
  await expect(circle(luis, 'Sacar el pasaporte')).toBeChecked()
  await expect(luis.getByText(/^Ana · /)).toBeVisible()

  // The other way round: Luis adds, marks, edits and deletes…
  await addTasks(luis, ['Pesar las maletas'])
  await circle(luis, 'Certificado de salud de los perros').click()
  const starred = await openSheet(luis, 'Comprar los pasajes')
  await starred.getByRole('button', { name: 'Importante' }).click()
  await starred.getByRole('button', { name: 'Listo' }).click()
  await (await openSheet(luis, 'Vender el carro usado'))
    .getByRole('button', { name: 'Borrar' })
    .click()
  await expect
    .poll(() => serverTasks(luis.request))
    .toEqual([
      '#1 Sacar el pasaporte ✓',
      '#3 Certificado de salud de los perros ✓',
      '#5 Comprar los pasajes ★',
      '#6 Pesar las maletas',
    ])

  // …and Ana's open list shows it by itself.
  await expect(circle(ana, 'Pesar las maletas')).toBeVisible(BY_ITSELF)
  await expect(circle(ana, 'Vender el carro usado')).toHaveCount(0, BY_ITSELF)
  await expect(
    ana.getByRole('button', { name: 'Importante Comprar los pasajes', exact: true }),
  ).toBeVisible(BY_ITSELF)
  await expect(ana.getByText('2 de 4 hechos', { exact: true })).toBeVisible(BY_ITSELF)
  await ana.getByRole('button', { name: 'Hechos · 1 (Mascotas)' }).click()
  await expect(circle(ana, 'Certificado de salud de los perros')).toBeChecked()
  await expect(ana.getByText(/^Luis · /)).toBeVisible()

  // Both are in Ajustes › Hogar, in order of arrival.
  await ana.goto('/ajustes')
  await expect(
    ana.getByRole('region', { name: 'Hogar' }).getByText('Ana (tú) · Luis', { exact: true }),
  ).toBeVisible()
  await luis.goto('/ajustes')
  await expect(
    luis.getByRole('region', { name: 'Hogar' }).getByText('Ana · Luis (tú)', { exact: true }),
  ).toBeVisible()
})

test('«Cambiar el enlace» hace que el anterior deje de valer, y el nuevo sí vale', async ({
  newPerson,
}) => {
  const ana = await newPerson()
  await register(ana.request, 'Ana')
  await ana.goto('/ajustes')
  const home = ana.getByRole('region', { name: 'Hogar' })
  const before = await invitationPath(ana)

  await home.getByRole('button', { name: 'Cambiar el enlace' }).click()
  await expect(ana.getByText('Enlace cambiado: el anterior ya no vale')).toBeVisible()
  await expect(home.getByText(before)).toHaveCount(0)
  const now = await invitationPath(ana)
  expect(now).not.toBe(before)
  // The server gives the new one to everyone in the household.
  expect(`/unirse/${await inviteCode(ana.request)}`).toBe(now)

  // Someone without a session: the old link says it no longer works…
  const eva = await newPerson()
  await eva.goto(before)
  await expect(eva.getByRole('heading', { name: 'Este enlace no vale' })).toBeVisible()
  await expect(eva.getByRole('link', { name: 'Entrar' })).toBeVisible()
  // …nor does it create an account in Ana's household.
  const withOld = await eva.request.post('/api/auth/register', {
    data: {
      name: 'Eva',
      email: newEmail('eva'),
      password: PASSWORD,
      invite: before.split('/').at(-1),
    },
    headers: { 'cf-connecting-ip': anotherIp() },
  })
  expect(withOld.status()).toBe(404)
  expect(await withOld.json()).toMatchObject({ code: 'invalid_invite' })

  // The new one opens Ana's household, and the account is created in it.
  await eva.goto(now)
  await expect(eva.getByRole('heading', { name: '«Nuestra mudanza»' })).toBeVisible()
  await eva.getByRole('link', { name: 'Crear cuenta' }).click()
  await expect(eva.getByText('Entras en «Nuestra mudanza», con Ana.')).toBeVisible()
  await signUp(eva, 'Eva')
  await expect(eva).toHaveURL(/\/$/)
  await expect(eva.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()

  await ana.reload()
  await expect(home.getByText('Ana (tú) · Eva', { exact: true })).toBeVisible()
})
