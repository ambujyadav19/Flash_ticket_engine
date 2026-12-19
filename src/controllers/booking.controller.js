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

async function cancelBooking(req, res, next) {
    try {
        const result = await bookingService.cancelBooking(req.params.id);
        res.status(200).json({
            status: 'success',
            data: result,
        });
    } catch (err) {
        next(err);
    }
}

async function listBookings(req, res, next) {
    try {
        const bookings = await bookingService.listUserBookings(req.query.userId);
        res.status(200).json({
            status: 'success',
            data: bookings,
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    createBooking,
    cancelBooking,
    listBookings,
};