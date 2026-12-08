import { type APIRequestContext, expect, type Page } from '@playwright/test'

/** So that a run repeated against the same database never finds its emails taken. */
export const RUN = Date.now().toString(36)

/** The password of every account the tests create (test-only). */
export const PASSWORD = 'una-clave-de-pruebas'

// A random start: runs one after another, or at the same time against the
// same server (E2E_BASE_URL), never share an address and its limits.
let addresses = Math.floor(Math.random() * 60_000)
let accounts = 0

/**
 * Another address for each call (the server trusts CF-Connecting-IP, as behind
 * Cloudflare): the limits per IP never meet between tests.
 */
export function anotherIp(): string {
  addresses++
  return `198.18.${Math.floor(addresses / 250) % 256}.${(addresses % 250) + 1}`
}

/** A new email for a test account. */
export function newEmail(name: string): string {
  accounts++
  return `${name.toLowerCase()}-${RUN}-${accounts}@migra.test`
}

/**
 * Creates an account (with its own household, or in the one of `invite`) and
 * leaves its session in the cookies of `request`: `page.request` logs the page
 * in, the `request` fixture is someone else.
 */
export async function register(
  request: APIRequestContext,
  name: string,
  options: { invite?: string } = {},
): Promise<string> {
  const email = newEmail(name)
  const res = await request.post('/api/auth/register', {
    data: {
      name,
      email,
      password: PASSWORD,
      timezone: 'America/Bogota',
      ...(options.invite ? { invite: options.invite } : {}),
    },
    headers: { 'cf-connecting-ip': anotherIp() },
  })
  expect(res.status(), await res.text()).toBe(201)
  return email
}

/** The code of the invitation of the household of `request`'s session. */
export async function inviteCode(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/household/invite')
  expect(res.status()).toBe(200)
  return ((await res.json()) as { code: string }).code
}

/** «Añadir…»: what is written, one task per line, and Intro. */
export async function addTasks(page: Page, lines: string[]): Promise<void> {
  const field = page.getByLabel('Añadir pendientes, uno por línea')
  await field.fill(lines.join('\n'))
  await field.press('Enter')
}

/** The circle of a task by its title, with its number or still without one. */
export function circle(page: Page, title: string) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.getByRole('checkbox', { name: new RegExp(`^(#\\d+ )?${escaped}$`) })
}
