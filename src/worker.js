require('dotenv').config();
const { Worker } = require('bullmq');
const { getBullMQConnection } = require('./config/redis');
const { BOOKING_QUEUE_NAME } = require('./queues/booking.queue');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processBookingJob(job) {
  const { type, bookingId, userId, eventId, seats, totalAmount } = job.data;
  const maxAttempts = job.opts?.attempts || 3;
  const attemptNumber = job.attemptsMade + 1;

  console.log(
    `[Worker] Processing job ${job.id} (${type}) for booking=${bookingId} attempt ${attemptNumber}/${maxAttempts}`
  );

  // Simulate external email/webhook latency
  await delay(process.env.NODE_ENV === 'test' ? 20 : 150);

  const failureRate =
    process.env.SIMULATE_FAILURE_RATE !== undefined
      ? Number(process.env.SIMULATE_FAILURE_RATE)
      : 0.3;

  if (Math.random() < failureRate) {
    throw new Error(`Simulated external email/webhook failure for ${type} (${bookingId})`);
  }

  if (type === 'BOOKING_CONFIRMED') {
    console.log(
      `[Worker] Confirmation email/webhook sent: booking=${bookingId} user=${userId} event=${eventId} seats=${seats} total=${totalAmount}`
    );
  } else if (type === 'BOOKING_CANCELLED') {
    console.log(
      `[Worker] Cancellation notification sent: booking=${bookingId} user=${userId} event=${eventId} seatsRestored=${seats}`
    );
  } else {
    console.warn(`[Worker] Unknown job type: ${type}`);
  }

  return { delivered: true, type, bookingId };
}

function createBookingWorker(options = {}) {
  const worker = new Worker(BOOKING_QUEUE_NAME, processBookingJob, {
    connection: getBullMQConnection(),
    concurrency: 5,
    ...options,
  });

  worker.on('completed', (job) => {
    console.log(`[Worker] Completed job ${job.id} (${job.data?.type})`);
  });

  worker.on('failed', (job, err) => {
    const maxAttempts = job?.opts?.attempts || 3;
    if (job && job.attemptsMade >= maxAttempts) {
      console.error(
        `[DLQ] Job ${job.id} (${job.data?.type}) exhausted all ${job.attemptsMade} attempts and moved to failed set. Reason: ${err.message}`,
        { bookingId: job.data?.bookingId, userId: job.data?.userId, eventId: job.data?.eventId }
      );
      return;
    }
    console.warn(
      `[Worker] Job ${job?.id} failed on attempt ${job?.attemptsMade}/${maxAttempts} — will retry with exponential backoff. Reason: ${err.message}`
    );
  });

  worker.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Worker] BullMQ worker error:', err.message);
    }
  });

  return worker;
}

if (require.main === module) {
  const worker = createBookingWorker();
  console.log(`[Worker] Listening for jobs on queue '${BOOKING_QUEUE_NAME}'...`);

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Worker] Received ${signal}. Finishing active jobs before exiting...`);
    await worker.close();
    console.log('[Worker] Shutdown complete.');
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = {
  processBookingJob,
  createBookingWorker,
};
