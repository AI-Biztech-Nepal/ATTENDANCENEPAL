// Ported from admin-web/lib/inactivity.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// Signing out an account that has not been used for a while (the owner's "sessions time out after inactivity"). Plain code with
// no network, so it can be tested on its own: components/InactivityLogout.tsx (website) and AuthContext (phone) read and write
// when the account was last used. Same file in mobile-app/src/lib.

/** How many days an account may go unused before it is signed out. The one number to change. */
export const IDLE_DAYS = 7;

export const IDLE_MESSAGE = `You were signed out because this account was not used for ${IDLE_DAYS} days. Sign in again to continue.`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last moment the account was used: the later of the last use written down on this device and the last sign-in (a new
 * sign-in is a use, whatever an older note says). null when no use was ever written down here: the clock has not started
 * (the first time the updated app opens), and the sign-in time alone is no proof of non-use, since a login lasts for weeks. */
export function lastUsedAt(recorded: number | null, lastSignIn: string | null | undefined): number | null {
  if (typeof recorded !== 'number' || !Number.isFinite(recorded) || recorded <= 0) return null;
  const signedIn = lastSignIn ? Date.parse(lastSignIn) : NaN;
  return Number.isFinite(signedIn) ? Math.max(recorded, signedIn) : recorded;
}

/** True when the account has gone unused for more than IDLE_DAYS. When the last use is not known it is not idle: nobody is
 * signed out on a guess, and a clock set back never counts. */
export const wentIdle = (now: number, last: number | null) => last != null && now - last > IDLE_DAYS * DAY_MS;
