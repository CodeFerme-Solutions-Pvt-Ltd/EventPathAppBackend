# EventPath-Backend-v2 – Load Testing & Performance Profiling Guide

## Safety Rules
1. **Never run high-volume load tests against the live production database or production WhatsApp/OTP endpoints.**
2. **Never write test uploads into the production `eventpath-images` bucket.**
3. **Monitor CPU burst credits** (`CPUCreditBalance`) and stop immediately if CPU credits approach 0, `5xx > 1%`, or PM2 restarts occur.

---

## 1. Rate-Limit Policy
Production defaults in `src/middlewares/rateLimitMiddleware.js` (always enforced when `NODE_ENV=production`):
- `RATE_LIMIT_OTP_MAX`: `15` / 15m
- `RATE_LIMIT_AUTH_MAX`: `30` / 15m
- `RATE_LIMIT_WRITE_MAX`: `20` / 15m
- `RATE_LIMIT_API_MAX`: `120` / 1m

In non-production (`NODE_ENV=development` or `NODE_ENV=test`), `RATE_LIMIT_*_MAX` env vars can be temporarily overridden for local throughput benchmarking.

---

## 2. Running the Node.js Load Runner
`run-load-test.mjs` separates **Total RPS** from **Successful (2xx) RPS**, records `2xx`-only `p50/p90/p95/p99` latencies, uses `THINK_TIME_MS` (default `250ms`), and follows `pagination.nextCursor` automatically.

### Local In-Process Verification (Mocked DB, Zero Network)
```bash
NODE_ENV=test node load-tests/run-load-test.mjs --local-harness
```

### Controlled HTTP Load Run (Against a Non-Production Target URL)
```bash
BASE_URL="http://127.0.0.1:5000" \
AUTH_TOKEN="<test-jwt-token>" \
USER_ID="<test-user-id>" \
SCENARIO="mixed" \
THINK_TIME_MS="250" \
STAGES="1:120,5:300,10:300,20:300" \
node load-tests/run-load-test.mjs
```

### Available `SCENARIO` Values
- `mixed`: All read/feed endpoints (`/api/events/*`, `/api/ambassadors`, `/api/hiring-alerts`, `/api/stars`, `/api/my/profile`, `/api/app-data`, `/`)
- `events`: Only `/api/events/*` endpoints
- `ambassadors`: `/api/ambassadors` (list + search + cursor)
- `hiring`: `/api/hiring-alerts` (list + search + cursor)
- `stars`: `/api/stars`
- `profile`: `/api/my/profile` + `/api/app-data`
- `rate-limit`: Single-IP burst against `/api/events/all` to verify `429` + `Retry-After`

---

## 3. Production Server Monitoring Commands (On Lightsail Ubuntu)
- **PM2 status & memory/CPU:** `pm2 monit` and `pm2 describe eventpath-backend`
- **Linux CPU & memory:** `vmstat 5` and `free -m`
- **PostgreSQL active/idle/waiting:**
  ```sql
  SHOW max_connections;
  SELECT state, wait_event_type, COUNT(*) FROM pg_stat_activity WHERE datname = 'eventpath' GROUP BY state, wait_event_type;
  ```
- **Nginx errors:** `tail -f /var/log/nginx/error.log`
