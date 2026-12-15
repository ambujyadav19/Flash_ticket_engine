const express = require('express');
const mongoose = require('mongoose');
const eventRoutes = require('./routes/event.routes');
const { redisClient, isRedisReady } = require('./config/redis')
const bookingRoutes = require('./routes/booking.routes');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const app = express();

app.use(express.json({ limit: '1mb' }));

app.get('/health', async (_req, res) => {
  let mongoReady = false;
  let redisReady = false;

  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
      await mongoose.connection.db.admin().ping();
      mongoReady = true;
    }
  } catch {
    mongoReady = false;
  }

  try {
    if (isRedisReady()) {
      const pong = await redisClient.ping();
      redisReady = pong === 'PONG';
    }
  } catch {
    redisReady = false;
  }

  const healthy = mongoReady && redisReady;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    mongo: mongoReady ? 'connected' : 'disconnected',
    redis: redisReady ? 'connected' : 'disconnected',
  });
});

app.use('/api/events', eventRoutes);
app.use('/api/bookings', bookingRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
