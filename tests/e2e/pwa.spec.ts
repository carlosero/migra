import { expect, type Page, test } from '@playwright/test'
import { addTasks, circle, register } from './helpers'

interface Manifest {
  id: string
  name: string
  short_name: string
  start_url: string
  scope: string
  display: string
  icons: { src: string; sizes: string; type: string; purpose?: string }[]
}

/** «192x192»: what a PNG measures, read from its IHDR chunk. */
function pngSize(png: Buffer): string {
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`
}

/** The state of the service worker that serves this page's scope, once there is one. */
function activeWorker(page: Page): Promise<string | undefined> {
  return page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)
}

/** The script of the service worker that controls the page, or null. */
function controller(page: Page): Promise<string | null> {
  return page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)
}

test.describe('instalable', () => {
  // Only files are read here: no service worker needed.
  test.use({ serviceWorkers: 'block' })

  test('el manifiesto dice cómo se instala, con sus iconos, y la página lleva los colores del tema', async ({
    page,
  }) => {
    await page.goto('/entrar')
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    )

    const res = await page.request.get('/manifest.webmanifest')
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('application/manifest+json')
    const manifest = (await res.json()) as Manifest
    expect(manifest).toMatchObject({
      id: '/',
      name: 'Migra',
      short_name: 'Migra',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#f5f5f2',
      background_color: '#f5f5f2',
    })
    expect(manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose ?? 'any'}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ])
    // Each icon loads, is a PNG and measures what the manifest says; the iPhone's too.
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
    const icons = [...manifest.icons, { src: apple ?? '(sin icono)', sizes: '180x180' }]
    for (const icon of icons) {
      const png = await page.request.get(icon.src)
      expect(png.status(), icon.src).toBe(200)
      expect(png.headers()['content-type'], icon.src).toBe('image/png')
      expect(pngSize(await png.body()), icon.src).toBe(icon.sizes)
    }

    // The bar of the installed app, in light and in dark.
    const themes = page.locator('meta[name="theme-color"]')
    await expect(themes).toHaveCount(2)
    await expect(themes.nth(0)).toHaveAttribute('content', '#f5f5f2')
    await expect(themes.nth(0)).toHaveAttribute('media', '(prefers-color-scheme: light)')
    await expect(themes.nth(1)).toHaveAttribute('content', '#121417')
    await expect(themes.nth(1)).toHaveAttribute('media', '(prefers-color-scheme: dark)')
  })
})

test.describe('service worker', () => {
  test('toma la página y, sin red, la app abre igual: sin cuenta en el dispositivo lo dice, y con una enseña su lista', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin

    // It installs itself on the first visit, and the next load goes through it.
    await page.goto('/entrar')
    await expect.poll(() => activeWorker(page)).toBe('activated')
    await page.reload()
    await expect.poll(() => controller(page)).toBe(`${origin}/sw.js`)

    // Without a network the app still opens (not the browser's error page). With
    // no account on this device yet, it says the server cannot be reached.
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible()
    await context.setOffline(false)
    await page.getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByLabel('Correo')).toBeVisible()

    // Once someone entered here, it opens with the copy of their list this device keeps.
    await register(page.request, 'Ana')
    await page.goto('/')
    await addTasks(page, ['Sacar el pasaporte #acá', 'Vender el carro'])
    // With their numbers: the server has them, and the device keeps that copy.
    await expect(page.getByRole('checkbox', { name: '#2 Vender el carro' })).toBeVisible()

    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('Sin conexión', { exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '#1 Sacar el pasaporte' })).toBeVisible()
    await expect(circle(page, 'Vender el carro')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ver solo #acá' })).toBeVisible()
    expect(await controller(page)).toBe(`${origin}/sw.js`)

    // The connection comes back, and so does the server.
    await context.setOffline(false)
    await expect(page.getByText('Sin conexión', { exact: true })).toHaveCount(0)
  })

  test('una versión nueva se anuncia en la lista con «Nueva versión», y «Actualizar» la pone y recarga', async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin

    // An older version on this device: the same build, from another address,
    // installed from a page of the origin without the app (served here by the
    // test). Playwright cannot route the request of an updated sw.js, so the
    // newer version is the server's own /sw.js.
    await page.route(
      (url) => url.pathname === '/antes',
      (route) =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><title>Antes</title>',
        }),
    )
    await page.goto('/antes')
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js?version=anterior', { scope: '/' })
    })
    await expect.poll(() => activeWorker(page)).toBe('activated')

    // The app, opened with the older version, finds the new one waiting and says so.
    await register(page.request, 'Ana')
    await page.goto('/')
    expect(await controller(page)).toBe(`${origin}/sw.js?version=anterior`)
    await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()
    const notice = page.getByRole('status').filter({ hasText: 'Nueva versión' })
    await expect(notice).toBeVisible()

    // «Actualizar»: the new version takes the page, which reloads with it.
    const reloaded = page.waitForEvent('load')
    await notice.getByRole('button', { name: 'Actualizar' }).click()
    await reloaded
    await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()
    await expect.poll(() => controller(page)).toBe(`${origin}/sw.js`)
    await expect(page.getByText('Nueva versión')).toHaveCount(0)
  })
})
