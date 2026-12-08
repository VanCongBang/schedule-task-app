function createScheduleController(scheduleService) {
  return {
    async createSchedule(req, res, next) {
      try {
        const result = await scheduleService.createSchedule(
          req.body,
          req.headers,
          req.correlationId
        );
        const statusCode = result.created ? 201 : 200;
        return res.status(statusCode).json({
          ok: true,
          idempotentReplay: result.idempotentReplay,
          data: result.task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async pushSchedule(req, res, next) {
      try {
        const result = await scheduleService.pushSchedule(
          req.body,
          req.headers,
          req.correlationId
        );
        const statusCode = result.created ? 202 : 200;
        return res.status(statusCode).json({
          ok: true,
          idempotentReplay: result.idempotentReplay,
          data: result.task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async listSchedules(req, res, next) {
      try {
        const result = await scheduleService.listSchedules(req.query);
        return res.status(200).json({
          ok: true,
          data: result.items,
          pagination: result.pagination,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async getScheduleById(req, res, next) {
      try {
        const task = await scheduleService.getScheduleById(req.params.id);
        return res.status(200).json({
          ok: true,
          data: task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async cancelSchedule(req, res, next) {
      try {
        const task = await scheduleService.cancelSchedule(req.params.id);
        return res.status(200).json({
          ok: true,
          data: task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async pauseSchedule(req, res, next) {
      try {
        const task = await scheduleService.pauseSchedule(req.params.id);
        return res.status(200).json({
          ok: true,
          data: task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },

    async resumeSchedule(req, res, next) {
      try {
        const task = await scheduleService.resumeSchedule(req.params.id);
        return res.status(200).json({
          ok: true,
          data: task,
          correlationId: req.correlationId,
        });
      } catch (err) {
        return next(err);
      }
    },
  };
}

module.exports = {
  createScheduleController,
};
