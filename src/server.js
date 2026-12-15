require('dotenv').config();
const http = require('http');
const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const { connectRedis, disconnectRedis } = require('./config/redis');
const { initPubSub, closeAllStreams } = require('./services/sse.service');

const PORT = Number(process.env.PORT) || 5000;

let server;

async function startServer() {
  await connectDB();
  console.log('[DB] Connected to MongoDB');

  await connectRedis();
  await initPubSub();
  console.log('[Redis] Connected and subscribed to event-updates');

  server = http.createServer(app);
  server.listen(PORT, () => {
    console.log(`[Server] Listening on http://localhost:${PORT}`);
  });
}

async function shutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  closeAllStreams();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await Promise.all([disconnectDB(), disconnectRedis()]);
  console.log('[Server] Shutdown complete.');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer().catch((err) => {
  console.error('[Server] Startup error:', err);
  process.exit(1);
});
