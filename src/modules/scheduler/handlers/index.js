const { TASK_TYPES } = require('../../schedules/domain/schedule.domain');
const { createFileReadHandler } = require('./file-read.handler');
const { createFileImportHandler } = require('./file-import.handler');
const { createFormFillHandler } = require('./form-fill.handler');
const { createEmailHandler } = require('./email.handler');

function createHandlerRegistry({ allowedDataDir, repository, mailer }) {
  return {
    [TASK_TYPES.FILE_READ]: createFileReadHandler({ allowedDataDir }),
    [TASK_TYPES.FILE_IMPORT]: createFileImportHandler({
      allowedDataDir,
      repository,
    }),
    [TASK_TYPES.FORM_FILL]: createFormFillHandler({ allowedDataDir }),
    [TASK_TYPES.EMAIL]: createEmailHandler({ repository, mailer }),
  };
}

module.exports = {
  createHandlerRegistry,
};
