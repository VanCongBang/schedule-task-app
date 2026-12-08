function createHealthController(healthService) {
  return {
    liveness(_req, res) {
      return res.status(200).json(healthService.getLiveness());
    },

    async readiness(_req, res) {
      const result = await healthService.getReadiness();
      return res.status(result.ready ? 200 : 503).json(result.body);
    },
  };
}

module.exports = {
  createHealthController,
};
