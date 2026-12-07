import { describe, expect, it } from 'vitest'
import { householdTag } from '../../shared/household'
import { hashPassword } from '../auth'
import { Accounts } from '../domain/accounts'
import { insertHousehold, jsonInit, makeTestApp, only, TEST_BCRYPT_COST } from '../test-helpers'

interface Snapshot {
  revision: number
  household: {
    id: string
    name: string
    moveDate: string | null
    context: string
    timezone: string
  }
  members: { id: string; name: string }[]
  tasks: unknown[]
}

describe('GET /api/household', () => {
  it('answers 401 without a session', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/household')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Necesitas entrar de nuevo.', code: 'unauthorized' })
  })

  it('gives the household of the account, with its ETag and never cached', async () => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const res = await app.request('/api/household', { headers: { cookie } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as Snapshot
    expect(body).toEqual({
      revision: 0,
      household: {
        id: expect.any(String),
        name: 'Nuestra mudanza',
        moveDate: null,
        context: '',
        timezone: 'Europe/Madrid',
      },
      members: [{ id: expect.any(String), name: 'Ana' }],
      tasks: [],
    })
    expect(res.headers.get('etag')).toBe(householdTag(body.household.id, 0))
  })

  it('answers 304 when the device already has this revision, and 200 once it changes', async () => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const first = await app.request('/api/household', { headers: { cookie } })
    const tag = first.headers.get('etag') ?? ''

    const same = await app.request('/api/household', { headers: { cookie, 'if-none-match': tag } })
    expect(same.status).toBe(304)
    expect(same.headers.get('etag')).toBe(tag)
    expect(await same.text()).toBe('')

    await app.request('/api/me', jsonInit('PATCH', { name: 'Ana María' }, { cookie }))
    const changed = await app.request('/api/household', {
      headers: { cookie, 'if-none-match': tag },
    })
    expect(changed.status).toBe(200)
    expect(changed.headers.get('etag')).not.toBe(tag)
    expect(((await changed.json()) as Snapshot).revision).toBe(1)
  })

  it('shows each account only its own household', async () => {
    const { app, register } = await makeTestApp()
    const ana = await register()
    const luis = await register({ email: 'luis@example.com', name: 'Luis' })
    const ofAna = (await (
      await app.request('/api/household', { headers: { cookie: ana } })
    ).json()) as Snapshot
    const ofLuis = (await (
      await app.request('/api/household', { headers: { cookie: luis } })
    ).json()) as Snapshot
    expect(ofAna.household.id).not.toBe(ofLuis.household.id)
    expect(ofAna.members.map((m) => m.name)).toEqual(['Ana'])
    expect(ofLuis.members.map((m) => m.name)).toEqual(['Luis'])
  })

  it('lists the members in order of arrival', async () => {
    const { app, register, sql, clock } = await makeTestApp()
    const cookie = await register()
    const session = (await (
      await app.request('/api/auth/session', { headers: { cookie } })
    ).json()) as {
      user: { householdId: string }
    }
    clock.now += 1000
    const accounts = new Accounts(sql, () => clock.now)
    await accounts.createInHousehold(
      {
        name: 'Luis',
        email: 'luis@example.com',
        passwordHash: await hashPassword('la-de-luis-123', TEST_BCRYPT_COST),
      },
      session.user.householdId,
    )
    const res = await app.request('/api/household', { headers: { cookie } })
    const body = (await res.json()) as Snapshot
    expect(body.members.map((m) => m.name)).toEqual(['Ana', 'Luis'])
    // Someone arriving is a change of the household.
    expect(body.revision).toBe(1)
  })

  it('never takes the copy of the old household for the new one', async () => {
    const { app, register, sql } = await makeTestApp()
    const cookie = await register()
    const before = await app.request('/api/household', { headers: { cookie } })
    const oldTag = before.headers.get('etag') ?? ''
    // The owner moves Ana to a new household (README recipe): same revision, 0.
    const elsewhere = await insertHousehold(sql, { name: 'Otra casa' })
    await sql.query('UPDATE users SET household_id = $1', [elsewhere])
    const after = await app.request('/api/household', {
      headers: { cookie, 'if-none-match': oldTag },
    })
    expect(after.status).toBe(200)
    expect(((await after.json()) as Snapshot).household).toMatchObject({
      id: elsewhere,
      name: 'Otra casa',
    })
  })
})

describe('PATCH /api/me', () => {
  it('renames the account and raises the revision of its household', async () => {
    const { app, register, sql } = await makeTestApp()
    const cookie = await register()
    const res = await app.request(
      '/api/me',
      jsonInit('PATCH', { name: '  Ana   María ' }, { cookie }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      revision: 1,
      user: {
        id: expect.any(String),
        email: 'ana@example.com',
        name: 'Ana María',
        householdId: expect.any(String),
      },
    })
    const row = only(await sql.query<{ name: string }>('SELECT name FROM users'))
    expect(row.name).toBe('Ana María')
  })

  it('changes nothing when the name is the same', async () => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const res = await app.request('/api/me', jsonInit('PATCH', { name: 'Ana' }, { cookie }))
    expect(await res.json()).toMatchObject({ revision: 0, user: { name: 'Ana' } })
  })

  it.each([
    ['an empty name', { name: '   ' }, 'Escribe tu nombre.'],
    ['a long name', { name: 'a'.repeat(41) }, 'El nombre puede tener como mucho 40 caracteres.'],
    ['no name', {}, 'Escribe tu nombre.'],
    ['a name with NUL', { name: 'Ana\u0000' }, 'El nombre tiene caracteres que no valen.'],
  ])('answers 400 for %s', async (_, body, message) => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const res = await app.request('/api/me', jsonInit('PATCH', body, { cookie }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: message, code: 'bad_request', details: [message] })
  })

  it('needs a session', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/me', jsonInit('PATCH', { name: 'Ana' }))
    expect(res.status).toBe(401)
  })
})
