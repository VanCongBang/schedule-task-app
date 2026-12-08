const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { TaskExecutionError } = require('../../../common/errors');
const { resolveSafePath } = require('./path-guard');

function createFileReadHandler({ allowedDataDir }) {
  return {
    async execute(task, { signal, logger }) {
      const { filePath, encoding = 'utf8', maxPreviewChars = 500 } = task.payload;
      const resolvedPath = resolveSafePath(allowedDataDir, filePath);

      let stat;
      try {
        stat = await fs.stat(resolvedPath);
      } catch (err) {
        if (err.code === 'ENOENT') {
          throw new TaskExecutionError(
            'FILE_NOT_FOUND',
            `File not found: ${filePath}`,
            { filePath }
          );
        }
        throw err;
      }

      if (!stat.isFile()) {
        throw new TaskExecutionError(
          'INVALID_FILE_TYPE',
          `Path is not a regular file: ${filePath}`,
          { filePath }
        );
      }

      const content = await fs.readFile(resolvedPath, { encoding, signal });
      const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
      const words = content.trim()
        ? content.trim().split(/\s+/).length
        : 0;
      const sha256 = crypto
        .createHash('sha256')
        .update(content, encoding)
        .digest('hex');

      const truncated = content.length > maxPreviewChars;
      const preview = truncated
        ? content.slice(0, maxPreviewChars)
        : content;

      const summary = {
        fileName: path.basename(resolvedPath),
        filePath,
        encoding,
        sizeBytes: stat.size,
        lineCount: lines,
        wordCount: words,
        charCount: content.length,
        sha256,
        modifiedAt: stat.mtime.toISOString(),
        truncated,
        preview,
      };

      logger.info({
        msg: 'FILE_READ completed',
        filePath,
        sizeBytes: stat.size,
        lineCount: lines,
      });

      return summary;
    },
  };
}

module.exports = {
  createFileReadHandler,
};
