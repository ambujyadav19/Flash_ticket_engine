require('dotenv').config();
const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const { Event } = require('../src/models/Event');
const { Booking } = require('../src/models/Booking');
const { IdempotencyKey } = require('../src/models/IdempotencyKey');

// Atlas M0 remote transactions + 50-way WriteConflict retries need > 5s default timeout
jest.setTimeout(60000);

function getTestMongoUri() {
    const baseUri = process.env.MONGO_URI || 'mongodb://localhost:27017/flash_booking?replicaSet=rs0';
    const parsed = new URL(baseUri);
    parsed.pathname = '/flash_booking_test';
    return parsed.toString();
}

describe('Day 2: Concurrency Control, ACID Transactions & Idempotency', () => {
    beforeAll(async () => {
        await connectDB(getTestMongoUri());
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
        ]);
    });

    afterAll(async () => {
        await disconnectDB();
    });

    test('1. Race Condition: 50 parallel requests for 5 seats -> 5 succeed (201), 45 fail (409), 0 oversold', async () => {
        const event = await Event.create({
            title: 'Flash Sale Concert',
            category: 'concert',
            eventDate: new Date('2027-06-01T19:00:00Z'),
            totalSeats: 5,
            availableSeats: 5,
            price: 100,
        });

        const requests = Array.from({ length: 50 }, (_, idx) =>
            request(app)
                .post('/api/bookings')
                .set('Idempotency-Key', `race-key-${idx}-${crypto.randomUUID()}`)
                .send({
                    userId: `user-${idx}`,
                    eventId: event._id.toString(),
                    seats: 1,
                })
        );

        const responses = await Promise.all(requests);

        const created = responses.filter((res) => res.status === 201);
        const conflicts = responses.filter((res) => res.status === 409);

        expect(created).toHaveLength(5);
        expect(conflicts).toHaveLength(45);

        const refreshedEvent = await Event.findById(event._id).lean();
        const bookingCount = await Booking.countDocuments({ eventId: event._id });

        expect(refreshedEvent.availableSeats).toBe(0);
        expect(bookingCount).toBe(5);
    });

    test('2. Idempotency Replay: duplicate request with same Idempotency-Key creates only 1 booking', async () => {
        const event = await Event.create({
            title: 'Tech Summit',
            category: 'conference',
            eventDate: new Date('2027-07-01T10:00:00Z'),
            totalSeats: 10,
            availableSeats: 10,
            price: 50,
        });

        const idempotencyKey = `idem-${crypto.randomUUID()}`;
        const payload = {
            userId: 'user-retry-1',
            eventId: event._id.toString(),
            seats: 2,
        };

        const firstRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', idempotencyKey)
            .send(payload);

        const secondRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', idempotencyKey)
            .send(payload);

        expect(firstRes.status).toBe(201);
        expect(secondRes.status).toBe(201);
        expect(secondRes.body.data.booking._id).toBe(firstRes.body.data.booking._id);

        const refreshedEvent = await Event.findById(event._id).lean();
        const bookingCount = await Booking.countDocuments({ eventId: event._id });

        expect(bookingCount).toBe(1);
        expect(refreshedEvent.availableSeats).toBe(8);
    });

    test('3. Idempotency Mismatch: reusing same key with different payload returns 422', async () => {
        const event = await Event.create({
            title: 'Comedy Night',
            category: 'comedy',
            eventDate: new Date('2027-08-01T20:00:00Z'),
            totalSeats: 10,
            availableSeats: 10,
            price: 40,
        });

        const idempotencyKey = `mismatch-${crypto.randomUUID()}`;

        const firstRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', idempotencyKey)
            .send({
                userId: 'user-1',
                eventId: event._id.toString(),
                seats: 1,
            });

        const secondRes = await request(app)
            .post('/api/bookings')
            .set('Idempotency-Key', idempotencyKey)
            .send({
                userId: 'user-1',
                eventId: event._id.toString(),
                seats: 3,
            });

        expect(firstRes.status).toBe(201);
        expect(secondRes.status).toBe(422);

        const refreshedEvent = await Event.findById(event._id).lean();
        expect(refreshedEvent.availableSeats).toBe(9);
    });

    test('4. Validation: missing Idempotency-Key returns 400', async () => {
        const event = await Event.create({
            title: 'Sports Finals',
            category: 'sports',
            eventDate: new Date('2027-09-01T18:00:00Z'),
            totalSeats: 10,
            availableSeats: 10,
            price: 75,
        });

        const res = await request(app).post('/api/bookings').send({
            userId: 'user-1',
            eventId: event._id.toString(),
            seats: 1,
        });

        expect(res.status).toBe(400);
    });
});