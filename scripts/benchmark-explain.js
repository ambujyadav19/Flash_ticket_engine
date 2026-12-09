require('dotenv').config();
const { connectDB, disconnectDB } = require('../src/config/db');
const { Event } = require('../src/models/Event');

function extractStats(explainOutput) {
  const exec = explainOutput.executionStats || {};
  const winningPlan = explainOutput.queryPlanner?.winningPlan || {};
  return {
    winningStage: winningPlan.stage,
    inputStage: winningPlan.inputStage?.stage || winningPlan.inputStage?.inputStage?.stage || null,
    executionTimeMillis: exec.executionTimeMillis,
    totalDocsExamined: exec.totalDocsExamined,
    totalKeysExamined: exec.totalKeysExamined,
    nReturned: exec.nReturned,
  };
}

async function runBenchmark() {
  await connectDB();

  const total = await Event.countDocuments();
  console.log(`[Explain] Total events in collection: ${total}`);
  if (total === 0) {
    console.log('[Explain] Collection is empty. Run `npm run seed` first.');
    return;
  }

  const indexName = 'category_1_eventDate_1';
  const existingIndexes = await Event.collection.indexes();
  const hasCompoundIndex = existingIndexes.some((idx) => idx.name === indexName);

  if (hasCompoundIndex) {
    await Event.collection.dropIndex(indexName);
    console.log(`[Explain] Dropped index '${indexName}' for baseline COLLSCAN measurement.`);
  }

  const beforeExplain = await Event.find({ category: 'concert' })
    .sort({ eventDate: 1 })
    .limit(20)
    .explain('executionStats');
  const before = extractStats(beforeExplain);

  console.log('\n--- BEFORE COMPOUND INDEX (COLLSCAN + SORT) ---');
  console.table([before]);

  await Event.syncIndexes();
  console.log(`[Explain] Rebuilt compound index '${indexName}'.`);

  const afterExplain = await Event.find({ category: 'concert' })
    .sort({ eventDate: 1 })
    .limit(20)
    .explain('executionStats');
  const after = extractStats(afterExplain);

  console.log('\n--- AFTER COMPOUND INDEX { category: 1, eventDate: 1 } (IXSCAN) ---');
  console.table([after]);
}

runBenchmark()
  .catch((err) => {
    console.error('[Explain] Benchmark failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
