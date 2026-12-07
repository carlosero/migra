import type { Context, MiddlewareHandler } from 'hono'

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

/** Security headers for every response (see ARCHITECTURE.md › Seguridad). */
export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    c.header('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Frame-Options', 'DENY')
    c.header('X-Robots-Tag', 'noindex, nofollow')
    untouchedHtml(c)
  }
}

/**
 * Pages leave exactly as they are: with `no-transform`, Cloudflare adds
 * nothing to them (its analytics beacon, which the CSP would block with an
 * error in the console). Only HTML: on the rest it would also stop
 * Cloudflare's compression, and the server does not compress.
 */
function untouchedHtml(c: Context): void {
  if (!/^text\/html\b/i.test(c.res.headers.get('Content-Type') ?? '')) return
  const cacheControl = c.res.headers.get('Cache-Control')
  if (cacheControl && /\bno-transform\b/i.test(cacheControl)) return
  c.header('Cache-Control', cacheControl ? `${cacheControl}, no-transform` : 'no-transform')
}

export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n'
