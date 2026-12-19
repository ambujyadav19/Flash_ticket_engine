const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'FlashSeat — Real-Time Concurrency-Safe Booking Engine',
    version: '1.0.0',
    description:
      'High-concurrency event booking API featuring MongoDB ACID transactions, Idempotency-Key deduplication, Redis Cache-Aside & ZSET sliding-window rate limiting, SSE live seat updates via Redis Pub/Sub, and BullMQ background workers.',
  },
  servers: [
    {
      url: 'http://localhost:5000',
      description: 'Local development server',
    },
  ],
  tags: [
    { name: 'System', description: 'Health checks' },
    { name: 'Events', description: 'Event catalog, caching, and SSE live seat streams' },
    { name: 'Bookings', description: 'Concurrency-safe bookings and cancellations' },
  ],
  components: {
    schemas: {
      Event: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '6757f9a1c2e4b01a2b3c4d5e' },
          title: { type: 'string', example: 'Coldplay Live' },
          category: {
            type: 'string',
            enum: ['concert', 'sports', 'theater', 'conference', 'comedy', 'festival'],
          },
          eventDate: { type: 'string', format: 'date-time' },
          totalSeats: { type: 'integer', example: 500 },
          availableSeats: { type: 'integer', example: 498 },
          price: { type: 'number', example: 120 },
          version: { type: 'integer', example: 0 },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateEventRequest: {
        type: 'object',
        required: ['title', 'category', 'eventDate', 'totalSeats', 'price'],
        properties: {
          title: { type: 'string', minLength: 2, maxLength: 200, example: 'Coldplay Live' },
          category: {
            type: 'string',
            enum: ['concert', 'sports', 'theater', 'conference', 'comedy', 'festival'],
            example: 'concert',
          },
          eventDate: { type: 'string', format: 'date-time', example: '2027-06-15T19:00:00Z' },
          totalSeats: { type: 'integer', minimum: 1, example: 500 },
          availableSeats: { type: 'integer', minimum: 0, example: 500 },
          price: { type: 'number', minimum: 0, example: 120 },
        },
      },
      Booking: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '6758012ab9c0d1e2f3a4b5c6' },
          userId: { type: 'string', example: 'user-123' },
          eventId: { type: 'string', example: '6757f9a1c2e4b01a2b3c4d5e' },
          seats: { type: 'integer', example: 2 },
          totalAmount: { type: 'number', example: 240 },
          status: { type: 'string', enum: ['CONFIRMED', 'CANCELLED'], example: 'CONFIRMED' },
          idempotencyKey: { type: 'string', example: 'b1f2c3d4-1111-2222-3333-444455556666' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateBookingRequest: {
        type: 'object',
        required: ['userId', 'eventId', 'seats'],
        properties: {
          userId: { type: 'string', example: 'user-123' },
          eventId: { type: 'string', example: '6757f9a1c2e4b01a2b3c4d5e' },
          seats: { type: 'integer', minimum: 1, example: 2 },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'fail' },
          message: { type: 'string', example: 'Not enough seats available' },
          details: { type: 'array', items: { type: 'object' } },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check for MongoDB and Redis',
        responses: {
          200: {
            description: 'Both MongoDB and Redis are connected',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'ok' },
                    mongo: { type: 'string', example: 'connected' },
                    redis: { type: 'string', example: 'connected' },
                  },
                },
              },
            },
          },
          503: { description: 'MongoDB or Redis is disconnected' },
        },
      },
    },
    '/api/events': {
      post: {
        tags: ['Events'],
        summary: 'Create a new event',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateEventRequest' },
            },
          },
        },
        responses: {
          201: {
            description: 'Event created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'success' },
                    data: { $ref: '#/components/schemas/Event' },
                  },
                },
              },
            },
          },
          400: { description: 'Validation failed' },
        },
      },
      get: {
        tags: ['Events'],
        summary: 'List and filter events (indexed by { category: 1, eventDate: 1 })',
        parameters: [
          {
            name: 'category',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['concert', 'sports', 'theater', 'conference', 'comedy', 'festival'],
            },
          },
          { name: 'startDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'endDate', in: 'query', schema: { type: 'string', format: 'date-time' } },
          {
            name: 'sort',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['eventDate', '-eventDate', 'price', '-price'],
              default: 'eventDate',
            },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
          { name: 'explain', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
        ],
        responses: {
          200: { description: 'Paginated list of events or executionStats explain output' },
          400: { description: 'Invalid query parameters' },
        },
      },
    },
    '/api/events/{id}': {
      get: {
        tags: ['Events'],
        summary: 'Get event by ID (Redis Cache-Aside with 60-70s jitter)',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: {
            description: 'Event details',
            headers: {
              'X-Cache': {
                schema: { type: 'string', enum: ['HIT', 'MISS'] },
                description: 'Indicates whether response was served from Redis cache',
              },
            },
          },
          400: { description: 'Invalid event ID format' },
          404: { description: 'Event not found' },
        },
      },
    },
    '/api/events/{id}/stream': {
      get: {
        tags: ['Events'],
        summary: 'Subscribe to live seat availability updates via Server-Sent Events (SSE)',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: {
            description: 'text/event-stream pushing JSON { eventId, availableSeats, timestamp } frames',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
              },
            },
          },
          400: { description: 'Invalid event ID format' },
          404: { description: 'Event not found' },
        },
      },
    },
    '/api/bookings': {
      get: {
        tags: ['Bookings'],
        summary: 'List recent bookings for a user (indexed by { userId: 1, createdAt: -1 })',
        parameters: [
          {
            name: 'userId',
            in: 'query',
            required: true,
            schema: { type: 'string', example: 'user-123' },
          },
        ],
        responses: {
          200: { description: 'User booking history' },
          400: { description: 'Missing or invalid userId' },
        },
      },
      post: {
        tags: ['Bookings'],
        summary: 'Create a concurrency-safe booking (ACID transaction + Idempotency + Rate Limit)',
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', example: 'req-uuid-12345' },
            description: 'Unique client-generated key to prevent duplicate bookings on retries',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateBookingRequest' },
            },
          },
        },
        responses: {
          201: {
            description: 'Booking confirmed (or replayed from saved idempotency record)',
            headers: {
              'X-RateLimit-Remaining': { schema: { type: 'integer' } },
            },
          },
          400: { description: 'Validation failed or missing Idempotency-Key header' },
          404: { description: 'Event not found' },
          409: { description: 'Not enough seats available or idempotency key already in progress' },
          422: { description: 'Idempotency-Key reused with a different request payload' },
          429: {
            description: 'Rate limit exceeded (10 requests / 60s sliding window)',
            headers: {
              'X-RateLimit-Remaining': { schema: { type: 'integer', example: 0 } },
              'Retry-After': { schema: { type: 'integer', example: 42 } },
            },
          },
        },
      },
    },
    '/api/bookings/{id}': {
      delete: {
        tags: ['Bookings'],
        summary: 'Cancel a confirmed booking and restore seats atomically',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          200: { description: 'Booking cancelled, seats restored, cache invalidated, SSE & queue notified' },
          400: { description: 'Invalid booking ID format' },
          404: { description: 'Booking not found' },
          409: { description: 'Booking is already cancelled' },
        },
      },
    },
  },
};

module.exports = swaggerSpec;
