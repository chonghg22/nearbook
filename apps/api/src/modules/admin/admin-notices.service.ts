import { Injectable, NotFoundException } from '@nestjs/common'
import { and, count, db, desc, eq, ilike, notices } from '@nearbook/db'
import { AdminListNoticesDto } from './dto/admin-list-notices.dto'
import { CreateAdminNoticeDto } from './dto/create-admin-notice.dto'
import { UpdateAdminNoticeDto } from './dto/update-admin-notice.dto'

type NoticeDates = Pick<typeof notices.$inferSelect, 'isPublished' | 'publishedAt' | 'createdAt'>

/**
 * 게시일은 처음 게시한 날이다. 게시 중에 고치거나 숨겼다가 다시 게시해도 바뀌지 않는다.
 * 한 번도 게시하지 않은 초안은 publishedAt이 createdAt과 같다. 만들자마자 게시한 공지도 같으므로,
 * 숨길 때 1ms를 더해 초안과 구분한다.
 */
function publishedAtAfter(notice: NoticeDates, isPublished: boolean, now: Date): Date {
  const { publishedAt, createdAt } = notice
  if (isPublished === notice.isPublished || publishedAt.getTime() !== createdAt.getTime()) return publishedAt
  return isPublished ? now : new Date(publishedAt.getTime() + 1)
}

@Injectable()
export class AdminNoticesService {
  async list(query: AdminListNoticesDto) {
    const page = query.page ?? 1
    const pageSize = query.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const conditions = []

    if (query.category) conditions.push(eq(notices.category, query.category))
    if (query.isPublished !== undefined) conditions.push(eq(notices.isPublished, query.isPublished))
    if (query.q?.trim()) conditions.push(ilike(notices.title, `%${query.q.trim()}%`))

    const where = conditions.length ? and(...conditions) : undefined
    const [items, [{ total }]] = await Promise.all([
      db
        .select({
          id: notices.id,
          title: notices.title,
          category: notices.category,
          isPinned: notices.isPinned,
          isPublished: notices.isPublished,
          publishedAt: notices.publishedAt,
          updatedAt: notices.updatedAt,
        })
        .from(notices)
        .where(where)
        .orderBy(desc(notices.isPinned), desc(notices.publishedAt), desc(notices.id))
        .limit(pageSize)
        .offset(offset),
      db.select({ total: count() }).from(notices).where(where),
    ])

    return { data: items, meta: { total, page, pageSize } }
  }

  async getById(id: number) {
    const [row] = await db.select().from(notices).where(eq(notices.id, id)).limit(1)
    if (!row) throw new NotFoundException('Notice not found')
    return { data: row }
  }

  async create(dto: CreateAdminNoticeDto) {
    const now = new Date()
    const [row] = await db
      .insert(notices)
      .values({
        title: dto.title,
        content: dto.content,
        category: dto.category ?? 'general',
        isPinned: dto.isPinned ?? false,
        isPublished: dto.isPublished ?? true,
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning()

    return { data: row }
  }

  async update(id: number, dto: UpdateAdminNoticeDto) {
    const now = new Date()
    const { data: current } = await this.getById(id)
    const [row] = await db
      .update(notices)
      .set({
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.content !== undefined && { content: dto.content }),
        ...(dto.category !== undefined && { category: dto.category }),
        ...(dto.isPinned !== undefined && { isPinned: dto.isPinned }),
        ...(dto.isPublished !== undefined && {
          isPublished: dto.isPublished,
          publishedAt: publishedAtAfter(current, dto.isPublished, now),
        }),
        updatedAt: now,
      })
      .where(eq(notices.id, id))
      .returning()

    if (!row) throw new NotFoundException('Notice not found')
    return { data: row }
  }

  async setPublish(id: number, isPublished: boolean) {
    return this.update(id, { isPublished })
  }
}
