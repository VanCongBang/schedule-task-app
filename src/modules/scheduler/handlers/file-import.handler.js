const fs = require('fs/promises');
const path = require('path');
const { TaskExecutionError } = require('../../../common/errors');
const { resolveSafePath } = require('./path-guard');

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseCsvContent(content) {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];

  const headers = parseCsvLine(lines[0]);
  const records = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]);
    const row = {};
    headers.forEach((header, idx) => {
      row[header || `col_${idx}`] = values[idx] !== undefined ? values[idx] : '';
    });
    records.push(row);
  }

  return records;
}

function parseRecordsByFormat(content, format) {
  if (format === 'csv') {
    return parseCsvContent(content);
  }

  if (format === 'ndjson') {
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return lines.map((line) => JSON.parse(line));
  }

  if (format === 'json') {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') return [parsed];
    throw new Error('JSON file must contain an object or an array of objects');
  }

  throw new Error(`Unsupported import format: ${format}`);
}

function detectFormat(filePath, explicitFormat) {
  if (explicitFormat) return explicitFormat.toLowerCase();
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  if (ext === 'csv' || ext === 'json' || ext === 'ndjson') {
    return ext;
  }
  throw new Error(`Cannot infer format from extension '${ext || 'none'}'`);
}

function createFileImportHandler({ allowedDataDir, repository }) {
  return {
    async execute(task, { executionId, signal, logger }) {
      const { files, continueOnError = true } = task.payload;
      const fileResults = [];
      let succeededFiles = 0;
      let failedFiles = 0;
      let totalRecordsImported = 0;

      for (const item of files) {
        if (signal?.aborted) {
          throw signal.reason || new TaskExecutionError('ABORTED', 'Task aborted');
        }

        const filePath = typeof item === 'string' ? item : item.path;
        const explicitFormat = typeof item === 'string' ? undefined : item.format;

        try {
          const resolvedPath = resolveSafePath(allowedDataDir, filePath);
          const format = detectFormat(filePath, explicitFormat);
          const raw = await fs.readFile(resolvedPath, { encoding: 'utf8', signal });
          const records = parseRecordsByFormat(raw, format);

          const importedCount = await repository.saveImportedRecords(
            task.id,
            executionId,
            filePath,
            records
          );

          succeededFiles += 1;
          totalRecordsImported += importedCount;
          fileResults.push({
            file: filePath,
            format,
            status: 'success',
            recordCount: importedCount,
          });
        } catch (err) {
          failedFiles += 1;
          fileResults.push({
            file: filePath,
            status: 'failed',
            recordCount: 0,
            error: err.message,
          });

          if (!continueOnError) {
            break;
          }
        }
      }

      const report = {
        totalFiles: files.length,
        succeededFiles,
        failedFiles,
        totalRecordsImported,
        fileResults,
      };

      logger.info({
        msg: 'FILE_IMPORT completed',
        totalFiles: report.totalFiles,
        succeededFiles,
        failedFiles,
        totalRecordsImported,
      });

      if (succeededFiles === 0 || (!continueOnError && failedFiles > 0)) {
        throw new TaskExecutionError(
          'FILE_IMPORT_FAILED',
          `File import failed (${failedFiles}/${files.length} files failed)`,
          report
        );
      }

      return report;
    },
  };
}

module.exports = {
  createFileImportHandler,
  parseCsvContent,
};
