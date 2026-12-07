import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InviteCodeResponse, InviteInfo, JoinResponse, SessionInfo } from '../../shared/api'
import { type HouseholdSnapshot, INVITE_CODE } from '../../shared/household'
import { hashPassword } from '../auth'
import { Accounts } from '../domain/accounts'
import {
  addMember,
  householdOf,
  insertTask,
  jsonInit,
  makeTestApp,
  newInviteCode,
  only,
  TEST_BCRYPT_COST,
  TEST_PASSWORD,
  type TestApp,
} from '../test-helpers'

afterEach(() => {
  vi.restoreAllMocks()
})

async function inviteCode(test: TestApp, cookie: string): Promise<string> {
  const res = await test.app.request('/api/household/invite', { headers: { cookie } })
  expect(res.status).toBe(200)
  return ((await res.json()) as InviteCodeResponse).code
}

/** GET /api/invites/:code, from an address of its own unless one is given. */
function view(test: TestApp, code: string, cookie?: string, ip = '203.0.113.1') {
  const headers: Record<string, string> = { 'cf-connecting-ip': ip }
  if (cookie) headers.cookie = cookie
  return test.app.request(`/api/invites/${code}`, { headers })
}

function join(test: TestApp, code: string, cookie: string, ip = '203.0.113.1') {
  return test.app.request(
    `/api/invites/${code}/join`,
    jsonInit('POST', {}, { cookie, 'cf-connecting-ip': ip }),
  )
}

async function snapshot(test: TestApp, cookie: string): Promise<HouseholdSnapshot> {
  const res = await test.app.request('/api/household', { headers: { cookie } })
  expect(res.status).toBe(200)
  return (await res.json()) as HouseholdSnapshot
}

async function revision(test: TestApp, householdId: string): Promise<number> {
  const row = only(
    await test.sql.query<{ revision: string }>('SELECT revision FROM households WHERE id = $1', [
      householdId,
    ]),
  )
  return Number(row.revision)
}

async function householdExists(test: TestApp, householdId: string): Promise<boolean> {
  const rows = await test.sql.query('SELECT 1 FROM households WHERE id = $1', [householdId])
  return rows.length === 1
}

/** Fills a household up to `members` people. */
async function fill(test: TestApp, householdId: string, members: number) {
  const accounts = new Accounts(test.sql, () => test.clock.now)
  const passwordHash = await hashPassword(TEST_PASSWORD, TEST_BCRYPT_COST)
  const [row] = await test.sql.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM users WHERE household_id = $1',
    [householdId],
  )
  for (let n = row?.n ?? 0; n < members; n++) {
    // Each one arrives a moment later than the one before.
    test.clock.now += 1000
    await accounts.createInHousehold(
      { name: `Persona ${n + 1}`, email: `persona${n + 1}@example.com`, passwordHash },
      householdId,
    )
  }
}

async function addTask(test: TestApp, cookie: string, title: string) {
  const res = await test.app.request(
    '/api/tasks',
    jsonInit('POST', { tasks: [{ id: crypto.randomUUID(), title }] }, { cookie }),
  )
  expect(res.status).toBe(200)
}

describe('the invitation link of a household', () => {
  it('is the same for everyone in it, and «Cambiar el enlace» makes the one before stop working', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const household = await householdOf(test.app, ana)
    const luis = await addMember(test, household)

    const code = await inviteCode(test, ana)
    expect(code).toMatch(INVITE_CODE)
    expect(await inviteCode(test, luis)).toBe(code)
    const before = await revision(test, household)

    const res = await test.app.request(
      '/api/household/invite',
      jsonInit('POST', {}, { cookie: luis }),
    )
    expect(res.status).toBe(200)
    const { code: changed } = (await res.json()) as InviteCodeResponse
    expect(changed).toMatch(INVITE_CODE)
    expect(changed).not.toBe(code)
    expect(await inviteCode(test, ana)).toBe(changed)
    // It is not in the snapshot: nobody has to download the household again.
    expect(await revision(test, household)).toBe(before)

    expect((await view(test, code)).status).toBe(404)
    expect((await view(test, changed)).status).toBe(200)
  })

  it('needs a session', async () => {
    const test = await makeTestApp()
    expect((await test.app.request('/api/household/invite')).status).toBe(401)
    const res = await test.app.request('/api/household/invite', jsonInit('POST', {}))
    expect(res.status).toBe(401)
  })
})

describe('GET /api/invites/:code', () => {
  it('says whose household it is and what it would do with whoever opens it', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const household = await householdOf(test.app, ana)
    const code = await inviteCode(test, ana)

    const anonymous = await view(test, code)
    expect(anonymous.status).toBe(200)
    expect(anonymous.headers.get('cache-control')).toBe('no-store')
    expect(await anonymous.json()).toEqual({
      householdName: 'Nuestra mudanza',
      firstMember: 'Ana',
      memberCount: 1,
      status: 'anonymous',
    } satisfies InviteInfo)
    expect(((await (await view(test, code, ana)).json()) as InviteInfo).status).toBe('member')

    // Someone with an empty household of their own can join; with tasks, not.
    const pedro = await test.register({ name: 'Pedro', email: 'pedro@example.com' })
    const status = async () => ((await (await view(test, code, pedro)).json()) as InviteInfo).status
    expect(await status()).toBe('can_join')
    await addTask(test, pedro, 'Vender la bici')
    expect(await status()).toBe('not_empty')
    const [task] = (await snapshot(test, pedro)).tasks
    await test.app.request(
      `/api/tasks/${task?.id}`,
      jsonInit('DELETE', undefined, { cookie: pedro }),
    )
    // Deleted, it no longer counts.
    expect(await status()).toBe('can_join')

    await fill(test, household, 8)
    expect(await status()).toBe('full')
    expect(((await (await view(test, code)).json()) as InviteInfo).status).toBe('full')
    expect(((await (await view(test, code, ana)).json()) as InviteInfo).status).toBe('member')
    expect(await (await view(test, code)).json()).toMatchObject({
      firstMember: 'Ana',
      memberCount: 8,
    })
  })

  it('answers 404 to a code that opens nothing, made up or not even one', async () => {
    const test = await makeTestApp()
    for (const code of [newInviteCode(), 'corto', '!!!!!!!!!!!!!!!!', `${newInviteCode()}x`]) {
      const res = await view(test, encodeURIComponent(code))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({
        error: 'Este enlace de invitación no vale: puede que lo hayan cambiado. Pide uno nuevo.',
        code: 'invalid_invite',
      })
    }
  })
})

describe('POST /api/invites/:code/join', () => {
  it('moves an account with an empty household into this one: the empty one goes', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const anaHousehold = await householdOf(test.app, ana)
    await addTask(test, ana, 'Vender el carro')
    const code = await inviteCode(test, ana)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const luisHousehold = await householdOf(test.app, luis)
    const before = await revision(test, anaHousehold)

    test.clock.now += 1000
    const res = await join(test, code, luis)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ householdId: anaHousehold } satisfies JoinResponse)
    expect(await householdExists(test, luisHousehold)).toBe(false)
    expect(await revision(test, anaHousehold)).toBe(before + 1)

    // The same session, from its next request, works on the household it joined.
    expect(await householdOf(test.app, luis)).toBe(anaHousehold)
    const shared = await snapshot(test, luis)
    expect(shared.members.map((member) => member.name)).toEqual(['Ana', 'Luis'])
    expect(shared.tasks.map((task) => task.title)).toEqual(['Vender el carro'])
    await addTask(test, luis, 'Comprar los pasajes')
    expect((await snapshot(test, ana)).tasks.map((task) => task.title)).toEqual([
      'Vender el carro',
      'Comprar los pasajes',
    ])

    // Being in it already changes nothing.
    const again = await join(test, code, luis)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ householdId: anaHousehold })
    expect(await revision(test, anaHousehold)).toBe(before + 2)
  })

  it('takes away what was deleted with the household left behind', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const code = await inviteCode(test, ana)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const luisHousehold = await householdOf(test.app, luis)
    await insertTask(test.sql, luisHousehold, { deletedAt: '2026-12-06T10:00:00Z' })

    expect((await join(test, code, luis)).status).toBe(200)
    const rows = await test.sql.query('SELECT 1 FROM tasks WHERE household_id = $1', [
      luisHousehold,
    ])
    expect(rows).toHaveLength(0)
  })

  it('touches nothing when the own household has tasks, done ones too, or someone else', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const anaHousehold = await householdOf(test.app, ana)
    const code = await inviteCode(test, ana)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const luisHousehold = await householdOf(test.app, luis)
    const before = await revision(test, anaHousehold)

    const refused = async () => {
      const res = await join(test, code, luis)
      expect(res.status).toBe(409)
      expect(((await res.json()) as { code: string }).code).toBe('not_empty')
      expect(await householdOf(test.app, luis)).toBe(luisHousehold)
      expect(await revision(test, anaHousehold)).toBe(before)
    }

    const taskId = await insertTask(test.sql, luisHousehold)
    await refused()
    await test.sql.query(`UPDATE tasks SET done_at = '2026-12-06T10:00:00Z' WHERE id = $1`, [
      taskId,
    ])
    await refused()
    await test.sql.query('DELETE FROM tasks WHERE id = $1', [taskId])
    await addMember(test, luisHousehold, { name: 'Marta', email: 'marta@example.com' })
    await refused()
    expect(await householdExists(test, luisHousehold)).toBe(true)
  })

  it('does not take a ninth person', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const anaHousehold = await householdOf(test.app, ana)
    const code = await inviteCode(test, ana)
    await fill(test, anaHousehold, 8)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })

    const res = await join(test, code, luis)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'Ese hogar ya tiene 8 personas, el máximo.',
      code: 'household_full',
    })
  })

  it('needs a session, and a code that is still the household’s', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const code = await inviteCode(test, ana)
    const res = await test.app.request(`/api/invites/${code}/join`, jsonInit('POST', {}))
    expect(res.status).toBe(401)

    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    await test.app.request('/api/household/invite', jsonInit('POST', {}, { cookie: ana }))
    expect((await join(test, code, luis)).status).toBe(404)
    expect((await join(test, 'no-es-un-codigo', luis)).status).toBe(404)
  })

  it('lets only one in when two go for the last place at once', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const anaHousehold = await householdOf(test.app, ana)
    const code = await inviteCode(test, ana)
    await fill(test, anaHousehold, 7)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const marta = await test.register({ name: 'Marta', email: 'marta@example.com' })

    const statuses = (
      await Promise.all([join(test, code, luis), join(test, code, marta, '203.0.113.2')])
    ).map((res) => res.status)
    expect(statuses.sort()).toEqual([200, 409])
    const members = await test.sql.query('SELECT 1 FROM users WHERE household_id = $1', [
      anaHousehold,
    ])
    expect(members).toHaveLength(8)
  })

  it('leaves an account in one household when it joins two at once', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const pedro = await test.register({ name: 'Pedro', email: 'pedro@example.com' })
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const luisHousehold = await householdOf(test.app, luis)
    const [one, other] = await Promise.all([
      join(test, await inviteCode(test, ana), luis),
      join(test, await inviteCode(test, pedro), luis, '203.0.113.2'),
    ])
    // The second finds the first household already shared: not empty.
    expect([one?.status, other?.status].sort()).toEqual([200, 409])
    expect(await householdExists(test, luisHousehold)).toBe(false)
    const rows = await test.sql.query<{ household_id: string }>(
      `SELECT household_id FROM users WHERE email = 'luis@example.com'`,
    )
    expect(rows).toHaveLength(1)
  })
})

describe('signing up with an invitation', () => {
  function signUp(test: TestApp, body: Record<string, unknown>, ip = '198.51.100.9') {
    return test.app.request(
      '/api/auth/register',
      jsonInit(
        'POST',
        { name: 'Luis', email: 'luis@example.com', password: TEST_PASSWORD, ...body },
        { 'cf-connecting-ip': ip },
      ),
    )
  }

  it('creates the account in that household, also with signup closed', async () => {
    const test = await makeTestApp({ env: { MIGRA_SIGNUP: 'closed' } })
    const accounts = new Accounts(test.sql, () => test.clock.now)
    const passwordHash = await hashPassword(TEST_PASSWORD, TEST_BCRYPT_COST)
    const created = await accounts.createWithHousehold(
      { name: 'Ana', email: 'ana@example.com', passwordHash },
      'Europe/Madrid',
    )
    if (created === 'email_taken') throw new Error('unexpected')
    const ana = await test.login()
    const code = await inviteCode(test, ana)
    const before = await revision(test, created.householdId)

    expect((await signUp(test, {})).status).toBe(403)
    test.clock.now += 1000
    const res = await signUp(test, { invite: code, timezone: 'America/Lima' })
    expect(res.status).toBe(201)
    const { user } = (await res.json()) as SessionInfo
    expect(user?.householdId).toBe(created.householdId)
    expect(await revision(test, created.householdId)).toBe(before + 1)
    const shared = await snapshot(test, ana)
    expect(shared.members.map((member) => member.name)).toEqual(['Ana', 'Luis'])
    // The household keeps its own time zone.
    expect(shared.household.timezone).toBe('Europe/Madrid')
  })

  it('refuses a code that opens nothing and a full household, without creating the account', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const code = await inviteCode(test, ana)

    for (const invite of [newInviteCode(), 12, '']) {
      const res = await signUp(test, { invite })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { code: string }).code).toBe('invalid_invite')
    }
    await fill(test, await householdOf(test.app, ana), 8)
    const full = await signUp(test, { invite: code }, '198.51.100.10')
    expect(full.status).toBe(409)
    expect(((await full.json()) as { code: string }).code).toBe('household_full')
    const rows = await test.sql.query(`SELECT 1 FROM users WHERE email = 'luis@example.com'`)
    expect(rows).toHaveLength(0)
  })
})

describe('guessing codes', () => {
  it('blocks an IP for 15 minutes after 10 codes that open nothing; the good ones never count', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const code = await inviteCode(test, ana)
    const luis = await test.register({ name: 'Luis', email: 'luis@example.com' })
    const ip = '198.51.100.20'

    for (let i = 0; i < 20; i++) expect((await view(test, code, undefined, ip)).status).toBe(200)
    // Seeing, joining and signing up with a bad code all count.
    for (let i = 0; i < 8; i++) {
      expect((await view(test, newInviteCode(), undefined, ip)).status).toBe(404)
    }
    expect((await join(test, newInviteCode(), luis, ip)).status).toBe(404)
    const signUp = await test.app.request(
      '/api/auth/register',
      jsonInit(
        'POST',
        { name: 'Eva', email: 'eva@example.com', password: TEST_PASSWORD, invite: newInviteCode() },
        { 'cf-connecting-ip': ip },
      ),
    )
    expect(signUp.status).toBe(404)

    const blocked = await view(test, code, undefined, ip)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('900')
    expect((await join(test, code, luis, ip)).status).toBe(429)
    // Another address is someone else.
    expect((await view(test, code, undefined, '198.51.100.21')).status).toBe(200)

    test.clock.now += 15 * 60 * 1000
    expect((await view(test, code, undefined, ip)).status).toBe(200)
  })

  it('never counts what another site makes a browser ask for', async () => {
    const test = await makeTestApp()
    const code = await inviteCode(test, await test.register())
    const ip = '198.51.100.30'
    // A page elsewhere with a dozen <img src="…/api/invites/<made up>">.
    for (let i = 0; i < 12; i++) {
      const res = await test.app.request(`/api/invites/${newInviteCode()}`, {
        headers: { 'cf-connecting-ip': ip, 'sec-fetch-site': 'cross-site' },
      })
      expect(res.status).toBe(403)
    }
    expect((await view(test, code, undefined, ip)).status).toBe(200)
  })
})

describe('errors', () => {
  it('are logged with the route, never with the code of an invitation', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const code = await inviteCode(test, ana)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await test.sql.close()

    const res = await view(test, code)
    expect(res.status).toBe(500)
    expect(logged).toHaveBeenCalled()
    const line = logged.mock.calls.map((call) => call.join(' ')).join('\n')
    expect(line).toContain('GET /api/invites/:code')
    expect(line).not.toContain(code)
  })
})
