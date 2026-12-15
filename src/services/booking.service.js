const mongoose = require('mongoose');
const { Event } = require('../models/Event');
const { Booking } = require('../models/Booking');
const AppError = require('../utils/AppError');
const { redisClient, EVENT_UPDATES_CHANNEL, isRedisReady } = require('../config/redis');
const { invalidateEventCache } = require('./event.service');



async function createBooking({ userId, eventId, seats, idempotencyKey }) {
    const session = await mongoose.startSession();
    let result;

    try {
        await session.withTransaction(async () => {
            const updatedEvent = await Event.findOneAndUpdate(
                { _id: eventId, availableSeats: { $gte: seats } },
                { $inc: { availableSeats: -seats } },
                { new: true, session }
            );

            if (!updatedEvent) {
                const exists = await Event.exists({ _id: eventId }).session(session);
                if (!exists) {
                    throw new AppError('Event not found', 404);
                }
                throw new AppError('Not enough seats available', 409);
            }

            const totalAmount = updatedEvent.price * seats;

            const [booking] = await Booking.create(
                [
                    {
                        userId,
                        eventId,
                        seats,
                        totalAmount,
                        status: 'CONFIRMED',
                        idempotencyKey,
                    },
                ],
                { session }
            );

            result = {
                booking,
                remainingSeats: updatedEvent.availableSeats,
            };
        });
    } finally {
        await session.endSession();
    }

    await Promise.all([
        invalidateEventCache(eventId),
        publishSeatUpdate(eventId, result.remainingSeats),
    ]);

    return result;
}

async function publishSeatUpdate(eventId, availableSeats) {
    if (!isRedisReady()) return;
    try {
        await redisClient.publish(
            EVENT_UPDATES_CHANNEL,
            JSON.stringify({
                eventId: String(eventId),
                availableSeats,
                timestamp: new Date().toISOString(),
            })
        );
    } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
            console.error('[PubSub] Failed to publish seat update:', err.message);
        }
    }
}




module.exports = {
    createBooking,
    publishSeatUpdate,
};