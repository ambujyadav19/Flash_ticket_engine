require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const { connectDB, disconnectDB } = require('../src/config/db');
const { redisClient, connectRedis, disconnectRedis } = require('../src/config/redis');
const { initPubSub, closeAllStreams } = require('../src/services/sse.service');
const { getBookingQueue, closeBookingQueue } = require('../src/queues/booking.queue');
const { createBookingWorker } = require('../src/worker');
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

describe('Day 4: BullMQ Background Worker, Retries/DLQ & Booking Cancellation', () => {
  const originalFailureRate = process.env.SIMULATE_FAILURE_RATE;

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
    process.env.SIMULATE_FAILURE_RATE = '0';
    await Promise.all([
      Booking.deleteMany({}),
      Event.deleteMany({}),
      IdempotencyKey.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (originalFailureRate === undefined) {
      delete process.env.SIMULATE_FAILURE_RATE;
    } else {
      process.env.SIMULATE_FAILURE_RATE = originalFailureRate;
    }
    closeAllStreams();
    await closeBookingQueue();
    await Promise.all([disconnectDB(), disconnectRedis()]);
  });

  test('1. Cancel Booking: restores seats, invalidates cache, and blocks double-cancel with 409', async () => {
    const event = await Event.create({
      title: 'Symphony Night',
      category: 'concert',
      eventDate: new Date('2027-05-01T19:00:00Z'),
      totalSeats: 10,
      availableSeats: 10,
      price: 120,
    });

    const bookRes = await request(app)
      .post('/api/bookings')
      .set('Idempotency-Key', `cancel-book-${crypto.randomUUID()}`)
      .send({
        userId: 'cancel-user-1',
        eventId: event._id.toString(),
        seats: 3,
      });

    expect(bookRes.status).toBe(201);
    const bookingId = bookRes.body.data.booking._id;

    // Warm event cache (should reflect 7 seats)
    const cachedBeforeCancel = await request(app).get(`/api/events/${event._id}`);
    expect(cachedBeforeCancel.status).toBe(200);
    expect(cachedBeforeCancel.body.data.availableSeats).toBe(7);

    // Cancel booking
    const cancelRes = await request(app).delete(`/api/bookings/${bookingId}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.booking.status).toBe('CANCELLED');
    expect(cancelRes.body.data.remainingSeats).toBe(10);

    // Cache invalidated and DB updated
    expect(await redisClient.get(`event:${event._id}`)).toBeNull();
    const afterCancelGet = await request(app).get(`/api/events/${event._id}`);
    expect(afterCancelGet.body.data.availableSeats).toBe(10);

    // Double-cancel must fail with 409 and NOT restore extra seats
    const secondCancelRes = await request(app).delete(`/api/bookings/${bookingId}`);
    expect(secondCancelRes.status).toBe(409);

    const refreshedEvent = await Event.findById(event._id).lean();
    expect(refreshedEvent.availableSeats).toBe(10);
  });

  test('2. Concurrent Cancel Race: 10 parallel DELETEs cancel only once (1x 200, 9x 409)', async () => {
    const event = await Event.create({
      title: 'Concurrent Cancel Show',
      category: 'theater',
      eventDate: new Date('2027-06-10T19:00:00Z'),
      totalSeats: 10,
      availableSeats: 10,
      price: 60,
    });

    const bookRes = await request(app)
      .post('/api/bookings')
      .set('Idempotency-Key', `race-cancel-${crypto.randomUUID()}`)
      .send({
        userId: 'race-cancel-user',
        eventId: event._id.toString(),
        seats: 4,
      });

    expect(bookRes.status).toBe(201);
    const bookingId = bookRes.body.data.booking._id;

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => request(app).delete(`/api/bookings/${bookingId}`))
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const conflicted = responses.filter((r) => r.status === 409);

    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(9);

    const refreshedEvent = await Event.findById(event._id).lean();
    expect(refreshedEvent.availableSeats).toBe(10);
  });

  test('3. SSE Live Restoration: cancelling a booking pushes restored seats to SSE stream', async () => {
    const event = await Event.create({
      title: 'Live Restore Concert',
      category: 'concert',
      eventDate: new Date('2027-07-15T19:00:00Z'),
      totalSeats: 10,
      availableSeats: 10,
      price: 90,
    });

    const bookRes = await request(app)
      .post('/api/bookings')
      .set('Idempotency-Key', `sse-cancel-${crypto.randomUUID()}`)
      .send({
        userId: 'sse-cancel-user',
        eventId: event._id.toString(),
        seats: 2,
      });
    expect(bookRes.status).toBe(201);
    const bookingId = bookRes.body.data.booking._id;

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
            let buffer = '';

            sseRes.on('data', async (chunk) => {
              buffer += chunk.toString();
              const frames = buffer.split('\n\n');
              buffer = frames.pop();

              for (const frame of frames) {
                if (!frame.startsWith('data: ')) continue;
                receivedEvents.push(JSON.parse(frame.slice(6)));

                if (receivedEvents.length === 1) {
                  await request(app).delete(`/api/bookings/${bookingId}`);
                }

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
      expect(receivedEvents[0].availableSeats).toBe(8);
      expect(receivedEvents[1].availableSeats).toBe(10);
    } finally {
      closeAllStreams();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('4. BullMQ Worker: processes BOOKING_CONFIRMED and retries exhausted jobs into failed DLQ set', async () => {
    const queue = getBookingQueue();
    await queue.drain(true);

    const worker = createBookingWorker();

    try {
      // A. Happy path: booking dispatches BOOKING_CONFIRMED and worker completes it
      const event = await Event.create({
        title: 'Queue Test Event',
        category: 'conference',
        eventDate: new Date('2027-08-20T10:00:00Z'),
        totalSeats: 10,
        availableSeats: 10,
        price: 50,
      });

      const completedPromise = new Promise((resolve) => {
        const onCompleted = (job) => {
          if (job.data?.eventId === event._id.toString()) {
            worker.off('completed', onCompleted);
            resolve(job);
          }
        };
        worker.on('completed', onCompleted);
      });

      const bookRes = await request(app)
        .post('/api/bookings')
        .set('Idempotency-Key', `queue-book-${crypto.randomUUID()}`)
        .send({
          userId: 'queue-user-1',
          eventId: event._id.toString(),
          seats: 1,
        });

      expect(bookRes.status).toBe(201);
      const completedJob = await completedPromise;
      expect(completedJob.data.type).toBe('BOOKING_CONFIRMED');
      expect(completedJob.data.bookingId).toBe(bookRes.body.data.booking._id);

      // B. Retry & DLQ exhaustion path: force 100% failure with 2 fast attempts
      process.env.SIMULATE_FAILURE_RATE = '1';
      const dlqBookingId = `dlq-${crypto.randomUUID()}`;

      const dlqPromise = new Promise((resolve) => {
        const onFailed = (job) => {
          if (job?.data?.bookingId === dlqBookingId && job.attemptsMade >= 2) {
            worker.off('failed', onFailed);
            resolve(job);
          }
        };
        worker.on('failed', onFailed);
      });

      const failingJob = await queue.add(
        'BOOKING_CONFIRMED',
        {
          type: 'BOOKING_CONFIRMED',
          bookingId: dlqBookingId,
          userId: 'dlq-user',
          eventId: event._id.toString(),
          seats: 1,
          totalAmount: 50,
        },
        {
          attempts: 2,
          backoff: { type: 'fixed', delay: 100 },
        }
      );

      const exhaustedJob = await dlqPromise;
      expect(exhaustedJob.id).toBe(failingJob.id);
      expect(exhaustedJob.attemptsMade).toBe(2);

      const failedJobs = await queue.getFailed();
      expect(failedJobs.some((j) => j.id === failingJob.id)).toBe(true);
      await failingJob.remove();
    } finally {
      await worker.close();
    }
  });
});
