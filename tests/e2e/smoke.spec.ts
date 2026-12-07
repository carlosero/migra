import { expect, test } from '@playwright/test'

test('the built app loads, asks nothing of third parties and the API is healthy', async ({
  page,
  request,
  baseURL,
}) => {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  // Everything, fonts included, comes from the app itself.
  const origin = new URL(baseURL ?? '').origin
  const foreign: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith('data:') && new URL(url).origin !== origin) foreign.push(url)
  })

  // Without a session, the app opens on «Entrar».
  await page.goto('/')
  await expect(page).toHaveURL(/\/entrar$/)
  await expect(page).toHaveTitle('Entrar · Migra')
  await expect(page.getByRole('heading', { name: 'Migra' })).toBeVisible()
  await expect(page.getByLabel('Correo')).toBeVisible()
  await page.waitForLoadState('networkidle')

  const health = await request.get('/api/health')
  expect(health.status()).toBe(200)
  expect(await health.json()).toMatchObject({ ok: true })

  expect(errors, errors.join('\n')).toEqual([])
  expect(foreign, foreign.join('\n')).toEqual([])
})
