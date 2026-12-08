const express = require('express');
const { createHealthController } = require('./health.controller');

function createHealthRoutes(healthService) {
  const router = express.Router();
  const controller = createHealthController(healthService);

  router.get('/health', controller.liveness);
  router.get('/ready', controller.readiness);

  return router;
}

module.exports = {
  createHealthRoutes,
};
