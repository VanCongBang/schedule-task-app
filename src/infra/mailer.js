const nodemailer = require('nodemailer');

function createMailer(smtpConfig) {
  const isMock = smtpConfig.mode === 'mock';

  const transporter = isMock
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
        host: smtpConfig.host,
        port: smtpConfig.port,
        secure: Boolean(smtpConfig.secure),
        ...(smtpConfig.user
          ? {
              auth: {
                user: smtpConfig.user,
                pass: smtpConfig.pass || '',
              },
            }
          : {}),
      });

  async function sendMail(mailOptions) {
    const options = {
      from: mailOptions.from || smtpConfig.from,
      to: mailOptions.to,
      ...(mailOptions.cc && mailOptions.cc.length ? { cc: mailOptions.cc } : {}),
      ...(mailOptions.bcc && mailOptions.bcc.length ? { bcc: mailOptions.bcc } : {}),
      subject: mailOptions.subject,
      ...(mailOptions.isHtml ? { html: mailOptions.body } : { text: mailOptions.body }),
    };

    const info = await transporter.sendMail(options);
    return {
      messageId: info.messageId || null,
      accepted: info.accepted || [],
      rejected: info.rejected || [],
      response: info.response || null,
    };
  }

  return {
    mode: smtpConfig.mode,
    sendMail,
  };
}

module.exports = {
  createMailer,
};
