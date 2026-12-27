import type { Context, MiddlewareHandler } from 'hono'
import { getCookie } from 'hono/cookie'
import { eq } from 'drizzle-orm'
import { db, users, authCredentials } from '../lib/db.ts'
import { verifyToken, AUTH_COOKIE } from '../lib/auth.ts'

export type AppEnv = { Variables: { userId: string; userRole: 'user' | 'admin' } }

interface CurrentUser { userId: string; role: 'user' | 'admin'; mustChangePassword: boolean }

/** The user behind the request's cookie, or null when it is missing, invalid or revoked. */
export async function currentUser(c: Context): Promise<CurrentUser | null> {
  const token = getCookie(c, AUTH_COOKIE)
  if (!token) return null
  const claims = await verifyToken(token).catch(() => null)
  if (!claims) return null

  // Role, revocation and the temporary-password flag come from the database, never from the
  // token: a deleted or demoted user must lose access on their next request, not when the token
  // expires. (Users seeded without a credentials row have nothing to change.)
  const user = await db.select({
    role: users.role,
    tokenVersion: users.tokenVersion,
    mustChangePassword: authCredentials.mustChangePassword,
  })
    .from(users)
    .leftJoin(authCredentials, eq(authCredentials.userId, users.id))
    .where(eq(users.id, claims.userId)).get()
  if (!user || user.tokenVersion !== claims.tokenVersion) return null
  return { userId: claims.userId, role: user.role, mustChangePassword: user.mustChangePassword === true }
}

/** While a temporary password is in force, only reading the session and replacing it are allowed.
 *  The client shows a change-password screen; enforcing it here stops direct API use. */
const passwordChangeAllowed = (path: string): boolean =>
  path.endsWith('/auth/me') || path.endsWith('/users/password')

export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await currentUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  if (user.mustChangePassword && !passwordChangeAllowed(c.req.path)) {
    return c.json({
      error: 'You must change your temporary password before continuing',
      code: 'password_change_required',
    }, 403)
  }
  c.set('userId', user.userId)
  c.set('userRole', user.role)
  await next()
}

export const adminMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('userRole') !== 'admin') return c.json({ error: 'Forbidden' }, 403)
  await next()
}
