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
const disconnectHooks = new Set();

function getBullMQConnection(url = process.env.REDIS_URL || DEFAULT_REDIS_URL) {
  const parsed = new URL(url);
  const options = {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    maxRetriesPerRequest: null,
  };
  if (parsed.username) options.username = decodeURIComponent(parsed.username);
  if (parsed.password) options.password = decodeURIComponent(parsed.password);
  if (parsed.pathname && parsed.pathname.length > 1) {
    const dbIndex = Number(parsed.pathname.slice(1));
    if (!Number.isNaN(dbIndex)) options.db = dbIndex;
  }
  if (parsed.protocol === 'rediss:') {
    options.tls = {};
  }
  return options;
}

function onRedisDisconnect(hook) {
  disconnectHooks.add(hook);
}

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
  if (client.status !== 'ready') {
    client.disconnect();
    return;
  }
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

async function disconnectRedis() {
  for (const hook of disconnectHooks) {
    try {
      await hook();
    } catch {
      // Ignore cleanup errors during shutdown
    }
  }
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
  getBullMQConnection,
  onRedisDisconnect,
  connectRedis,
  disconnectRedis,
  isRedisReady,
};