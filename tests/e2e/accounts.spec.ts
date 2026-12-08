import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import type { SessionInfo } from '../../src/shared/api'
import { addTasks, anotherIp, circle, newEmail, PASSWORD, register } from './helpers'

/**
 * `newPerson()`: someone with a browser of their own, for the tests that drive
 * «Entrar» and «Crear cuenta». Its own cookies, its own address (the limits of
 * sign-ups and logins go by IP) and no service worker in between.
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

/** The session of the page's browser, as the server sees it. */
async function session(page: Page): Promise<SessionInfo> {
  const res = await page.request.get('/api/auth/session')
  expect(res.status()).toBe(200)
  return (await res.json()) as SessionInfo
}

const WRONG_CREDENTIALS = 'El correo o la contraseña no son correctos. Vuelve a probar.'

test('«Crear cuenta» dice cada error junto a su campo y, bien rellenado, entra en una lista vacía', async ({
  newPerson,
}) => {
  const page = await newPerson()
  // The form checks everything before sending: nothing reaches the server (nor its limit) until it is right.
  const sent: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/auth/register') sent.push(request.method())
  })

  await page.goto('/')
  await expect(page).toHaveURL(/\/entrar$/)
  await page.getByRole('link', { name: 'Crear cuenta' }).click()
  await expect(page).toHaveURL(/\/registro$/)
  await expect(page).toHaveTitle('Crear cuenta · Migra')
  await expect(page.getByText(/No hay forma de recuperarla/)).toBeVisible()

  const name = page.getByLabel('Tu nombre')
  const email = page.getByLabel('Correo')
  const password = page.getByLabel('Contraseña', { exact: true })
  const repeat = page.getByLabel('Repite la contraseña')
  const create = page.getByRole('button', { name: 'Crear cuenta' })
  const errors = page.getByRole('alert')

  // Everything empty: each field says what it misses.
  await create.click()
  await expect(errors).toHaveText([
    'Escribe tu nombre.',
    'Escribe tu correo.',
    'Escribe una contraseña.',
  ])
  await expect(name).toHaveAccessibleDescription(/Escribe tu nombre\./)
  await expect(email).toHaveAccessibleDescription(/Escribe tu correo\./)
  await expect(password).toHaveAccessibleDescription(/Escribe una contraseña\./)

  // An email that is not one.
  await name.fill('Ana')
  await email.fill('ana.migra.test')
  await password.fill(PASSWORD)
  await repeat.fill(PASSWORD)
  await create.click()
  await expect(errors).toHaveText(['Ese correo no parece válido. Revisa que esté bien escrito.'])
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  await expect(name).not.toHaveAttribute('aria-invalid')

  // A password that is too short.
  const address = newEmail('ana')
  // In capitals: «ANA@…» and «ana@…» are the same account.
  await email.fill(address.toUpperCase())
  await password.fill('corta')
  await repeat.fill('corta')
  await create.click()
  await expect(errors).toHaveText(['La contraseña necesita al menos 10 caracteres.'])
  await expect(password).toHaveAttribute('aria-invalid', 'true')
  await expect(email).not.toHaveAttribute('aria-invalid')

  // Two passwords that do not match.
  await password.fill(PASSWORD)
  await repeat.fill(`${PASSWORD}-otra`)
  await create.click()
  await expect(errors).toHaveText(['Las dos contraseñas no coinciden.'])
  await expect(repeat).toHaveAttribute('aria-invalid', 'true')
  expect(sent).toEqual([])

  // All right: straight into an empty list, in a household of its own.
  await repeat.fill(PASSWORD)
  await create.click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()
  expect(sent).toEqual(['POST'])
  const { authenticated, user } = await session(page)
  expect(authenticated).toBe(true)
  expect(user).toMatchObject({ name: 'Ana', email: address })
  const cookie = (await page.context().cookies()).find((one) => one.name.endsWith('migra_session'))
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
})

test('un correo que ya tiene cuenta no crea otra, y la cuenta que había sigue igual', async ({
  newPerson,
  request,
}) => {
  const taken = await register(request, 'Ana')
  const page = await newPerson()
  await page.goto('/registro')
  await page.getByLabel('Tu nombre').fill('Otra persona')
  await page.getByLabel('Correo').fill(taken.toUpperCase())
  await page.getByLabel('Contraseña', { exact: true }).fill(`${PASSWORD}-nueva`)
  await page.getByLabel('Repite la contraseña').fill(`${PASSWORD}-nueva`)
  await page.getByRole('button', { name: 'Crear cuenta' }).click()

  await expect(page.getByLabel('Correo')).toHaveAccessibleDescription(
    'Ya hay una cuenta con ese correo. Si es tuya, entra con tu contraseña.',
  )
  await expect(page).toHaveURL(/\/registro$/)
  expect((await session(page)).authenticated).toBe(false)

  // The account that was there keeps its name and its password.
  const login = await request.post('/api/auth/login', {
    data: { email: taken, password: PASSWORD },
    headers: { 'cf-connecting-ip': anotherIp() },
  })
  expect(login.status()).toBe(200)
  expect(((await login.json()) as SessionInfo).user?.name).toBe('Ana')
})

test('«Salir» desde el menú ⋯ y volver por «Entrar»: la contraseña equivocada no dice si el correo existe, y la sesión aguanta una recarga', async ({
  newPerson,
}) => {
  const page = await newPerson()
  const email = await register(page.request, 'Ana')
  await page.goto('/')
  await addTasks(page, ['Sacar el pasaporte'])
  // With its number, it reached the server.
  await expect(page.getByRole('checkbox', { name: '#1 Sacar el pasaporte' })).toBeVisible()
  const account = (await session(page)).user?.id ?? ''
  expect(account).not.toBe('')

  await page.getByRole('button', { name: 'Menú' }).click()
  await page.getByRole('menuitem', { name: 'Salir' }).click()
  await expect(page).toHaveURL(/\/entrar$/)
  expect((await page.request.get('/api/household')).status()).toBe(401)
  // Nothing of the account stays on this device.
  const kept = await page.evaluate(() => Object.keys(localStorage))
  expect(kept.filter((key) => key.includes(account) || key === 'migra:v1:account')).toEqual([])

  const emailField = page.getByLabel('Correo')
  const passwordField = page.getByLabel('Contraseña')
  const enter = page.getByRole('button', { name: 'Entrar' })

  // A wrong password…
  await emailField.fill(email)
  await passwordField.fill('no-es-la-clave')
  let answer = page.waitForResponse('**/api/auth/login')
  await enter.click()
  const wrongPassword = await answer
  await expect(page.getByRole('alert')).toHaveText(WRONG_CREDENTIALS)

  // …and an email without an account get exactly the same answer.
  await emailField.fill(newEmail('nadie'))
  await passwordField.fill(PASSWORD)
  answer = page.waitForResponse('**/api/auth/login')
  await enter.click()
  const noAccount = await answer
  await expect(page.getByRole('alert')).toHaveText(WRONG_CREDENTIALS)
  expect(wrongPassword.status()).toBe(401)
  expect(noAccount.status()).toBe(401)
  expect(await noAccount.json()).toEqual(await wrongPassword.json())

  // The right one: back in, to the household as it was.
  await emailField.fill(email)
  await passwordField.fill(PASSWORD)
  await enter.click()
  await expect(page).toHaveURL(/\/$/)
  await expect(circle(page, 'Sacar el pasaporte')).toBeVisible()

  await page.reload()
  await expect(circle(page, 'Sacar el pasaporte')).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
  expect((await session(page)).user?.email).toBe(email)
})

test('sin sesión, / y /ajustes llevan a «Entrar», y al entrar vuelves a donde ibas', async ({
  newPerson,
  request,
}) => {
  const page = await newPerson()
  await page.goto('/')
  await expect(page).toHaveURL(/\/entrar$/)
  await expect(page).toHaveTitle('Entrar · Migra')

  await page.goto('/ajustes')
  await expect(page).toHaveURL(/\/entrar\?next=%2Fajustes$/)
  await expect(page.getByLabel('Contraseña')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Ajustes' })).toHaveCount(0)
  // Nor does the API give anything of a household without a session.
  for (const path of ['/api/household', '/api/household/invite', '/api/tokens']) {
    expect((await page.request.get(path)).status(), path).toBe(401)
  }

  const email = await register(request, 'Ana')
  await page.getByLabel('Correo').fill(email)
  await page.getByLabel('Contraseña').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/ajustes$/)
  await expect(page.getByRole('heading', { name: 'Ajustes', level: 1 })).toBeVisible()
})

test('en Ajustes cambias tu nombre, y así te ve el hogar', async ({ newPerson }) => {
  const page = await newPerson()
  const email = await register(page.request, 'Ana')
  await page.goto('/ajustes')

  const account = page.getByRole('region', { name: 'Tu cuenta' })
  await expect(account.getByText(email)).toBeVisible()
  const name = account.getByLabel('Tu nombre')
  const save = account.getByRole('button', { name: 'Guardar' })
  await expect(name).toHaveValue('Ana')
  await expect(save).toBeDisabled()

  // Empty, it says so and nothing is saved.
  await name.fill('')
  await save.click()
  await expect(name).toHaveAccessibleDescription(/Escribe tu nombre\./)
  expect((await session(page)).user?.name).toBe('Ana')

  // Spaces around and inside do not count.
  await name.fill('  Ana   María ')
  await save.click()
  await expect(page.getByText('Nombre guardado')).toBeVisible()
  await expect(name).toHaveValue('Ana María')
  await expect(save).toBeDisabled()
  expect((await session(page)).user?.name).toBe('Ana María')

  // The household sees the new name too.
  await page.reload()
  await expect(name).toHaveValue('Ana María')
  await expect(
    page.getByRole('region', { name: 'Hogar' }).getByText('Ana María (tú)', { exact: true }),
  ).toBeVisible()
})
