import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NotificationsService } from './notifications.service'

// Real query builder over a recording transport: no database is used.
jest.mock('@nearbook/db', () => {
  process.env.DATABASE_URL ??= 'postgres://127.0.0.1:1/unused'
  const actual = jest.requireActual('@nearbook/db')
  const { drizzle } = jest.requireActual('drizzle-orm/pg-proxy')
  const state = { queries: [] as { sql: string; params: unknown[] }[], known: true }
  const db = drizzle(async (sql: string, params: unknown[]) => {
    state.queries.push({ sql, params })
    return { rows: state.known ? [[7]] : [] }
  })
  return { ...actual, db, state }
})
const { state } = jest.requireMock('@nearbook/db')

const service = new NotificationsService({} as never, new ConfigService({ WISHLIST_DIGEST_CRON_SECRET: 'fixture' }))
beforeEach(() => Object.assign(state, { queries: [], known: true }))

it('unsubscribe turns mail off for the owner of the token only', async () => {
  await expect(service.unsubscribeByToken(' token-1 ')).resolves.toEqual({ message: '알림이 꺼졌어요' })
  expect(state.queries).toHaveLength(1)
  expect(state.queries[0].sql).toMatch(/^update "nearbook"\."notification_preferences" set "email_on_available" = \$1.* where "notification_preferences"\."unsubscribe_token" = \$3/)
  expect(state.queries[0].params).toEqual([false, expect.any(String), 'token-1'])
})

it('downgrade switches the owner of the token to Monday mail and keeps mail on', async () => {
  await service.downgradeToWeekly('token-1')
  expect(state.queries[0].params).toEqual(['weekly', 1, expect.any(String), 'token-1'])
  expect(state.queries[0].sql).not.toContain('email_on_available')
})

it.each(['unsubscribeByToken', 'downgradeToWeekly'] as const)('%s refuses an empty or unknown token', async (method) => {
  await expect(service[method]('  ')).rejects.toBeInstanceOf(BadRequestException)
  await expect(service[method](undefined as never)).rejects.toBeInstanceOf(BadRequestException)
  expect(state.queries).toEqual([])
  state.known = false
  await expect(service[method]('nobody')).rejects.toBeInstanceOf(NotFoundException)
})

it('manual run needs the configured secret, and stays closed when none is set', async () => {
  await expect(service.authorizeManualRun('fixture')).resolves.toBeUndefined()
  await expect(service.authorizeManualRun('wrong')).rejects.toBeInstanceOf(ForbiddenException)
  const unset = new NotificationsService({} as never, new ConfigService({}))
  await expect(unset.authorizeManualRun(undefined)).rejects.toBeInstanceOf(ForbiddenException)
})
