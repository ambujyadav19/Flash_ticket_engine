const express = require('express');
const validate = require('../middlewares/validate');
const eventController = require('../controllers/event.controller');
const {
  createEventSchema,
  listEventsSchema,
  getEventByIdSchema,
} = require('../validators/event.validator');

const router = express.Router();

router.post('/', validate(createEventSchema), eventController.createEvent);
router.get('/', validate(listEventsSchema), eventController.listEvents);
router.get('/:id', validate(getEventByIdSchema), eventController.getEventById);
router.get('/:id/stream', validate(getEventByIdSchema), eventController.streamEventSeats);

module.exports = router;
