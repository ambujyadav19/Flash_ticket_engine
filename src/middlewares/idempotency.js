const crypto = require('crypto');
const { IdempotencyKey } = require('../models/IdempotencyKey');
const AppError = require('../utils/AppError');

function canonicalize(value) {
    if (Array.isArray(value)) {
        return value.map(canonicalize);
    }
    if (value && typeof value === 'object' && !(value instanceof Date)) {
        return Object.keys(value)
            .sort()
            .reduce((acc, key) => {
                acc[key] = canonicalize(value[key]);
                return acc;
            }, {});
    }
    return value;
}

function hashPayload(payload) {
    const normalized = JSON.stringify(canonicalize(payload || {}));
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

async function idempotency(req, res, next) {
    const rawKey = req.get('Idempotency-Key');
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';

    if (!key) {
        return next(new AppError('Idempotency-Key header is required', 400));
    }

    const requestHash = hashPayload(req.body);

    try {
        await IdempotencyKey.create({
            key,
            requestHash,
            state: 'IN_PROGRESS',
        });
    } catch (err) {
        if (err.code !== 11000) {
            return next(err);
        }

        const existing = await IdempotencyKey.findOne({ key }).lean();
        if (!existing) {
            return next(new AppError('Idempotency conflict, please retry', 409));
        }

        if (existing.requestHash !== requestHash) {
            return next(
                new AppError('Idempotency-Key cannot be reused with a different request payload', 422)
            );
        }

        if (existing.state === 'COMPLETED') {
            return res.status(existing.responseStatus).json(existing.responseBody);
        }

        return next(new AppError('A request with this Idempotency-Key is already in progress', 409));
    }

    req.idempotencyKey = key;

    const originalJson = res.json.bind(res);
    res.json = async (body) => {
        try {
            if (res.statusCode >= 200 && res.statusCode < 300) {
                await IdempotencyKey.updateOne(
                    { key, state: 'IN_PROGRESS' },
                    {
                        $set: {
                            state: 'COMPLETED',
                            responseStatus: res.statusCode,
                            responseBody: body,
                        },
                    }
                );
            } else {
                await IdempotencyKey.deleteOne({ key, state: 'IN_PROGRESS' });
            }
        } catch (saveErr) {
            if (process.env.NODE_ENV !== 'test') {
                console.error('[Idempotency] Failed to finalize key:', saveErr.message);
            }
        }
        return originalJson(body);
    };

    res.on('close', () => {
        if (!res.writableEnded) {
            IdempotencyKey.deleteOne({ key, state: 'IN_PROGRESS' }).catch(() => { });
        }
    });

    return next();
}

module.exports = idempotency;