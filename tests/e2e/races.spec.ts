import { expect, test } from '@playwright/test'

// Invitations against the real Postgres, at the same time for real (the
// server tests use PGlite, which runs one transaction at a time): the last
// place goes to exactly one, and an account ends up in one household.

const PASSWORD = 'una-clave-de-carreras'
/** So that a run repeated against the same database never finds its emails taken. */
const RUN = Date.now().toString(36)
let addresses = 0
let accounts = 0
/** How many go for the last place at once: enough to meet inside the transaction. */
const AT_ONCE = 10

interface Answer {
  status: number
  code?: string
  cookie?: string
  body: unknown
}

/** A call to the API as one person: its own address (no limit shared) and its own session. */
async function call(
  baseURL: string,
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<Answer> {
  addresses++
  const headers: Record<string, string> = {
    'cf-connecting-ip': `198.18.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`,
  }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.cookie) headers.cookie = options.cookie
  const res = await fetch(new URL(`/api${path}`, baseURL), {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const body: unknown = await res.json().catch(() => null)
  const session = res.headers.getSetCookie().find((cookie) => cookie.includes('migra_session='))
  return {
    status: res.status,
    code: (body as { code?: string } | null)?.code,
    cookie: session?.split(';')[0],
    body,
  }
}

const register = (baseURL: string, invite?: string) =>
  call(baseURL, 'POST', '/auth/register', {
    body: {
      name: 'Carrera',
      email: `carrera-${RUN}-${++accounts}@migra.test`,
      password: PASSWORD,
      ...(invite ? { invite } : {}),
    },
  })

async function person(baseURL: string, invite?: string): Promise<string> {
  const answer = await register(baseURL, invite)
  expect(answer.status).toBe(201)
  if (!answer.cookie) throw new Error('no session')
  return answer.cookie
}

async function inviteCode(baseURL: string, cookie: string): Promise<string> {
  const answer = await call(baseURL, 'GET', '/household/invite', { cookie })
  return (answer.body as { code: string }).code
}

async function members(baseURL: string, cookie: string): Promise<number> {
  const answer = await call(baseURL, 'GET', '/household', { cookie })
  return (answer.body as { members: unknown[] }).members.length
}

/** A household with 7 people: one place left. Returns the first one and the code. */
async function oneLeft(baseURL: string): Promise<{ owner: string; code: string }> {
  const owner = await person(baseURL)
  const code = await inviteCode(baseURL, owner)
  for (let i = 0; i < 6; i++) await person(baseURL, code)
  expect(await members(baseURL, owner)).toBe(7)
  return { owner, code }
}

const join = (baseURL: string, cookie: string, code: string) =>
  call(baseURL, 'POST', `/invites/${code}/join`, { cookie, body: {} })

test.describe('invitations at the same time', () => {
  test.describe.configure({ timeout: 60_000 })

  test('many sign-ups for the last place: one gets in', async ({ baseURL }) => {
    const base = baseURL ?? ''
    const { owner, code } = await oneLeft(base)
    const all = await Promise.all(Array.from({ length: AT_ONCE }, () => register(base, code)))
    expect(all.filter((answer) => answer.status === 201)).toHaveLength(1)
    expect(all.filter((answer) => answer.code === 'household_full')).toHaveLength(AT_ONCE - 1)
    expect(await members(base, owner)).toBe(8)
  })

  test('many joins, and sign-ups among them, for the last place: one gets in', async ({
    baseURL,
  }) => {
    const base = baseURL ?? ''
    const { owner, code } = await oneLeft(base)
    const joiners = await Promise.all(Array.from({ length: AT_ONCE }, () => person(base)))
    const all = await Promise.all([
      ...joiners.map((cookie) => join(base, cookie, code)),
      register(base, code),
      register(base, code),
    ])
    const inside = all.filter((answer) => answer.status === 200 || answer.status === 201)
    expect(inside).toHaveLength(1)
    expect(all.filter((answer) => answer.code === 'household_full')).toHaveLength(all.length - 1)
    expect(await members(base, owner)).toBe(8)
  })

  test('one account joining two households at once ends up in one', async ({ baseURL }) => {
    const base = baseURL ?? ''
    const [ana, luis, eva] = await Promise.all([person(base), person(base), person(base)])
    const codes = await Promise.all([inviteCode(base, ana), inviteCode(base, luis)])
    const both = await Promise.all(codes.map((code) => join(base, eva, code)))
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(both.find((answer) => answer.status === 409)?.code).toBe('not_empty')
    expect([await members(base, ana), await members(base, luis)].sort()).toEqual([1, 2])
  })
})
