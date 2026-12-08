const fs = require('fs/promises');
const path = require('path');
const { TaskExecutionError } = require('../../../common/errors');
const { resolveSafePath } = require('./path-guard');

function lookupPath(obj, dotPath) {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = dotPath.split('.');
  let current = obj;

  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function resolveValue(keyPath, data, defaults) {
  const fromData = lookupPath(data, keyPath);
  if (fromData !== undefined) return { found: true, value: fromData };
  const fromDefaults = lookupPath(defaults, keyPath);
  if (fromDefaults !== undefined) return { found: true, value: fromDefaults };
  return { found: false, value: undefined };
}

function fillTemplateNode(node, data, defaults, stats) {
  if (typeof node === 'string') {
    const exactMatch = node.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (exactMatch) {
      const key = exactMatch[1];
      const resolved = resolveValue(key, data, defaults);
      if (resolved.found) {
        stats.placeholdersResolved += 1;
        return resolved.value;
      }
      stats.missingFields.add(key);
      return node;
    }

    return node.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key) => {
      const resolved = resolveValue(key, data, defaults);
      if (resolved.found) {
        stats.placeholdersResolved += 1;
        return resolved.value === null || resolved.value === undefined
          ? ''
          : String(resolved.value);
      }
      stats.missingFields.add(key);
      return match;
    });
  }

  if (Array.isArray(node)) {
    return node.map((item) => fillTemplateNode(item, data, defaults, stats));
  }

  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = fillTemplateNode(v, data, defaults, stats);
    }
    return out;
  }

  return node;
}

function createFormFillHandler({ allowedDataDir }) {
  return {
    async execute(task, { signal, logger }) {
      const {
        template,
        templatePath,
        data,
        defaults = {},
        strict = true,
        outputFile,
      } = task.payload;

      let loadedTemplate = template;
      if (!loadedTemplate && templatePath) {
        const resolvedTemplatePath = resolveSafePath(allowedDataDir, templatePath);
        const raw = await fs.readFile(resolvedTemplatePath, {
          encoding: 'utf8',
          signal,
        });
        loadedTemplate = JSON.parse(raw);
      }

      const stats = {
        placeholdersResolved: 0,
        missingFields: new Set(),
      };

      const filledData = fillTemplateNode(loadedTemplate, data, defaults, stats);
      const missingFields = Array.from(stats.missingFields);

      if (strict && missingFields.length > 0) {
        throw new TaskExecutionError(
          'MISSING_TEMPLATE_FIELDS',
          `Missing required template fields: ${missingFields.join(', ')}`,
          { missingFields }
        );
      }

      let savedOutputFile = null;
      if (outputFile) {
        const resolvedOut = resolveSafePath(allowedDataDir, outputFile);
        await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
        await fs.writeFile(
          resolvedOut,
          JSON.stringify(filledData, null, 2),
          { encoding: 'utf8', signal }
        );
        savedOutputFile = outputFile;
      }

      logger.info({
        msg: 'FORM_FILL completed',
        placeholdersResolved: stats.placeholdersResolved,
        missingFieldsCount: missingFields.length,
        outputFile: savedOutputFile,
      });

      return {
        filledData,
        placeholdersResolved: stats.placeholdersResolved,
        missingFields,
        outputFile: savedOutputFile,
      };
    },
  };
}

module.exports = {
  createFormFillHandler,
};
