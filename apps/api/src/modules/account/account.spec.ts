// Real schema, no connection: the client is lazy and every query goes to the recorder below.
jest.mock('@nearbook/db', () => {
  process.env.DATABASE_URL = 'postgres://unused:unused@127.0.0.1:1/unused'
  return jest.requireActual('@nearbook/db')
})
import { Test } from '@nestjs/testing'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import request from 'supertest'
import * as schema from '@nearbook/db'
import { AuthService } from '../auth/auth.service'
import { AccountController } from './account.controller'
import { AccountService } from './account.service'

const name = (table: PgTable) => getTableConfig(table).name

function recorder(user: { id: number } | undefined, session: { id: string } | null = { id: 'sid' }, removed = 1) {
  const deleted: string[] = []
  const reads = [[], user ? [user] : [], session ? [session] : []]
  const tx = {
    execute: jest.fn(async () => []),
    select: () => ({ from: () => ({ where: () => ({ for: async () => reads.shift() }) }) }),
    delete: (table: PgTable) => ({
      where: () => {
        deleted.push(name(table))
        return Object.assign(Promise.resolve([]), { returning: async () => Array.from({ length: removed }, () => ({ id: 7 })) })
      },
    }),
  }
  jest.spyOn(schema.db, 'transaction').mockImplementation(((run: (value: unknown) => unknown) => run(tx)) as never)
  return deleted
}

// Nothing is configured, so no provider is asked.
const service = () => new AccountService({ enqueue: async () => [], runNow: async () => undefined } as never)

describe('AccountService', () => {
  afterEach(() => jest.restoreAllMocks())

  it('deletes from every table that has a user_id, then the user last', async () => {
    const deleted = recorder({ id: 7 })
    await service().deleteAccount('subject', 'sid')
    const owned = (Object.values(schema) as unknown[])
      .filter((value): value is PgTable => value instanceof PgTable)
      .filter((table) => getTableConfig(table).columns.some((column) => column.name === 'user_id'))
      .map(name)
    expect(owned.length).toBeGreaterThan(5)
    expect([...deleted].sort()).toEqual([...owned, 'users'].sort())
    expect(deleted.at(-1)).toBe('users')
    // The production role may not delete here; trying would roll back every deletion.
    expect(deleted).not.toContain('book_acquisition_attempts')
  })

  it('treats an account that is already gone as done and deletes nothing', async () => {
    const deleted = recorder(undefined)
    await expect(service().deleteAccount('subject', 'sid')).resolves.toBeUndefined()
    expect(deleted).toEqual([])
  })

  it('fails, so the transaction rolls back, when the database silently keeps the user row', async () => {
    recorder({ id: 7 }, { id: 'sid' }, 0)
    await expect(service().deleteAccount('subject', 'sid')).rejects.toThrow('account row was not deleted')
  })

  it.each([['revoked or unknown', 'sid'], ['missing', undefined]])('refuses a %s session and deletes nothing', async (_case, sid) => {
    const deleted = recorder({ id: 7 }, null)
    await expect(service().deleteAccount('subject', sid)).rejects.toMatchObject({ status: 401 })
    expect(deleted).toEqual([])
  })
})

describe('DELETE /me', () => {
  it('needs a valid token and targets only its owner', async () => {
    const service = { deleteAccount: jest.fn(async () => undefined) }
    const auth = {
      verifyAccessToken: jest.fn(async (token: string) => (token === 'valid' ? { supabaseUserId: 'owner', email: '', provider: 'kakao', sessionId: 'sid' } : null)),
    }
    const module = await Test.createTestingModule({
      controllers: [AccountController],
      providers: [{ provide: AccountService, useValue: service }, { provide: AuthService, useValue: auth }],
    }).compile()
    const app = module.createNestApplication()
    // Not init(): supertest would open a random port per request, which another program may already answer on.
    await app.listen(0, '127.0.0.1')
    try {
      const http = () => request(app.getHttpServer()).delete('/me?userId=victim')
      await http().expect(401)
      await http().set('Authorization', 'Bearer forged').expect(401)
      // Cookies are never credentials for this API.
      await http().set('Cookie', 'nb_at=valid').expect(401)
      expect(service.deleteAccount).not.toHaveBeenCalled()
      await http().set('Authorization', 'Bearer valid').send({ supabaseUserId: 'victim' }).expect(204)
      expect(service.deleteAccount.mock.calls).toEqual([['owner', 'sid']])
    } finally {
      await app.close()
    }
  })
})
