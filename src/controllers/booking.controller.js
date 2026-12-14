const bookingService = require('../services/booking.service');

async function createBooking(req, res, next) {
    try {
        const { userId, eventId, seats } = req.body;
        const result = await bookingService.createBooking({
            userId,
            eventId,
            seats,
            idempotencyKey: req.idempotencyKey,
        });

        res.status(201).json({
            status: 'success',
            data: result,
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    createBooking,
};