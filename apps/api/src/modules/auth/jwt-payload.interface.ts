export interface AuthUser {
  supabaseUserId: string
  email: string
  provider: string
  nickname?: string
  /** Verified by the previous Supabase login; only these may still create a local row. */
  legacy?: true
}
