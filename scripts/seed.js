require('dotenv').config();
const { connectDB, disconnectDB } = require('../src/config/db');
const { Event, EVENT_CATEGORIES } = require('../src/models/Event');

const TOTAL_EVENTS = Number(process.env.SEED_COUNT) || 20000;
const BATCH_SIZE = 5000;

function generateDummyEvents(count, offset = 0) {
  const docs = new Array(count);
  const now = Date.now();
  const oneDayMs = 24 * 60 * 60 * 1000;

  for (let i = 0; i < count; i += 1) {
    const idx = offset + i + 1;
    const category = EVENT_CATEGORIES[idx % EVENT_CATEGORIES.length];
    const totalSeats = 100 + (idx % 900);
    const daysAhead = (idx % 365) + 1;
    const price = 25 + (idx % 200);

    docs[i] = {
      title: `Flash Event #${idx} (${category})`,
      category,
      eventDate: new Date(now + daysAhead * oneDayMs + (idx % 86400) * 1000),
      totalSeats,
      availableSeats: totalSeats,
      price,
    };
  }

  return docs;
}

async function seed() {
  await connectDB();
  console.log('[Seed] Connected to MongoDB');

  const existing = await Event.countDocuments();
  if (existing > 0) {
    console.log(`[Seed] Clearing ${existing} existing events...`);
    await Event.deleteMany({});
  }

  const start = Date.now();
  let inserted = 0;

  while (inserted < TOTAL_EVENTS) {
    const batchCount = Math.min(BATCH_SIZE, TOTAL_EVENTS - inserted);
    const docs = generateDummyEvents(batchCount, inserted);
    await Event.insertMany(docs, { ordered: false });
    inserted += batchCount;
    console.log(`[Seed] Inserted ${inserted}/${TOTAL_EVENTS} events`);
  }

  await Event.syncIndexes();
  const elapsedMs = Date.now() - start;
  console.log(`[Seed] Done! Seeded ${TOTAL_EVENTS} events in ${elapsedMs}ms.`);
}

seed()
  .catch((err) => {
    console.error('[Seed] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
