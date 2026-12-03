import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:5000').replace(/\/+$/, '');
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';
const USER_ID = process.env.USER_ID || '';
const SCENARIO = process.env.SCENARIO || 'mixed';
const DURATION_SEC = parseInt(process.env.DURATION_SEC || '30', 10);
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '5', 10);
const THINK_TIME_MS = parseInt(process.env.THINK_TIME_MS || '250', 10);
const FOLLOW_CURSOR = process.env.FOLLOW_CURSOR !== 'false';
const REQUEST_TIMEOUT_MS = parseInt(process.env.REQUEST_TIMEOUT_MS || '15000', 10);
const STAGES_RAW = process.env.STAGES || '';
const LOCAL_HARNESS = process.argv.includes('--local-harness');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeLatencies(list) {
  if (list.length === 0) {
    return { avg: 0, p50: 0, p90: 0, p95: 0, p99: 0 };
  }
  const sorted = [...list].sort((a, b) => a - b);
  const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return {
    avg: Number(avg.toFixed(2)),
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p90: Number(percentile(sorted, 90).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
  };
}

function buildScenarioRequests() {
  const qsUser = USER_ID ? `?userId=${encodeURIComponent(USER_ID)}` : '';
  const all = [
    { name: 'health', method: 'GET', path: '/', auth: false, paginated: false },
    { name: 'events_all', method: 'GET', path: '/api/events/all?limit=20', auth: true, paginated: true },
    { name: 'events_approved', method: 'GET', path: '/api/events/approved?limit=20', auth: true, paginated: true },
    { name: 'events_lane', method: 'GET', path: `/api/events/lane${qsUser ? `${qsUser}&limit=20` : '?limit=20'}`, auth: true, paginated: true },
    { name: 'events_pool', method: 'GET', path: `/api/events/pool${qsUser ? `${qsUser}&limit=20` : '?limit=20'}`, auth: true, paginated: true },
    { name: 'events_preferences', method: 'GET', path: `/api/events/preferences${qsUser ? `${qsUser}&limit=20` : '?limit=20'}`, auth: true, paginated: true },
    { name: 'events_my', method: 'GET', path: '/api/events/my/events?limit=20', auth: true, paginated: true },
    { name: 'ambassadors', method: 'GET', path: '/api/ambassadors?limit=20', auth: true, paginated: true },
    { name: 'ambassadors_search', method: 'GET', path: '/api/ambassadors?limit=20&search=a', auth: true, paginated: true },
    { name: 'hiring_alerts', method: 'GET', path: '/api/hiring-alerts?limit=20', auth: true, paginated: true },
    { name: 'hiring_search', method: 'GET', path: '/api/hiring-alerts?limit=20&search=a', auth: true, paginated: true },
    { name: 'stars', method: 'GET', path: '/api/stars', auth: true, paginated: false },
    { name: 'profile', method: 'GET', path: '/api/my/profile', auth: true, paginated: false },
    { name: 'app_data', method: 'GET', path: '/api/app-data', auth: false, paginated: false },
  ];

  if (SCENARIO === 'events') return all.filter((r) => r.name.startsWith('events_'));
  if (SCENARIO === 'ambassadors') return all.filter((r) => r.name.startsWith('ambassadors'));
  if (SCENARIO === 'hiring') return all.filter((r) => r.name.startsWith('hiring'));
  if (SCENARIO === 'stars') return all.filter((r) => r.name === 'stars');
  if (SCENARIO === 'profile') return all.filter((r) => r.name === 'profile' || r.name === 'app_data');
  if (SCENARIO === 'rate-limit') return [{ name: 'events_all', method: 'GET', path: '/api/events/all?limit=20', auth: true, paginated: false }];
  return all;
}

async function createLocalHarnessInvoker() {
  const { EventEmitter } = await import('node:events');
  const { createRequire } = await import('node:module');
  const require = createRequire(join(__dirname, '../package.json'));
  const jwt = require('jsonwebtoken');
  const pg = require('pg');
  const { default: app } = await import('file:///' + join(__dirname, '../src/app.js').replace(/\\/g, '/'));
  const { config } = await import('file:///' + join(__dirname, '../src/config/envConfig.js').replace(/\\/g, '/'));

  const mockEventRow = {
    event_id: 'evt_bench_1',
    event_name: 'Benchmark Event',
    description: 'Load test event',
    organized_by: 'CodeFerme',
    mode_of_event: 'offline',
    website_url: '',
    created_by: 'u_bench',
    creator_role: 'user',
    status: 'approved',
    created_at: new Date('2026-01-15T10:00:00.000Z').toISOString(),
    updated_at: new Date('2026-01-15T10:00:00.000Z').toISOString(),
    start_date: '2026-02-01',
    end_date: '2026-02-02',
    start_time: '09:00',
    end_time: '17:00',
    no_of_days: 1,
    is_custom_dates: false,
    event_dates: [],
    event_timings: [],
    venue_name: 'Chennai Hall',
    address: 'Chennai',
    maps_url: '',
    location_preferences: { selectedDistricts: ['Chennai'] },
    registration: { hasRegistration: false },
    preferences: { categories: ['Technology'], 'Technical Events': ['Hackathon'] },
    categories: ['Technology'],
    skills: [],
    event_types: ['Hackathon'],
    interest_areas: [],
    image_link: 'events/evt_bench_1.jpg',
    image_links: ['events/evt_bench_1.jpg'],
    contacts: [],
    additional_details: [],
  };

  pg.Pool.prototype.query = async (sql) => {
    if (sql.includes('FROM users u')) {
      return {
        rows: [{
          docId: 'u_bench',
          userId: 'u_bench',
          username: 'bench',
          email: 'bench@example.com',
          mobileNumber: '+919999999999',
          role: 'user',
          preferences: { categories: ['Technology'], 'Technical Events': ['Hackathon'] },
          locationPreferences: { selectedDistricts: ['Chennai'] },
        }],
      };
    }
    if (sql.includes('FROM events e')) return { rows: Array.from({ length: 20 }, (_, i) => ({ ...mockEventRow, event_id: `evt_${i}` })) };
    return { rows: [] };
  };

  const token = jwt.sign({ userId: 'u_bench', docId: 'u_bench', role: 'user' }, config.jwtSecret);

  return async function invoke(reqDef, reqPath, workerId) {
    return new Promise((resolve) => {
      const req = new EventEmitter();
      req.method = reqDef.method;
      req.url = reqPath;
      req.originalUrl = reqPath;
      req.headers = reqDef.auth ? { authorization: `Bearer ${token}` } : {};
      const ip = SCENARIO === 'rate-limit' ? '10.99.0.1' : `10.99.${Math.floor(workerId / 250) % 250}.${(workerId % 250) + 1}`;
      req.ip = ip;
      req.socket = { remoteAddress: ip };
      req.connection = { remoteAddress: ip };

      const chunks = [];
      const res = new EventEmitter();
      res.statusCode = 200;
      const hdrs = {};
      res.setHeader = (k, v) => { hdrs[k.toLowerCase()] = v; };
      res.getHeader = (k) => hdrs[k.toLowerCase()];
      res.removeHeader = (k) => { delete hdrs[k.toLowerCase()]; };
      res.writeHead = (code) => { res.statusCode = code; };
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (p) => { res.end(JSON.stringify(p)); return res; };
      res.send = (p) => { res.end(typeof p === 'string' ? p : JSON.stringify(p)); return res; };
      res.write = (c) => { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); };
      res.end = (c) => {
        if (c) res.write(c);
        let parsed = null;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, json: parsed });
      };

      app.handle(req, res, () => resolve({ status: 500, json: null }));
    });
  };
}

async function runStage({ concurrency, durationSec, requests, localInvoker }) {
  const allLatencies = [];
  const successLatencies = [];
  let total = 0;
  let success2xx = 0;
  let redirect3xx = 0;
  let errors4xx = 0;
  let rateLimited429 = 0;
  let errors5xx = 0;
  let timeouts = 0;
  let networkErrors = 0;

  const loopMonitor = monitorEventLoopDelay({ resolution: 10 });
  loopMonitor.enable();

  const startTime = performance.now();
  const endTime = startTime + durationSec * 1000;

  async function worker(workerId) {
    let idx = workerId;
    const workerCursors = new Map();

    while (performance.now() < endTime) {
      const reqDef = requests[idx % requests.length];
      idx += concurrency;

      let targetPath = reqDef.path;
      if (FOLLOW_CURSOR && reqDef.paginated && workerCursors.has(reqDef.name)) {
        const cur = workerCursors.get(reqDef.name);
        const sep = targetPath.includes('?') ? '&' : '?';
        targetPath = `${targetPath}${sep}cursor=${encodeURIComponent(cur)}`;
      }

      const t0 = performance.now();
      total += 1;

      try {
        let status;
        let jsonBody = null;

        if (localInvoker) {
          const r = await localInvoker(reqDef, targetPath, workerId);
          status = r.status;
          jsonBody = r.json;
        } else {
          const headers = {};
          if (reqDef.auth && AUTH_TOKEN) {
            headers.Authorization = `Bearer ${AUTH_TOKEN}`;
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
          try {
            const resp = await fetch(`${BASE_URL}${targetPath}`, {
              method: reqDef.method,
              headers,
              signal: controller.signal,
            });
            status = resp.status;
            const text = await resp.text();
            if (FOLLOW_CURSOR && reqDef.paginated && status >= 200 && status < 300) {
              try { jsonBody = JSON.parse(text); } catch (_) {}
            }
          } finally {
            clearTimeout(timer);
          }
        }

        const elapsed = performance.now() - t0;
        allLatencies.push(elapsed);

        if (status >= 200 && status < 300) {
          success2xx += 1;
          successLatencies.push(elapsed);
          if (FOLLOW_CURSOR && reqDef.paginated) {
            const nextCursor = jsonBody?.pagination?.nextCursor;
            if (nextCursor) workerCursors.set(reqDef.name, nextCursor);
            else workerCursors.delete(reqDef.name);
          }
        } else if (status >= 300 && status < 400) {
          redirect3xx += 1;
        } else if (status === 429) {
          rateLimited429 += 1;
        } else if (status >= 400 && status < 500) {
          errors4xx += 1;
        } else if (status >= 500) {
          errors5xx += 1;
        }
      } catch (err) {
        const elapsed = performance.now() - t0;
        allLatencies.push(elapsed);
        if (err.name === 'AbortError') timeouts += 1;
        else networkErrors += 1;
      }

      if (THINK_TIME_MS > 0) {
        await new Promise((r) => setTimeout(r, THINK_TIME_MS));
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  loopMonitor.disable();

  const actualDurationSec = (performance.now() - startTime) / 1000;
  const mem = process.memoryUsage();

  return {
    concurrency,
    durationSec: Number(actualDurationSec.toFixed(2)),
    thinkTimeMs: THINK_TIME_MS,
    totalRequests: total,
    totalRps: Number((total / actualDurationSec).toFixed(2)),
    successfulRps: Number((success2xx / actualDurationSec).toFixed(2)),
    statusCounts: {
      success2xx,
      redirect3xx,
      errors4xx,
      rateLimited429,
      errors5xx,
      timeouts,
      networkErrors,
    },
    successLatencyMs: summarizeLatencies(successLatencies),
    allLatencyMs: summarizeLatencies(allLatencies),
    runnerEventLoopLagMs: {
      mean: Number(((loopMonitor.mean || 0) / 1e6).toFixed(2)),
      p99: Number((loopMonitor.percentile(99) / 1e6).toFixed(2)),
      max: Number((loopMonitor.max / 1e6).toFixed(2)),
    },
    runnerProcessMemoryMb: {
      rss: Number((mem.rss / 1048576).toFixed(2)),
      heapUsed: Number((mem.heapUsed / 1048576).toFixed(2)),
      heapTotal: Number((mem.heapTotal / 1048576).toFixed(2)),
      external: Number((mem.external / 1048576).toFixed(2)),
    },
  };
}

async function main() {
  const requests = buildScenarioRequests();
  const localInvoker = LOCAL_HARNESS ? await createLocalHarnessInvoker() : null;

  const stages = STAGES_RAW
    ? STAGES_RAW.split(',').map((pair) => {
        const [c, d] = pair.split(':').map((n) => parseInt(n.trim(), 10));
        return { concurrency: c || 1, durationSec: d || 15 };
      })
    : [{ concurrency: CONCURRENCY, durationSec: DURATION_SEC }];

  console.log(`=== EventPath Phase 4.1 Load Test (${LOCAL_HARNESS ? 'LOCAL IN-PROCESS HARNESS' : BASE_URL}) ===`);
  console.log(`Scenario: ${SCENARIO}, ThinkTime: ${THINK_TIME_MS}ms, FollowCursor: ${FOLLOW_CURSOR}, Stages: ${JSON.stringify(stages)}\n`);

  const results = [];
  for (const stage of stages) {
    const res = await runStage({ ...stage, requests, localInvoker });
    results.push(res);
    console.log(
      `Stage c=${res.concurrency} (${res.durationSec}s): reqs=${res.totalRequests}, ` +
      `totalRps=${res.totalRps}, okRps=${res.successfulRps}, ` +
      `2xx=${res.statusCounts.success2xx}, 429=${res.statusCounts.rateLimited429}, ` +
      `4xx=${res.statusCounts.errors4xx}, 5xx=${res.statusCounts.errors5xx}, timeouts=${res.statusCounts.timeouts}, ` +
      `ok_p50=${res.successLatencyMs.p50}ms, ok_p95=${res.successLatencyMs.p95}ms, ok_p99=${res.successLatencyMs.p99}ms`
    );
  }

  const resultsDir = join(__dirname, 'results');
  mkdirSync(resultsDir, { recursive: true });
  const outFile = join(resultsDir, `load_${SCENARIO}_${Date.now()}.json`);
  writeFileSync(outFile, JSON.stringify({
    mode: LOCAL_HARNESS ? 'local-in-process-mocked-db' : 'remote-http',
    baseUrl: BASE_URL,
    scenario: SCENARIO,
    timestamp: new Date().toISOString(),
    results,
  }, null, 2));
  console.log(`\nSaved results to ${outFile}`);
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
