import { describe, expect, it } from 'vitest'
import { type HouseholdSnapshot, householdTag } from '../../shared/household'
import type { AddTasksResponse } from '../../shared/task'
import { hashPassword } from '../auth'
import { Accounts } from '../domain/accounts'
import {
  addMember,
  householdOf,
  insertHousehold,
  insertTask,
  jsonInit,
  makeTestApp,
  only,
  TEST_BCRYPT_COST,
  type TestApp,
} from '../test-helpers'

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

  it('brings the tasks that are not deleted, by number, and none of another household', async () => {
    const { app, register, sql } = await makeTestApp()
    const cookie = await register()
    const householdId = await householdOf(app, cookie)
    await insertTask(sql, householdId, { number: 3, title: 'Tres' })
    await insertTask(sql, householdId, { number: 1, title: 'Uno' })
    await insertTask(sql, householdId, {
      number: 2,
      title: 'Dos',
      deletedAt: '2026-12-06T10:00:00Z',
    })
    await insertTask(sql, householdId, {
      number: 4,
      title: 'Cuatro',
      doneAt: '2026-12-05T10:00:00Z',
    })
    await insertTask(sql, await insertHousehold(sql), { number: 1, title: 'Ajeno' })
    const res = await app.request('/api/household', { headers: { cookie } })
    const body = (await res.json()) as HouseholdSnapshot
    expect(body.tasks.map((task) => [task.number, task.title, task.doneAt])).toEqual([
      [1, 'Uno', null],
      [3, 'Tres', null],
      [4, 'Cuatro', '2026-12-05T10:00:00.000Z'],
    ])
  })

  it('names who wrote each task down and who did it, and nobody once that account is gone', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const luis = await addMember(test, await householdOf(test.app, ana))
    const call = (cookie: string, method: string, path: string, body?: unknown) =>
      test.app.request(`/api${path}`, jsonInit(method, body, { cookie }))
    const added = (await (
      await call(luis, 'POST', '/tasks', {
        tasks: [{ title: 'Sacar el pasaporte' }, { title: 'Vender el carro' }],
      })
    ).json()) as AddTasksResponse
    const [pasaporte, carro] = added.results.map((result) => result.task.id)
    await call(ana, 'PATCH', `/tasks/${pasaporte}`, { done: true })
    await call(luis, 'PATCH', `/tasks/${carro}`, { done: true })
    const people = async () => {
      const res = await test.app.request('/api/household', { headers: { cookie: ana } })
      const body = (await res.json()) as HouseholdSnapshot
      return body.tasks.map((task) => [
        task.title,
        task.createdBy,
        task.doneBy,
        task.doneAt !== null,
      ])
    }
    expect(await people()).toEqual([
      ['Sacar el pasaporte', 'Luis', 'Ana', true],
      ['Vender el carro', 'Luis', 'Luis', true],
    ])

    // The owner deletes Luis's account (README recipe): what he did stays, without his name.
    await test.sql.query('DELETE FROM users WHERE email = $1', ['luis@example.com'])
    expect(await people()).toEqual([
      ['Sacar el pasaporte', null, 'Ana', true],
      ['Vender el carro', null, null, true],
    ])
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

describe('PATCH /api/household', () => {
  const patch = (test: { app: TestApp['app'] }, cookie: string, body: unknown) =>
    test.app.request('/api/household', jsonInit('PATCH', body, { cookie }))
  const snapshot = async (test: { app: TestApp['app'] }, cookie: string) =>
    (await (await test.app.request('/api/household', { headers: { cookie } })).json()) as Snapshot

  it('changes what comes, raises the revision once, and every member sees it', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const luis = await addMember(test, await householdOf(test.app, ana))
    const before = (await snapshot(test, ana)).revision
    const res = await patch(test, ana, {
      name: '  De acá   a allá ',
      timezone: 'europe/madrid',
      moveDate: '2027-03-01',
      context: '  Vamos los dos, con los perros.\r\nEl contrato vence en febrero.  ',
    })
    expect(res.status).toBe(200)
    const household = {
      id: expect.any(String),
      name: 'De acá a allá',
      timezone: 'Europe/Madrid',
      moveDate: '2027-03-01',
      context: 'Vamos los dos, con los perros.\nEl contrato vence en febrero.',
    }
    expect(await res.json()).toEqual({ revision: before + 1, household })
    expect(await snapshot(test, luis)).toMatchObject({ revision: before + 1, household })
  })

  it('leaves the rest as it was, and null takes the date away', async () => {
    const test = await makeTestApp()
    const cookie = await test.register()
    await patch(test, cookie, { moveDate: '2027-03-01', context: 'Algo' })
    const res = await patch(test, cookie, { moveDate: null })
    expect(await res.json()).toMatchObject({
      household: { name: 'Nuestra mudanza', moveDate: null, context: 'Algo' },
    })
  })

  it('changes nothing, not even the revision, when it is all the same', async () => {
    const test = await makeTestApp()
    const cookie = await test.register()
    const { revision, household } = await snapshot(test, cookie)
    const same = [
      {},
      { name: 'Nuestra mudanza' },
      { timezone: household.timezone },
      { moveDate: null },
    ]
    for (const body of same) {
      const res = await patch(test, cookie, body)
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ revision })
    }
  })

  it('keeps up to 4000 characters of «Sobre la mudanza»', async () => {
    const test = await makeTestApp()
    const cookie = await test.register()
    const context = `${'ñ'.repeat(3998)}🐕🐕`
    const res = await patch(test, cookie, { context })
    expect(res.status).toBe(200)
    expect((await snapshot(test, cookie)).household.context).toBe(context)
  })

  it.each([
    [{ name: '   ' }, 'Escribe un nombre para el hogar.'],
    [{ name: 'a'.repeat(61) }, 'El nombre puede tener como mucho 60 caracteres.'],
    [{ name: 42 }, expect.any(String)],
    [{ timezone: 'Mars/Olympus' }, 'Esa zona horaria no existe.'],
    [{ moveDate: '2027-02-30' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
    [{ context: 'a'.repeat(4001) }, '«Sobre la mudanza» puede tener como mucho 4000 caracteres.'],
    [{ context: 'a\u0000' }, 'El texto lleva un carácter que no se puede guardar.'],
  ])('answers 400 for %j, and changes nothing', async (body, message) => {
    const test = await makeTestApp()
    const cookie = await test.register()
    const before = await snapshot(test, cookie)
    const res = await patch(test, cookie, body)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: message, code: 'bad_request' })
    expect(await snapshot(test, cookie)).toEqual(before)
  })

  it('answers 400 when the body is not JSON', async () => {
    const test = await makeTestApp()
    const cookie = await test.register()
    const res = await test.app.request('/api/household', {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: 'nombre',
    })
    expect(res.status).toBe(400)
  })

  it('needs a session, and only ever changes the household of whoever calls', async () => {
    const test = await makeTestApp()
    const ana = await test.register()
    const marta = await test.register({ email: 'marta@example.com', name: 'Marta' })
    expect((await patch(test, '', { name: 'Otro' })).status).toBe(401)
    await patch(test, marta, { name: 'La de Marta', id: await householdOf(test.app, ana) })
    expect((await snapshot(test, ana)).household.name).toBe('Nuestra mudanza')
    expect((await snapshot(test, marta)).household.name).toBe('La de Marta')
  })
})
