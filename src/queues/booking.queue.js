const { Queue } = require('bullmq');
const { getBullMQConnection, isRedisReady, onRedisDisconnect } = require('../config/redis');

const BOOKING_QUEUE_NAME = 'booking-notifications';

let bookingQueue = null;

async function closeBookingQueue() {
  if (bookingQueue) {
    const queue = bookingQueue;
    bookingQueue = null;
    await queue.close();
  }
}

function getBookingQueue() {
  if (!bookingQueue) {
    bookingQueue = new Queue(BOOKING_QUEUE_NAME, {
      connection: getBullMQConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: 100,
        removeOnFail: false,
      },
    });

    bookingQueue.on('error', (err) => {
      if (process.env.NODE_ENV !== 'test') {
        console.error('[Queue] BullMQ error:', err.message);
      }
    });

    onRedisDisconnect(closeBookingQueue);
  }

  return bookingQueue;
}

async function enqueueBookingNotification(payload) {
  if (!isRedisReady()) {
    return null;
  }

  try {
    const queue = getBookingQueue();
    return await queue.add(payload.type, payload);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Queue] Failed to enqueue booking notification:', err.message);
    }
    return null;
  }
}

module.exports = {
  BOOKING_QUEUE_NAME,
  getBookingQueue,
  enqueueBookingNotification,
  closeBookingQueue,
};
