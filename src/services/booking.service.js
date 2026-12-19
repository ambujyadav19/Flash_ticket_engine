const mongoose = require('mongoose');
const { Event } = require('../models/Event');
const { Booking } = require('../models/Booking');
const AppError = require('../utils/AppError');
const { redisClient, EVENT_UPDATES_CHANNEL, isRedisReady } = require('../config/redis');
const { invalidateEventCache } = require('./event.service');
const { enqueueBookingNotification } = require('../queues/booking.queue');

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

async function dispatchPostCommitEffects({ eventId, remainingSeats, jobPayload }) {
    await Promise.all([
        invalidateEventCache(eventId),
        publishSeatUpdate(eventId, remainingSeats),
        enqueueBookingNotification(jobPayload),
    ]);
}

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

    await dispatchPostCommitEffects({
        eventId,
        remainingSeats: result.remainingSeats,
        jobPayload: {
            type: 'BOOKING_CONFIRMED',
            bookingId: String(result.booking._id),
            userId,
            eventId: String(eventId),
            seats,
            totalAmount: result.booking.totalAmount,
        },
    });

    return result;
}

async function cancelBooking(bookingId) {
    const session = await mongoose.startSession();
    let result;

    try {
        await session.withTransaction(async () => {
            const cancelledBooking = await Booking.findOneAndUpdate(
                { _id: bookingId, status: 'CONFIRMED' },
                { $set: { status: 'CANCELLED' } },
                { new: true, session }
            );

            if (!cancelledBooking) {
                const existing = await Booking.findById(bookingId)
                    .select('status')
                    .session(session)
                    .lean();
                if (!existing) {
                    throw new AppError('Booking not found', 404);
                }
                throw new AppError('Booking is already cancelled', 409);
            }

            const updatedEvent = await Event.findByIdAndUpdate(
                cancelledBooking.eventId,
                { $inc: { availableSeats: cancelledBooking.seats } },
                { new: true, session }
            );

            if (!updatedEvent) {
                throw new AppError('Associated event not found', 404);
            }

            result = {
                booking: cancelledBooking,
                remainingSeats: updatedEvent.availableSeats,
            };
        });
    } finally {
        await session.endSession();
    }

    const eventId = String(result.booking.eventId);
    await dispatchPostCommitEffects({
        eventId,
        remainingSeats: result.remainingSeats,
        jobPayload: {
            type: 'BOOKING_CANCELLED',
            bookingId: String(result.booking._id),
            userId: result.booking.userId,
            eventId,
            seats: result.booking.seats,
            totalAmount: result.booking.totalAmount,
        },
    });

    return result;
}

async function listUserBookings(userId) {
    return Booking.find({ userId })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('eventId', 'title category eventDate price')
        .lean();
}

module.exports = {
    createBooking,
    cancelBooking,
    listUserBookings,
    publishSeatUpdate,
};