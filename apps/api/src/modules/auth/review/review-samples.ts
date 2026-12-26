import { and, bookCache, db, eq, homeCurations, libraries, libraryCards, sql, wishlists } from '@nearbook/db'
import { lockUser } from '../../../common/lock-user'

const SAMPLE_BOOKS = 3

/**
 * Example rows for the reviewer, added only to a list that is empty. Everything comes from rows we already
 * store (books shown on the home page, the library directory), so this never calls an outside service.
 */
export async function addReviewSamples(supabaseUserId: string) {
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, supabaseUserId)
    // Deleted between sign-in and here: leave it deleted. The next sign-in starts over.
    if (!user) return

    const [saved] = await tx.select({ id: wishlists.id }).from(wishlists).where(eq(wishlists.userId, user.id)).limit(1)
    if (!saved) {
      const books = await tx
        .select({ isbn: bookCache.isbn })
        .from(homeCurations)
        .innerJoin(bookCache, eq(homeCurations.isbn, bookCache.isbn))
        .where(and(eq(homeCurations.section, 'loan_item_books'), sql`${bookCache.coverUrl} <> ''`))
        .groupBy(bookCache.isbn)
        .orderBy(sql`max(${homeCurations.fetchedAt}) DESC, min(${homeCurations.rank})`)
        .limit(SAMPLE_BOOKS)
      if (books.length) await tx.insert(wishlists).values(books.map(({ isbn }) => ({ userId: user.id, isbn })))
    }

    // One card is the limit of the free plan every account has.
    const [card] = await tx.select({ id: libraryCards.id }).from(libraryCards).where(eq(libraryCards.userId, user.id)).limit(1)
    if (!card) {
      const [library] = await tx
        .select({ id: libraries.id })
        .from(libraries)
        .orderBy(sql`${libraries.name} = '서울도서관' DESC, ${libraries.region} LIKE '서울%' DESC, ${libraries.id}`)
        .limit(1)
      if (library) await tx.insert(libraryCards).values({ userId: user.id, libraryId: library.id, isDefault: true })
    }
  })
}
