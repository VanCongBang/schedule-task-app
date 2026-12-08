const crypto = require('crypto');

function createEmailHandler({ repository, mailer }) {
  return {
    async execute(task, { executionId, correlationId, logger }) {
      const { recipients, cc, bcc, subject, body, isHtml, from } = task.payload;
      const sentAt = new Date();

      try {
        const mailResult = await mailer.sendMail({
          from,
          to: recipients,
          cc,
          bcc,
          subject,
          body,
          isHtml,
        });

        await repository.saveEmailLog({
          id: crypto.randomUUID(),
          taskId: task.id,
          executionId,
          recipients,
          subject,
          status: 'sent',
          providerMessageId: mailResult.messageId,
          errorMessage: null,
          correlationId,
          sentAt,
        });

        logger.info({
          msg: 'EMAIL task delivered',
          recipientsCount: recipients.length,
          subject,
          messageId: mailResult.messageId,
        });

        return {
          status: 'sent',
          recipients,
          subject,
          messageId: mailResult.messageId,
          sentAt: sentAt.toISOString(),
        };
      } catch (err) {
        await repository.saveEmailLog({
          id: crypto.randomUUID(),
          taskId: task.id,
          executionId,
          recipients,
          subject,
          status: 'failed',
          providerMessageId: null,
          errorMessage: err.message,
          correlationId,
          sentAt,
        });

        logger.error({
          msg: 'EMAIL task delivery failed',
          recipientsCount: recipients.length,
          subject,
          error: err.message,
        });

        throw err;
      }
    },
  };
}

module.exports = {
  createEmailHandler,
};
