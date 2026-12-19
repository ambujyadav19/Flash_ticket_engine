const { z } = require('zod');

const objectIdRegex = /^[a-f\d]{24}$/i;

const createBookingSchema = {
    body: z.object({
        userId: z.string().trim().min(1, 'userId is required'),
        eventId: z.string().regex(objectIdRegex, 'Invalid eventId format'),
        seats: z.number().int('seats must be an integer').min(1, 'seats must be at least 1'),
    }),
};

const cancelBookingSchema = {
    params: z.object({
        id: z.string().regex(objectIdRegex, 'Invalid booking ID format'),
    }),
};

const listBookingsSchema = {
    query: z.object({
        userId: z.string().trim().min(1, 'userId query parameter is required'),
    }),
};

module.exports = {
    createBookingSchema,
    cancelBookingSchema,
    listBookingsSchema,
};