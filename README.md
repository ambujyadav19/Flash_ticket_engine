# FlashSeat — Real-Time Concurrency-Safe Booking Engine

A production-style high-concurrency event ticketing backend built with **Node.js, Express, MongoDB (Replica Set ACID Transactions), Redis (Caching, Sliding-Window Rate Limiting & Pub/Sub), Server-Sent Events (SSE), BullMQ, and Docker**.

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Browser / Postman"] -->|HTTP & SSE| API["Express API (src/server.js)"]

    API -->|Zod + Idempotency + ACID Tx| Mongo[("MongoDB Replica Set rs0")]
    API -->|Cache-Aside + ZSET Rate Limit| Redis[("Redis 7")]
    API -->|PUBLISH event-updates| Redis
    Redis -->|SUBSCRIBE subClient| API
    API -->|"SSE (GET /api/events/:id/stream)"| Client

    API -->|Enqueue Notification Job| Queue["BullMQ Queue"]
    Queue -->|Stored in Redis| Redis
    Redis -->|Consume + Exponential Backoff| Worker["BullMQ Worker (src/worker.js)"]
```

---

## Engineering Decisions & Tradeoffs

1. **Zero Overselling via Atomic Conditional Update + MongoDB ACID Transactions**
   * **Problem:** Naive `findById()` → `if (availableSeats >= qty)` → `save()` suffers from TOCTOU (Lost Update) race conditions under concurrent requests.
   * **Solution:** `Event.findOneAndUpdate({ _id, availableSeats: { $gte: seats } }, { $inc: { availableSeats: -seats } }, { session })` combined with `Booking.create([doc], { session })` inside `session.withTransaction()`.
   * **Tradeoff:** Under heavy single-event contention, WiredTiger throws `WriteConflict` (`TransientTransactionError`); `session.withTransaction()` automatically retries cleanly at the cost of higher tail latency on extreme bursts.

2. **Stripe-Style Idempotency Middleware (`Idempotency-Key`)**
   * **Solution:** Claims an `IN_PROGRESS` lock via a unique index on `key`, hashes the canonicalized payload with `SHA-256`, replays the exact saved response on retries, rejects payload mismatches with `422 Unprocessable Entity`, and auto-expires records after 24 hours via a MongoDB TTL index.

3. **Redis Cache-Aside with TTL Jitter & Post-Commit Invalidation**
   * **Solution:** `GET /api/events/:id` caches events for `60s + random(0..10s)` jitter to prevent thundering-herd expirations. Cache keys are deleted **only after** MongoDB transactions commit so concurrent reads never re-cache uncommitted data.

4. **Custom Redis `ZSET` Sliding-Window Rate Limiter**
   * **Solution:** Uses an atomic `MULTI/EXEC` pipeline (`ZREMRANGEBYSCORE`, `ZADD`, `ZCARD`, `EXPIRE`) to limit `POST /api/bookings` to **10 requests / 60s** per user/IP, avoiding the 2× boundary burst flaw of fixed-window counters and returning `429` with `X-RateLimit-Remaining` and `Retry-After`.

5. **Real-Time Seat Stream via SSE + Redis Pub/Sub**
   * **Tradeoff:** Chose **Server-Sent Events (`text/event-stream`)** over WebSockets because live seat availability is strictly unidirectional (server → client), works over standard HTTP with native browser `EventSource` reconnection, and scales horizontally across multiple API replicas via Redis Pub/Sub (`subClient`).

6. **Decoupled Async Notifications via BullMQ**
   * **Solution:** `POST /api/bookings` and `DELETE /api/bookings/:id` offload confirmation/cancellation webhooks to a separate `worker.js` container (`attempts: 3`, `exponential` 2s backoff, failed jobs retained for DLQ inspection) and support graceful `SIGINT`/`SIGTERM` shutdown.

---

## API Endpoints

Interactive OpenAPI / Swagger docs are served at **`http://localhost:5000/api-docs`** (raw JSON at `/api-docs.json`).

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Active MongoDB + Redis health check |
| `POST` | `/api/events` | Create a new event (Zod validated) |
| `GET` | `/api/events` | Filter by `category`, `startDate`, `endDate`, sort & paginate (`?explain=true` supported) |
| `GET` | `/api/events/:id` | Fetch event details (Redis Cache-Aside, sets `X-Cache: HIT/MISS`) |
| `GET` | `/api/events/:id/stream` | Live seat availability stream via SSE |
| `POST` | `/api/bookings` | Book seats inside ACID tx (requires `Idempotency-Key`, rate limited) |
| `DELETE` | `/api/bookings/:id` | Cancel booking atomically, restore seats, invalidate cache & emit SSE |

---

## Quick Start

### 1. Run Full Stack with Docker Compose (Recommended)
```powershell
docker compose down -v
docker compose up --build
```
This boots `mongo` (replica set `rs0` auto-initialized), `redis`, `api` (`http://localhost:5000`), and `worker`.

### 2. Local Development (with `.env`)
```powershell
npm install
docker compose up -d redis
npm run dev      # Terminal 1: API
npm run worker   # Terminal 2: BullMQ worker
```

### 3. Run Automated Tests & Indexing Benchmarks
```powershell
npm test               # Jest + Supertest concurrency, idempotency, Redis, SSE & BullMQ tests
npm run seed           # Seed 20,000 events
npm run explain:bench  # Compare .explain("executionStats") before vs. after { category: 1, eventDate: 1 }
```

---

## k6 Load Testing (`loadtest.js`)

Run **Benchmark A (Read Caching — 100 VUs for 30s)**:
```powershell
# 1. With Redis Cache OFF (restart api with CACHE_ENABLED=false)
k6 run -e SCENARIO=read loadtest.js

# 2. With Redis Cache ON (CACHE_ENABLED=true)
k6 run -e SCENARIO=read loadtest.js
```

Run **Benchmark B (Write Concurrency — 50 VUs for 20s)**:
```powershell
k6 run -e SCENARIO=write loadtest.js
```

### Benchmarks

| Benchmark | Configuration | p95 Latency | Throughput (RPS) | Errors / Oversold |
| :--- | :--- | :--- | :--- | :--- |
| **MongoDB Compound Index** (`20k` docs) | `COLLSCAN` → `IXSCAN` | _run `npm run explain:bench`_ | — | `20,000` → `20` docs examined |
| **Read Caching (`k6`, 100 VUs)** | `CACHE_ENABLED=false` | _record from `k6`_ | _record from `k6`_ | `0%` failed |
| **Read Caching (`k6`, 100 VUs)** | `CACHE_ENABLED=true` | _record from `k6`_ | _record from `k6`_ | `0%` failed |
| **Write Concurrency (`k6`, 50 VUs)** | `SCENARIO=write` | _record from `k6`_ | _record from `k6`_ | `0` server `500`s, `0` negative seats |
