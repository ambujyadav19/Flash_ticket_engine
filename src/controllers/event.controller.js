const eventService = require('../services/event.service');
const sseService = require('../services/sse.service');

async function createEvent(req, res, next) {
  try {
    const event = await eventService.createEvent(req.body);
    res.status(201).json({
      status: 'success',
      data: event,
    });
  } catch (err) {
    next(err);
  }
}

async function listEvents(req, res, next) {
  try {
    const result = await eventService.listEvents(req.query);
    res.status(200).json({
      status: 'success',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getEventById(req, res, next) {
  try {
    const { event, cacheHit } = await eventService.getEventById(req.params.id);
    res.set('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.status(200).json({
      status: 'success',
      data: event,
    });
  } catch (err) {
    next(err);
  }
}

async function streamEventSeats(req, res, next) {
  try {
    const { event } = await eventService.getEventById(req.params.id);
    await sseService.subscribeClient(req, res, event);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createEvent,
  listEvents,
  getEventById,
  streamEventSeats,
};
