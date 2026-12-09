const Redis = require('ioredis');

const DEFAULT_REDIS_URL = 'redis://localhost:6379';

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

module.exports = {
  redisClient,
  createRedisClient,
};
