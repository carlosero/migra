import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { addTasks, anotherIp, circle, inviteCode, register } from './helpers'

/** Serious and critical problems that axe finds on the page as it is now. */
async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze()
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.nodes
          .map((node) => node.target.join(' '))
          .join(', ')}`,
    )
}

const SCHEMES = [
  { scheme: 'light', name: 'claro' },
  { scheme: 'dark', name: 'oscuro' },
] as const

const SCREENS = [
  { name: 'en el ordenador', viewport: { width: 1280, height: 800 } },
  { name: 'en el teléfono (375 px)', viewport: { width: 375, height: 812 } },
] as const

for (const { scheme, name } of SCHEMES) {
  for (const screen of SCREENS) {
    test.describe(`accesibilidad en modo ${name}, ${screen.name}`, () => {
      test.use({ viewport: screen.viewport })

      test('cada pantalla y cada estado, sin infracciones serias ni críticas', async ({
        page,
        request,
      }) => {
        // Without motion, axe never measures a dialog halfway through its fade-in.
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
        const check = async () => expect(await seriousViolations(page)).toEqual([])

        await page.goto('/entrar')
        await expect(page.getByLabel('Contraseña')).toBeVisible()
        await check()

        // «Crear cuenta», with the errors of an empty form.
        await page.goto('/registro')
        await page.getByRole('button', { name: 'Crear cuenta' }).click()
        await expect(page.getByText('Escribe tu correo.')).toBeVisible()
        await check()

        // An invitation, opened without a session.
        await register(request, 'Luis')
        await page.goto(`/unirse/${await inviteCode(request)}`)
        await expect(page.getByRole('heading', { name: '«Nuestra mudanza»' })).toBeVisible()
        await check()

        // The empty list.
        await register(page.request, 'Ana')
        await page.goto('/')
        await expect(
          page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' }),
        ).toBeVisible()
        await check()

        // A full list: several topics, a date, labels, a star, something done and «Hechos» open.
        await addTasks(page, [
          'Sacar el pasaporte #acá para el 15/1',
          'Vender el carro #allá',
          'Comprar los pasajes',
          'Certificado de salud de los perros',
          'Cotizar un contenedor',
        ])
        await expect(page.getByRole('checkbox', { name: /^#5 / })).toBeVisible()
        await page.getByRole('button', { name: 'Vender el carro' }).click()
        await page.getByRole('dialog').getByRole('button', { name: 'Importante' }).click()
        await page.getByRole('dialog').getByRole('button', { name: 'Listo' }).click()
        await circle(page, 'Comprar los pasajes').click()
        await page.getByRole('button', { name: /^Hechos · 1/ }).click()
        await expect(circle(page, 'Comprar los pasajes')).toBeChecked()
        await check()

        await page.getByRole('button', { name: 'Por fecha' }).click()
        await expect(page.getByRole('heading', { name: /Sin fecha/ })).toBeVisible()
        await check()
        await page.getByRole('button', { name: 'Por tema' }).click()

        // Only one label.
        await page.getByRole('button', { name: 'Ver solo #acá' }).click()
        await expect(page.getByRole('button', { name: 'Quitar el filtro #acá' })).toBeVisible()
        await check()
        await page.getByRole('button', { name: 'Quitar el filtro #acá' }).click()

        // Searching.
        await page.getByRole('button', { name: 'Buscar' }).click()
        await page.getByRole('searchbox', { name: 'Buscar' }).fill('pasa')
        await expect(circle(page, 'Sacar el pasaporte')).toBeVisible()
        await check()
        await page.getByRole('button', { name: 'Cerrar la búsqueda' }).click()

        // The sheet, from the keyboard («e» on a row).
        await circle(page, 'Sacar el pasaporte').focus()
        await page.keyboard.press('e')
        await expect(page.getByRole('dialog', { name: /^Pendiente #\d+$/ })).toBeVisible()
        await check()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        // «Atajos de teclado» («?»).
        await page.keyboard.press('?')
        await expect(page.getByRole('dialog', { name: 'Atajos de teclado' })).toBeVisible()
        await check()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        // «Borrado · Deshacer».
        await circle(page, 'Cotizar un contenedor').focus()
        await page.keyboard.press('Delete')
        await expect(page.getByRole('button', { name: 'Deshacer' })).toBeVisible()
        await check()

        // Without a connection, with a change waiting.
        await page.context().setOffline(true)
        await addTasks(page, ['Pesar las maletas'])
        await expect(page.getByText('Sin conexión · 1 cambio por enviar')).toBeVisible()
        await check()
        await page.context().setOffline(false)
        await expect(page.getByText(/por enviar|Enviando/)).toHaveCount(0)

        await page.goto('/ajustes')
        await expect(page.getByRole('heading', { name: 'Ajustes', level: 1 })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Hogar' })).toBeVisible()
        // Everything loaded: the members, the invitation, the tokens and the apps.
        await expect(page.getByText(/Cargando/)).toHaveCount(0)
        await expect(page.getByText(/\/unirse\//).first()).toBeVisible()
        await check()

        // «Conectar», as an app that asks for the household (OAuth) shows it.
        const origin = new URL(page.url()).origin
        const registered = await page.request.post('/oauth/register', {
          data: {
            client_name: 'App de prueba',
            redirect_uris: [`${origin}/vuelta`],
            token_endpoint_auth_method: 'none',
          },
          headers: { 'cf-connecting-ip': anotherIp() },
        })
        expect(registered.status()).toBe(201)
        const { client_id: clientId } = (await registered.json()) as { client_id: string }
        const ask = new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: `${origin}/vuelta`,
          // The example challenge of RFC 7636: nothing is exchanged here.
          code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
          code_challenge_method: 'S256',
          state: 'a11y',
        })
        await page.goto(`/oauth/authorize?${ask}`)
        await expect(page.getByRole('button', { name: 'Permitir' })).toBeEnabled()
        await check()

        // The page of a request that cannot go on.
        await page.goto('/oauth/authorize?client_id=no-existe')
        await expect(page.getByRole('heading').first()).toBeVisible()
        await check()
      })
    })
  }
}
