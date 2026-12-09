const mongoose = require('mongoose');

const DEFAULT_MONGO_URI = 'mongodb://localhost:27017/flash_booking?replicaSet=rs0';

async function connectDB(uri = process.env.MONGO_URI || DEFAULT_MONGO_URI) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  return mongoose.connection;
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDB,
  disconnectDB,
};
