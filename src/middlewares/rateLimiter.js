const crypto = require('crypto');
const { redisClient, isRedisReady } = require('../config/redis');
const AppError = require('../utils/AppError');

function createRateLimiter({
    windowMs = 60 * 1000,
    maxRequests = 10,
    keyPrefix = 'ratelimit',
} = {}) {
    const windowSec = Math.ceil(windowMs / 1000);

    return async function rateLimiter(req, res, next) {
        if (!isRedisReady()) {
            return next();
        }

        const identifier = req.body?.userId || req.ip || 'anonymous';
        const key = `${keyPrefix}:${identifier}`;
        const now = Date.now();
        const windowStart = now - windowMs;
        const member = `${now}-${crypto.randomUUID()}`;

        try {
            const results = await redisClient
                .multi()
                .zremrangebyscore(key, 0, windowStart)
                .zadd(key, now, member)
                .zcard(key)
                .expire(key, windowSec)
                .exec();

            const zcardResult = results?.[2];
            if (!zcardResult || zcardResult[0]) {
                return next();
            }

            const requestCount = Number(zcardResult[1]);

            if (requestCount > maxRequests) {
                await redisClient.zrem(key, member);
                const oldest = await redisClient.zrange(key, 0, 0, 'WITHSCORES');
                const oldestScore = oldest.length >= 2 ? Number(oldest[1]) : now;
                const retryAfterSec = Math.max(
                    1,
                    Math.ceil((oldestScore + windowMs - now) / 1000)
                );

                res.set('X-RateLimit-Limit', String(maxRequests));
                res.set('X-RateLimit-Remaining', '0');
                res.set('Retry-After', String(retryAfterSec));

                return next(new AppError('Too many booking requests, please try again later', 429));
            }

            res.set('X-RateLimit-Limit', String(maxRequests));
            res.set('X-RateLimit-Remaining', String(Math.max(0, maxRequests - requestCount)));

            return next();
        } catch (err) {
            if (process.env.NODE_ENV !== 'test') {
                console.error('[RateLimiter] Redis error, failing open:', err.message);
            }
            return next();
        }
    };
}

const bookingRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 10,
    keyPrefix: 'ratelimit:bookings',
});

module.exports = {
    createRateLimiter,
    bookingRateLimiter,
};