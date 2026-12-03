const MAX_STORE_ENTRIES = 10000;
const allStores = [];

/**
 * Creates a bounded in-memory fixed-window rate limiter middleware.
 * Uses lazy pruning and a hard cap to prevent unbounded memory growth.
 *
 * @param {Object} options
 * @param {number} options.windowMs - Window duration in milliseconds
 * @param {number} options.max - Max requests allowed per key within windowMs
 * @param {string} [options.message] - Error message returned on HTTP 429
 * @param {Function} [options.skip] - Optional predicate (req) => boolean to bypass limiting
 */
export function createRateLimiter({
  windowMs,
  max,
  message = 'Too many requests. Please try again later.',
  skip = null,
}) {
  const store = new Map();
  allStores.push(store);

  function pruneExpired(now) {
    for (const [key, entry] of store.entries()) {
      if (now >= entry.resetAt) {
        store.delete(key);
      }
    }
  }

  return function rateLimitMiddleware(req, res, next) {
    if (typeof skip === 'function' && skip(req)) {
      return next();
    }

    const now = Date.now();
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = clientIp;

    let entry = store.get(key);
    if (!entry || now >= entry.resetAt) {
      if (store.size >= MAX_STORE_ENTRIES) {
        pruneExpired(now);
        if (store.size >= MAX_STORE_ENTRIES) {
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) {
            store.delete(oldestKey);
          }
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      store.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.ceil((entry.resetAt - now) / 1000);

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return res.status(429).json({ error: message });
    }

    return next();
  };
}

/**
 * Clears all rate-limit stores (intended for unit/integration tests).
 */
export function clearRateLimitStores() {
  for (const store of allStores) {
    store.clear();
  }
}

function parseEnvPositiveInt(name, fallback) {
  // Never allow staging/test rate-limit overrides to weaken production
  if (process.env.NODE_ENV === 'production') {
    return fallback;
  }
  const val = parseInt(process.env[name] || '', 10);
  return Number.isFinite(val) && val > 0 ? val : fallback;
}

// 1. Strict limiter for OTP & forgot-password OTP endpoints (production default: 15 / 15m)
export const otpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: parseEnvPositiveInt('RATE_LIMIT_OTP_MAX', 15),
  message: 'Too many OTP requests. Please wait a few minutes before trying again.',
});

// 2. Auth limiter for login, registration, and password reset (production default: 30 / 15m)
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: parseEnvPositiveInt('RATE_LIMIT_AUTH_MAX', 30),
  message: 'Too many authentication attempts. Please try again later.',
});

// 3. Write/upload limiter for event creation, tickets, and ambassador requests (production default: 20 / 15m)
export const writeRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: parseEnvPositiveInt('RATE_LIMIT_WRITE_MAX', 20),
  message: 'Too many submission requests. Please slow down and try again.',
});

// 4. General API & event feed limiter (production default: 120 / 1m)
export const apiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: parseEnvPositiveInt('RATE_LIMIT_API_MAX', 120),
  message: 'Too many requests. Please slow down and try again.',
  skip: (req) => req.path === '/' && req.method === 'GET',
});

export default {
  createRateLimiter,
  clearRateLimitStores,
  otpRateLimiter,
  authRateLimiter,
  writeRateLimiter,
  apiRateLimiter,
};
