import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:5000').replace(/\/+$/, '');
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const USER_ID = __ENV.USER_ID || '';

export const options = {
  stages: [
    { duration: '2m', target: 1 },   // Baseline
    { duration: '3m', target: 5 },   // Light
    { duration: '5m', target: 10 },  // Moderate
    { duration: '5m', target: 20 },  // Increased
    { duration: '5m', target: 30 },  // High (stop if 5xx or p95 spikes)
    { duration: '1m', target: 0 },   // Cooldown
  ],
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<1000'],
  },
};

export default function () {
  const headers = AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {};
  const qsUser = USER_ID ? `userId=${encodeURIComponent(USER_ID)}&` : '';

  const endpoints = [
    `${BASE_URL}/api/events/all?limit=20`,
    `${BASE_URL}/api/events/lane?${qsUser}limit=20`,
    `${BASE_URL}/api/events/pool?${qsUser}limit=20`,
    `${BASE_URL}/api/ambassadors?limit=20`,
    `${BASE_URL}/api/hiring-alerts?limit=20`,
    `${BASE_URL}/api/stars`,
  ];

  const url = endpoints[Math.floor(Math.random() * endpoints.length)];
  const res = http.get(url, { headers });

  check(res, {
    'status is 200 or 429': (r) => r.status === 200 || r.status === 429,
  });

  sleep(1);
}
