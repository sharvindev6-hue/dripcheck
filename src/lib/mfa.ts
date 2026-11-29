// TOTP assurance helpers.
//
// Supabase reports two levels for a session: the level it currently has
// (`aal1` for a magic link alone, `aal2` after a verified second factor) and
// the level the account could reach (`aal2` when a verified factor exists).
// The gap between them is the step-up requirement. This module is imported by
// middleware, so it must stay dependency-free and runtime-neutral.

export interface AssuranceLevels {
  currentLevel: string | null
  nextLevel: string | null
}

/**
 * True only when the account has a verified factor the current session has not
 * satisfied. A user with no factor is never prompted: `nextLevel` stays aal1.
 */
export function requiresStepUp(assurance: AssuranceLevels | null | undefined): boolean {
  if (!assurance) return false
  return assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2'
}

/** Strip the spaces authenticator apps insert; keep only the six digits. */
export function normalizeTotpCode(input: string): string {
  return input.replace(/\s+/g, '')
}

/** A TOTP code is exactly six digits. Never forward an arbitrary string. */
export function isValidTotpCode(code: string): boolean {
  return /^\d{6}$/.test(code)
}
