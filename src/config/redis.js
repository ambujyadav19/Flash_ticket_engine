const Redis = require('ioredis');

const DEFAULT_REDIS_URL = 'redis://localhost:6379';
const EVENT_UPDATES_CHANNEL = 'event-updates';

function createRedisClient(url = process.env.REDIS_URL || DEFAULT_REDIS_URL) {
  const client = new Redis(url, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 200, 2000);
    },
  });

  client.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Redis] error:', err.message);
    }
  });

  return client;
}

const redisClient = createRedisClient();
const subClient = createRedisClient();

async function connectIfIdle(client) {
  if (client.status === 'wait') {
    await client.connect();
  }
}

async function connectRedis() {
  await Promise.all([connectIfIdle(redisClient), connectIfIdle(subClient)]);
}

async function disconnectClient(client) {
  if (client.status === 'wait' || client.status === 'end') {
    return;
  }
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

async function disconnectRedis() {
  await Promise.all([disconnectClient(redisClient), disconnectClient(subClient)]);
}

function isRedisReady() {
  return redisClient.status === 'ready';
}

module.exports = {
  redisClient,
  subClient,
  EVENT_UPDATES_CHANNEL,
  createRedisClient,
  connectRedis,
  disconnectRedis,
  isRedisReady,
};