const fs = require('fs');
const path = require('path');
const { TaskExecutionError } = require('../../../common/errors');

function resolveSafePath(allowedDataDir, targetPath) {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new TaskExecutionError(
      'INVALID_FILE_PATH',
      'File path must be a non-empty string'
    );
  }

  const root = path.resolve(allowedDataDir);
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(root, targetPath);

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new TaskExecutionError(
      'PATH_TRAVERSAL_DENIED',
      `Access denied for path outside allowed directory: ${targetPath}`,
      { targetPath }
    );
  }

  if (fs.existsSync(candidate)) {
    const realRoot = fs.existsSync(root) ? fs.realpathSync(root) : root;
    const realCandidate = fs.realpathSync(candidate);
    if (
      realCandidate !== realRoot &&
      !realCandidate.startsWith(realRoot + path.sep)
    ) {
      throw new TaskExecutionError(
        'PATH_TRAVERSAL_DENIED',
        `Symlink target resolves outside allowed directory: ${targetPath}`,
        { targetPath }
      );
    }
  }

  return candidate;
}

module.exports = {
  resolveSafePath,
};
