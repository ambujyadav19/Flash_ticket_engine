const express = require('express');
const validate = require('../middlewares/validate');
const { bookingRateLimiter } = require('../middlewares/rateLimiter');
const idempotency = require('../middlewares/idempotency');
const bookingController = require('../controllers/booking.controller');
const {
    createBookingSchema,
    cancelBookingSchema,
    listBookingsSchema,
} = require('../validators/booking.validator');

const router = express.Router();

router.get('/', validate(listBookingsSchema), bookingController.listBookings);

router.post(
    '/',
    validate(createBookingSchema),
    bookingRateLimiter,
    idempotency,
    bookingController.createBooking
);

router.delete('/:id', validate(cancelBookingSchema), bookingController.cancelBooking);

module.exports = router;