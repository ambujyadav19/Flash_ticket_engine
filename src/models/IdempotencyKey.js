const mongoose = require('mongoose');

const IDEMPOTENCY_STATES = ['IN_PROGRESS', 'COMPLETED'];

const idempotencyKeySchema = new mongoose.Schema(
    {
        key: {
            type: String,
            required: true,
            unique: true,
            trim: true,
        },
        requestHash: {
            type: String,
            required: true,
        },
        state: {
            type: String,
            enum: IDEMPOTENCY_STATES,
            default: 'IN_PROGRESS',
        },
        responseStatus: {
            type: Number,
        },
        responseBody: {
            type: mongoose.Schema.Types.Mixed,
        },
    },
    {
        timestamps: true,
        versionKey: false,
    }
);

// Automatically expire and remove keys after 24 hours (86400 seconds)
idempotencyKeySchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

const IdempotencyKey = mongoose.model('IdempotencyKey', idempotencyKeySchema);

module.exports = {
    IdempotencyKey,
    IDEMPOTENCY_STATES,
};