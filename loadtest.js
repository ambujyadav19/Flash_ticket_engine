import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const SCENARIO = __ENV.SCENARIO || 'read'; // 'read' | 'write'

const serverErrors = new Counter('server_500_errors');

export const options =
  SCENARIO === 'write'
    ? {
        vus: 50,
        duration: '20s',
        thresholds: {
          server_500_errors: ['count==0'],
        },
      }
    : {
        vus: 100,
        duration: '30s',
        thresholds: {
          http_req_failed: ['rate<0.01'],
        },
      };

export function setup() {
  const totalSeats = SCENARIO === 'write' ? 200 : 500;
  const payload = JSON.stringify({
    title: `k6 ${SCENARIO.toUpperCase()} Benchmark Event`,
    category: 'concert',
    eventDate: '2027-12-31T20:00:00Z',
    totalSeats,
    price: 99,
  });

  const res = http.post(`${BASE_URL}/api/events`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  if (res.status !== 201) {
    throw new Error(`Setup failed: status=${res.status} body=${res.body}`);
  }

  const created = res.json('data');
  return { eventId: created._id, initialSeats: created.totalSeats };
}

export default function (data) {
  if (SCENARIO === 'write') {
    const payload = JSON.stringify({
      userId: `k6-user-${__VU}-${__ITER}`,
      eventId: data.eventId,
      seats: 1,
    });

    const res = http.post(`${BASE_URL}/api/bookings`, payload, {
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `k6-${__VU}-${__ITER}-${Date.now()}`,
      },
    });

    if (res.status >= 500) {
      serverErrors.add(1);
    }

    check(res, {
      'status is 201 or 409 (no 5xx)': (r) => r.status === 201 || r.status === 409,
    });
    return;
  }

  // Benchmark A: Read Caching (100 VUs for 30s)
  const res = http.get(`${BASE_URL}/api/events/${data.eventId}`);

  if (res.status >= 500) {
    serverErrors.add(1);
  }

  check(res, {
    'GET /api/events/:id returns 200': (r) => r.status === 200,
  });
}

export function teardown(data) {
  const res = http.get(`${BASE_URL}/api/events/${data.eventId}`);
  if (res.status === 200) {
    const event = res.json('data');
    console.log(
      `[k6 Teardown] Event=${data.eventId} | initialSeats=${data.initialSeats} | finalAvailableSeats=${event.availableSeats}`
    );
    if (event.availableSeats < 0) {
      throw new Error(`INVENTORY CORRUPTION: availableSeats=${event.availableSeats} (< 0)`);
    }
  }
}
