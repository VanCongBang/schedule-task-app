const express = require('express');
const { createScheduleController } = require('./schedule.controller');

function createScheduleRoutes(scheduleService) {
  const router = express.Router();
  const controller = createScheduleController(scheduleService);

  router.post('/', controller.createSchedule);
  router.post('/push', controller.pushSchedule);
  router.get('/', controller.listSchedules);
  router.get('/:id', controller.getScheduleById);
  router.patch('/:id/cancel', controller.cancelSchedule);
  router.patch('/:id/pause', controller.pauseSchedule);
  router.patch('/:id/resume', controller.resumeSchedule);

  return router;
}

module.exports = {
  createScheduleRoutes,
};
