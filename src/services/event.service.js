const { Event } = require('../models/Event');
const AppError = require('../utils/AppError');
const { redisClient, isRedisReady } = require('../config/redis');

const EVENT_CACHE_TTL_BASE_SEC = 60;
const EVENT_CACHE_JITTER_MAX_SEC = 10;

function getEventCacheKey(id) {
  return `event:${id}`;
}

function getCacheTtlWithJitter() {
  return EVENT_CACHE_TTL_BASE_SEC + Math.floor(Math.random() * (EVENT_CACHE_JITTER_MAX_SEC + 1));
}

async function invalidateEventCache(id) {
  if (!isRedisReady()) return;
  try {
    await redisClient.del(getEventCacheKey(id));
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Cache] Failed to invalidate event cache:', err.message);
    }
  }
}


function buildEventFilter({ category, startDate, endDate }) {
  const filter = {};

  if (category) {
    filter.category = category;
  }

  if (startDate || endDate) {
    filter.eventDate = {};
    if (startDate) filter.eventDate.$gte = startDate;
    if (endDate) filter.eventDate.$lte = endDate;
  }

  return filter;
}

function buildSortOption(sort = 'eventDate') {
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '');
  return { [field]: direction };
}

async function createEvent(payload) {
  const availableSeats =
    payload.availableSeats !== undefined ? payload.availableSeats : payload.totalSeats;

  const event = await Event.create({
    title: payload.title,
    category: payload.category,
    eventDate: payload.eventDate,
    totalSeats: payload.totalSeats,
    availableSeats,
    price: payload.price,
  });

  return event;
}

async function listEvents({ category, startDate, endDate, sort, page, limit, explain }) {
  const filter = buildEventFilter({ category, startDate, endDate });
  const sortOption = buildSortOption(sort);
  const skip = (page - 1) * limit;

  if (explain) {
    const stats = await Event.find(filter)
      .sort(sortOption)
      .skip(skip)
      .limit(limit)
      .lean()
      .explain('executionStats');

    const exec = stats.executionStats || {};
    const stage = exec.executionStages?.stage || stats.queryPlanner?.winningPlan?.stage;
    return {
      explain: {
        stage,
        executionTimeMillis: exec.executionTimeMillis,
        totalDocsExamined: exec.totalDocsExamined,
        totalKeysExamined: exec.totalKeysExamined,
        nReturned: exec.nReturned,
        winningPlan: stats.queryPlanner?.winningPlan,
      },
    };
  }

  const [items, total] = await Promise.all([
    Event.find(filter).sort(sortOption).skip(skip).limit(limit).lean(),
    Event.countDocuments(filter),
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

async function getEventById(id) {
  const cacheEnabled = process.env.CACHE_ENABLED !== 'false';
  const cacheKey = getEventCacheKey(id);

  if (cacheEnabled && isRedisReady()) {
    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        return { event: JSON.parse(cached), cacheHit: true };
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('[Cache] Redis GET failed:', err.message);
      }
    }
  }

  const event = await Event.findById(id).lean();
  if (!event) {
    throw new AppError('Event not found', 404);
  }

  if (cacheEnabled && isRedisReady()) {
    try {
      await redisClient.set(cacheKey, JSON.stringify(event), 'EX', getCacheTtlWithJitter());
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('[Cache] Redis SET failed:', err.message);
      }
    }
  }

  return { event, cacheHit: false };
}

module.exports = {
  createEvent,
  listEvents,
  getEventById,
  invalidateEventCache,
  buildEventFilter,
  buildSortOption,
};