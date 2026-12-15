require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const { redisClient, connectRedis, disconnectRedis } = require('../src/config/redis');
const { initPubSub, closeAllStreams } = require('../src/services/sse.service');
const { Event } = require('../src/models/Event');
const { Booking } = require('../src/models/Booking');
const { IdempotencyKey } = require('../src/models/IdempotencyKey');

jest.setTimeout(60000);

function getTestMongoUri() {
    const baseUri = process.env.MONGO_URI || 'mongodb://localhost:27017/flash_booking?replicaSet=rs0';
    const parsed = new URL(baseUri);
    parsed.pathname = '/flash_booking_test';
    return parsed.toString();
}

describe('Day 3: Redis Cache-Aside, Sliding-Window Rate Limiter & SSE Pub/Sub', () => {
    beforeAll(async () => {
        await connectDB(getTestMongoUri());
        await connectRedis();
        await initPubSub();
        await Promise.all([
            Event.syncIndexes(),
            Booking.syncIndexes(),
            IdempotencyKey.syncIndexes(),
        ]);
    });

    beforeEach(async () => {
        await Promise.all([
            Booking.deleteMany({}),
            Event.deleteMany({}),
            IdempotencyKey.deleteMany({}),
            redisClient.del('ratelimit:bookings:ratelimit-user-1'),
        ]);
    });

    afterAll(async () => {
        closeAllStreams();
        await Promise.all([disconnectDB(), disconnectRedis()]);
    });

    test('1. Cache-Aside: MISS -> HIT -> booking invalidates cache -> MISS with fresh seats', async () => {
        const event = await Event.create({
            title: 'Cached Concert',
            category: 'concert',
            eventDate: new Date('2027-10-01T19:00:00Z'),
            totalSeats: 10,
            availableSeats: 10,
            price: 100,
        });

        await redisClient.del(`event:${event._id}`);

        // 1st GET -> MISS, populates Redis with TTL 60-70s
        const firstGet = await request(app).get(`/api/events/${event._id}`);
        expect(firstGet.status).toBe(200);
        expect(firstGet.headers['x-cache']).toBe('MISS');

        const ttl = await redisClient.ttl(`event:${event._id}`);
        expect(ttl).toBeGreaterThanOrEqual(55);
        expect(ttl).toBeLessThanOrEqual(70);

        // 2nd GET -> HIT from Redis
        const secondGet = await request(app).get(`/api/events/${event._id}`);
        expect(secondGet.status).toBe(200);
        expect(secondGet.headers['x-cache']).toBe('HIT');

        // Booking commits -> invalidates Redis cache
        const bookingRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', `cache-book-${crypto.randomUUID()}`)
            .send({
                userId: 'cache-user-1',
                eventId: event._id.toString(),
                seats: 2,
            });
        expect(bookingRes.status).toBe(201);

        const cachedAfterWrite = await redisClient.get(`event:${event._id}`);
        expect(cachedAfterWrite).toBeNull();

        // 3rd GET -> MISS and returns updated availableSeats = 8
        const thirdGet = await request(app).get(`/api/events/${event._id}`);
        expect(thirdGet.status).toBe(200);
        expect(thirdGet.headers['x-cache']).toBe('MISS');
        expect(thirdGet.body.data.availableSeats).toBe(8);
    });

    test('2. Sliding-Window Rate Limiter: allows 10 reqs/60s, 11th returns 429 with headers', async () => {
        const event = await Event.create({
            title: 'Rate Limited Show',
            category: 'comedy',
            eventDate: new Date('2027-11-01T20:00:00Z'),
            totalSeats: 20,
            availableSeats: 20,
            price: 50,
        });

        for (let i = 1; i <= 10; i += 1) {
            const res = await request(app)
                .post('/api/bookings')
                .set('Idempotency-Key', `rl-key-${i}-${crypto.randomUUID()}`)
                .send({
                    userId: 'ratelimit-user-1',
                    eventId: event._id.toString(),
                    seats: 1,
                });

            expect(res.status).toBe(201);
            expect(res.headers['x-ratelimit-remaining']).toBe(String(10 - i));
        }

        // 11th request within 60s must be blocked with 429
        const blockedRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', `rl-key-11-${crypto.randomUUID()}`)
            .send({
                userId: 'ratelimit-user-1',
                eventId: event._id.toString(),
                seats: 1,
            });

        expect(blockedRes.status).toBe(429);
        expect(blockedRes.headers['x-ratelimit-remaining']).toBe('0');
        expect(Number(blockedRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    });

    test('3. SSE + Redis Pub/Sub: booking pushes live availableSeats update to open stream', async () => {
        const event = await Event.create({
            title: 'Live Stream Festival',
            category: 'festival',
            eventDate: new Date('2027-12-01T17:00:00Z'),
            totalSeats: 10,
            availableSeats: 10,
            price: 80,
        });

        const server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, resolve));
        const { port } = server.address();

        const receivedEvents = [];

        try {
            await new Promise((resolve, reject) => {
                const sseReq = http.get(
                    `http://127.0.0.1:${port}/api/events/${event._id}/stream`,
                    (sseRes) => {
                        expect(sseRes.statusCode).toBe(200);
                        expect(sseRes.headers['content-type']).toContain('text/event-stream');

                        let buffer = '';
                        sseRes.on('data', async (chunk) => {
                            buffer += chunk.toString();
                            const frames = buffer.split('\n\n');
                            buffer = frames.pop();

                            for (const frame of frames) {
                                if (!frame.startsWith('data: ')) continue;
                                const parsed = JSON.parse(frame.slice(6));
                                receivedEvents.push(parsed);

                                // After receiving initial snapshot (10), fire a booking for 3 seats
                                if (receivedEvents.length === 1) {
                                    await request(app)
                                        .post('/api/bookings')
                                        .set('Idempotency-Key', `sse-book-${crypto.randomUUID()}`)
                                        .send({
                                            userId: 'sse-user-1',
                                            eventId: event._id.toString(),
                                            seats: 3,
                                        });
                                }

                                // Wait for the live Pub/Sub frame showing 7 seats remaining
                                if (receivedEvents.length === 2) {
                                    sseReq.destroy();
                                    resolve();
                                }
                            }
                        });

                        sseRes.on('error', reject);
                    }
                );

                sseReq.on('error', (err) => {
                    if (err.code !== 'ECONNRESET') reject(err);
                });
            });

            expect(receivedEvents).toHaveLength(2);
            expect(receivedEvents[0].availableSeats).toBe(10);
            expect(receivedEvents[1].eventId).toBe(event._id.toString());
            expect(receivedEvents[1].availableSeats).toBe(7);
        } finally {
            closeAllStreams();
            await new Promise((resolve) => server.close(resolve));
        }
    });
});