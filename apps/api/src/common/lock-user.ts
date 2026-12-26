import { db, users, eq } from '@nearbook/db'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Serialize personal mutations on the user row. Never creates it: a missing row is a deleted account. */
export async function lockUser(tx: Transaction, supabaseUserId: string) {
  const [user] = await tx
    .select()
    .from(users)
    .where(eq(users.supabaseUserId, supabaseUserId))
    .for('update')
  return user
}
