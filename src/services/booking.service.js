const mongoose = require('mongoose');
const { Event } = require('../models/Event');
const { Booking } = require('../models/Booking');
const AppError = require('../utils/AppError');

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

    return result;
}

module.exports = {
    createBooking,
};