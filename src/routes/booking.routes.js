const express = require('express');
const validate = require('../middlewares/validate');
const idempotency = require('../middlewares/idempotency');
const bookingController = require('../controllers/booking.controller');
const { createBookingSchema } = require('../validators/booking.validator');

const router = express.Router();

router.post(
    '/',
    validate(createBookingSchema),
    idempotency,
    bookingController.createBooking
);

module.exports = router;