const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yamljs');

const { correlationIdMiddleware } = require('./common/correlation-middleware');
const {
  notFoundMiddleware,
  errorMiddleware,
} = require('./common/error-middleware');
const { createHealthRoutes } = require('./modules/health/health.routes');
const { createScheduleRoutes } = require('./modules/schedules/schedule.routes');

function createApp({
  scheduleService,
  healthService,
  openApiPath = path.resolve(__dirname, '../docs/openapi.yaml'),
}) {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use(correlationIdMiddleware);

  if (openApiPath && fs.existsSync(openApiPath)) {
    const openApiSpec = YAML.load(openApiPath);
    app.get('/api-docs.json', (_req, res) => {
      res.status(200).json(openApiSpec);
    });
    app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
  }

  app.use('/', createHealthRoutes(healthService));
  app.use('/api/schedules', createScheduleRoutes(scheduleService));

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

module.exports = {
  createApp,
};
