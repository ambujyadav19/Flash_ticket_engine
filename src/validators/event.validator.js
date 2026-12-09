const { z } = require('zod');
const { EVENT_CATEGORIES } = require('../models/Event');

const objectIdRegex = /^[a-f\d]{24}$/i;

const createEventSchema = {
  body: z
    .object({
      title: z.string().trim().min(2).max(200),
      category: z.enum(EVENT_CATEGORIES),
      eventDate: z.coerce.date(),
      totalSeats: z.number().int().min(1),
      availableSeats: z.number().int().min(0).optional(),
      price: z.number().min(0),
    })
    .refine(
      (data) => data.availableSeats === undefined || data.availableSeats <= data.totalSeats,
      {
        message: 'availableSeats cannot exceed totalSeats',
        path: ['availableSeats'],
      }
    ),
};

const listEventsSchema = {
  query: z.object({
    category: z.enum(EVENT_CATEGORIES).optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    sort: z.enum(['eventDate', '-eventDate', 'price', '-price']).default('eventDate'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    explain: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
  }),
};

const getEventByIdSchema = {
  params: z.object({
    id: z.string().regex(objectIdRegex, 'Invalid event ID format'),
  }),
};

module.exports = {
  createEventSchema,
  listEventsSchema,
  getEventByIdSchema,
};
