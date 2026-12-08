function createHealthService({ checkDatabase, scheduler, schedulerEnabled }) {
  return {
    getLiveness() {
      return {
        ok: true,
        status: 'alive',
        service: 'schedule-task-app',
        uptimeSec: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      };
    },

    async getReadiness() {
      let dbUp = false;
      let dbError = null;

      try {
        await checkDatabase();
        dbUp = true;
      } catch (err) {
        dbError = err.message;
      }

      const schedulerStatus = !schedulerEnabled
        ? 'disabled'
        : scheduler?.isRunning()
        ? 'running'
        : 'stopped';

      const isReady =
        dbUp && (!schedulerEnabled || schedulerStatus === 'running');

      return {
        ready: isReady,
        body: {
          ok: isReady,
          status: isReady ? 'ready' : 'not_ready',
          checks: {
            database: dbUp ? 'up' : 'down',
            scheduler: schedulerStatus,
            ...(dbError ? { databaseError: dbError } : {}),
          },
          timestamp: new Date().toISOString(),
        },
      };
    },
  };
}

module.exports = {
  createHealthService,
};
