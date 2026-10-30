const fs = require('node:fs');
const path = require('node:path');

const rootDirectory = path.resolve(__dirname, '..');
const sourceDirectory = path.join(rootDirectory, 'src');
const globalCssPath = path.join(sourceDirectory, 'styles.css');
const errors = [];

function collectCssFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      return collectCssFiles(absolutePath);
    }

    return entry.isFile() && entry.name.endsWith('.css')
      ? [absolutePath]
      : [];
  });
}

function lineNumberAt(content, offset) {
  return content.slice(0, offset).split(/\r?\n/).length;
}

function report(filePath, line, message) {
  const relativePath = path.relative(rootDirectory, filePath);
  errors.push(`${relativePath}:${line} ${message}`);
}

function checkBalancedBraces(filePath, content) {
  let depth = 0;

  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === '{') depth += 1;
    if (content[index] === '}') depth -= 1;

    if (depth < 0) {
      report(
        filePath,
        lineNumberAt(content, index),
        'contains an unmatched closing brace.',
      );
      return;
    }
  }

  if (depth !== 0) {
    report(
      filePath,
      content.split(/\r?\n/).length,
      'contains unbalanced braces.',
    );
  }
}

function checkImportantUsage(filePath, content) {
  const pattern = /!important/g;
  let match;

  while ((match = pattern.exec(content)) !== null) {
    const precedingText = content.slice(
      Math.max(0, match.index - 180),
      match.index,
    );

    if (!/important-reason:/i.test(precedingText)) {
      report(
        filePath,
        lineNumberAt(content, match.index),
        'uses !important without an "important-reason:" comment.',
      );
    }
  }
}

function checkDuplicateSelectors(filePath, content) {
  const selectorPattern = /(^|})\s*([^@}{][^{]+)\{/gm;
  const selectors = new Map();
  let match;

  while ((match = selectorPattern.exec(content)) !== null) {
    const selector = match[2].replace(/\s+/g, ' ').trim();
    const line = lineNumberAt(content, match.index + match[1].length);

    if (!selector || selector.includes('%')) continue;

    if (selectors.has(selector)) {
      report(
        filePath,
        line,
        `duplicates selector "${selector}" first declared on line ${selectors.get(selector)}.`,
      );
    } else {
      selectors.set(selector, line);
    }
  }
}

function checkGlobalCssGrowth() {
  if (!fs.existsSync(globalCssPath)) return;

  const content = fs.readFileSync(globalCssPath, 'utf8');
  const surfaceSelectorPattern =
    /^\s*\.(ai-studio|scenario-runner|script-surface|capcut|review-surface|activity-surface|settings-surface)[\w-]*/gm;
  let match;

  while ((match = surfaceSelectorPattern.exec(content)) !== null) {
    report(
      globalCssPath,
      lineNumberAt(content, match.index),
      `contains surface-specific selector "${match[0].trim()}". Move it to a colocated CSS Module.`,
    );
  }
}

const cssFiles = collectCssFiles(sourceDirectory);

for (const filePath of cssFiles) {
  const content = fs.readFileSync(filePath, 'utf8');
  checkBalancedBraces(filePath, content);

  if (filePath.endsWith('.module.css')) {
    checkImportantUsage(filePath, content);
    checkDuplicateSelectors(filePath, content);
  }
}

if (process.env.ENFORCE_CSS_MODULES === '1') {
  checkGlobalCssGrowth();
}

if (errors.length > 0) {
  console.error('CSS architecture check failed:\n');
  errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

console.log(
  `CSS architecture check passed for ${cssFiles.length} CSS file(s).`,
);
