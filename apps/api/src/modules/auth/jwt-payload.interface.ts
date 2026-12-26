export interface AuthUser {
  supabaseUserId: string
  email: string
  provider: string
  nickname?: string
  /** auth_sessions.id. Absent for tokens of the previous Supabase login. */
  sessionId?: string
}
