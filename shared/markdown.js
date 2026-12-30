/**
 * Safe Markdown renderer for model output.
 *
 * - Builds DOM nodes directly (no innerHTML for model text).
 * - Renders LaTeX locally with the bundled KaTeX build.
 * - Supports the constructs common answer models produce: headings, bold,
 *   lists, tables, blockquotes, code and inline / display math.
 */
import katex from '../vendor/katex/katex.mjs';

const PH_OPEN = '\uE000';
const PH_CLOSE = '\uE001';
const PH_SPLIT = /\uE000(\d+)\uE001/;
const MATH_CACHE_LIMIT = 256;
const mathCache = new Map();

function trimTex(tex) {
  return String(tex || '')
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .trim();
}

/**
 * Render one TeX expression into a self-contained inline span. Results are
 * cloned from a small cache: during streaming the same formulas are drawn on
 * many animation frames and re-running the parser every time is wasteful.
 */
function mathNode(tex, displayMode) {
  const source = trimTex(tex);
  const key = `${displayMode ? 'D' : 'I'}:${source}`;
  const cached = mathCache.get(key);
  if (cached) {
    if (mathCache.size > 1) {
      mathCache.delete(key);
      mathCache.set(key, cached);
    }
    return cached.cloneNode(true);
  }

  const wrap = document.createElement('span');
  wrap.className = displayMode ? 'math-inline math-display' : 'math-inline';
  wrap.setAttribute('data-tex', source);
  try {
    katex.render(source, wrap, {
      displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch (error) {
    wrap.className = 'math-inline math-fallback';
    wrap.textContent = displayMode ? `\\[${source}\\]` : `\\(${source}\\)`;
    wrap.title = `公式语法无法渲染：${error?.message || '未知错误'}`;
  }
  if (mathCache.size >= MATH_CACHE_LIMIT) {
    mathCache.delete(mathCache.keys().next().value);
  }
  mathCache.set(key, wrap);
  return wrap.cloneNode(true);
}

/**
 * Protect inline code and math before markdown regexes run. Each protected
 * piece becomes a private-use placeholder that the inline parser swaps back
 * for a real DOM node. This prevents emphasis parsing from eating underscores
 * and asterisks inside formulas.
 */
function protectInline(source) {
  const slots = [];
  const add = (slot) => {
    slots.push(slot);
    return `${PH_OPEN}${slots.length - 1}${PH_CLOSE}`;
  };

  // Strip our private-use markers if model text happens to contain them so
  // they cannot address an unintended placeholder slot.
  let text = String(source || '').replace(/[\uE000\uE001]/g, '');

  // Inline code wins over math delimiters inside the code span.
  text = text.replace(/`([^`\n]+)`/g, (_, code) => add({ kind: 'code', text: code }));

  // \( ... \) and \[ ... \] are the delimiters most answer models emit.
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, tex) =>
    add({ kind: 'math', tex, displayMode: false }),
  );
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, tex) =>
    add({ kind: 'math', tex, displayMode: true }),
  );
  // Standard Markdown math delimiters.
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) =>
    add({ kind: 'math', tex, displayMode: true }),
  );
  text = text.replace(
    /(^|[^\\])\$(?!\s)([^$\n]+?)(?<!\\)\$(?!\d)/g,
    (match, lead, tex) => lead + add({ kind: 'math', tex, displayMode: false }),
  );

  return { text, slots };
}

function appendTextWithSlots(parent, text, slots) {
  const parts = String(text).split(PH_SPLIT);
  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 0) {
      if (parts[i]) parent.appendChild(document.createTextNode(parts[i]));
      continue;
    }
    const slot = slots[Number(parts[i])];
    if (!slot) continue;
    if (slot.kind === 'code') {
      const code = document.createElement('code');
      code.textContent = slot.text;
      parent.appendChild(code);
    } else {
      parent.appendChild(mathNode(slot.tex, slot.displayMode));
    }
  }
}

function appendInline(parent, source, slots) {
  let text = String(source || '');
  let activeSlots = slots;
  if (!activeSlots) {
    const protectedData = protectInline(text);
    text = protectedData.text;
    activeSlots = protectedData.slots;
  }

  // A fresh regex per call keeps recursive inline parsing (bold within bold,
  // math inside link text, etc.) from sharing and corrupting lastIndex.
  const pattern =
    /\*\*([^*\n]+)\*\*|__([^_\n]+)__|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*([^*\n]+)\*/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) {
      appendTextWithSlots(parent, text.slice(last, match.index), activeSlots);
    }
    if (match[1] !== undefined || match[2] !== undefined) {
      const strong = document.createElement('strong');
      appendInline(strong, match[1] ?? match[2], activeSlots);
      parent.appendChild(strong);
    } else if (match[3] !== undefined) {
      const link = document.createElement('a');
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.href = match[4];
      appendInline(link, match[3], activeSlots);
      parent.appendChild(link);
    } else if (match[5] !== undefined) {
      const em = document.createElement('em');
      appendInline(em, match[5], activeSlots);
      parent.appendChild(em);
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) appendTextWithSlots(parent, text.slice(last), activeSlots);
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function isBoldOnlyLine(trimmed) {
  return /^\*\*[^*\n]+\*\*[：:]?$/.test(trimmed);
}

function isAnswerLine(trimmed) {
  return /^(?:\*\*)?\s*(?:正确)?答案\s*(?:是|为)?\s*[:：]/.test(trimmed);
}

function isBlockMathStart(trimmed) {
  return (
    /^\$\$/.test(trimmed) ||
    /^\\\[/.test(trimmed) ||
    /^\\begin\{[^}]+\}/.test(trimmed)
  );
}

/**
 * Detect display-math blocks that open on their own line. Single-line math is
 * also supported; when delimiters don't balance cleanly we return null and let
 * the inline parser deal with it.
 */
function readDisplayMath(lines, start) {
  const first = lines[start].trim();

  if (first.startsWith('$$')) {
    if (first.length >= 4 && first.endsWith('$$') && !first.slice(2, -2).includes('$$')) {
      return { tex: first.slice(2, -2), next: start + 1 };
    }
    if (first.length >= 4 && first.endsWith('$$') && first.slice(2, -2).includes('$$')) {
      // More than one inline $$ pair on a single line; let the inline parser
      // handle both instead of feeding the whole line to KaTeX.
      return null;
    }
    if (first.slice(2).includes('$$')) return null;
    const body = [];
    if (first.length > 2) body.push(first.slice(2));
    for (let j = start + 1; j < lines.length; j += 1) {
      const current = lines[j].trim();
      if (current.endsWith('$$')) {
        const before = current.slice(0, -2);
        if (before) body.push(before);
        return { tex: body.join('\n'), next: j + 1 };
      }
      body.push(lines[j]);
    }
    return null;
  }

  if (first.startsWith('\\[')) {
    if (first.endsWith('\\]') && first.length >= 4 && !first.slice(2, -2).includes('\\]')) {
      return { tex: first.slice(2, -2), next: start + 1 };
    }
    if (first.length >= 4 && first.endsWith('\\]') && first.slice(2, -2).includes('\\]')) {
      return null;
    }
    if (first.slice(2).includes('\\]')) return null;
    const body = [];
    if (first.length > 2) body.push(first.slice(2));
    for (let j = start + 1; j < lines.length; j += 1) {
      const current = lines[j].trim();
      const close = current.indexOf('\\]');
      if (close !== -1) {
        if (current.slice(close + 2).trim()) return null;
        const before = current.slice(0, close);
        if (before) body.push(before);
        return { tex: body.join('\n'), next: j + 1 };
      }
      body.push(lines[j]);
    }
    return null;
  }

  const envMatch = /^\\begin\{([^}]+)\}/.exec(first);
  if (envMatch) {
    const end = `\\end{${envMatch[1]}}`;
    const body = [first];
    if (first.endsWith(end)) return { tex: body.join('\n'), next: start + 1 };
    for (let j = start + 1; j < lines.length; j += 1) {
      body.push(lines[j]);
      if (lines[j].trim().endsWith(end)) return { tex: body.join('\n'), next: j + 1 };
    }
    return null;
  }

  return null;
}

function appendDisplayMath(fragment, tex) {
  const block = document.createElement('div');
  block.className = 'math-block';
  block.appendChild(mathNode(tex, true));
  fragment.appendChild(block);
}

function appendParagraph(fragment, text, { answer = false } = {}) {
  const p = document.createElement('p');
  if (answer) p.className = 'answer-line';
  appendInline(p, text);
  fragment.appendChild(p);
}

/**
 * @param {string} markdown
 * @returns {DocumentFragment}
 */
export function renderMarkdown(markdown) {
  const fragment = document.createDocumentFragment();
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block.
    if (/^```/.test(trimmed)) {
      const info = trimmed.slice(3).trim().toLowerCase();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      if (['latex', 'tex', 'katex', 'math'].includes(info)) {
        // Some models wrap a formula in a code fence despite instructions.
        // Treat explicitly-labelled LaTeX fences as display math, not code.
        appendDisplayMath(fragment, codeLines.join('\n'));
        continue;
      }
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      fragment.appendChild(pre);
      continue;
    }

    // Display math on its own line: \[ ... \], $$ ... $$, or a bare LaTeX
    // environment such as \begin{aligned} ... \end{aligned}.
    const mathBlock = readDisplayMath(lines, i);
    if (mathBlock) {
      appendDisplayMath(fragment, mathBlock.tex);
      i = mathBlock.next;
      continue;
    }

    // Heading.
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(6, heading[1].length + 1);
      const node = document.createElement(`h${level}`);
      appendInline(node, heading[2]);
      fragment.appendChild(node);
      i += 1;
      continue;
    }

    // A standalone bold line is how many answer models write section labels.
    if (isBoldOnlyLine(trimmed)) {
      if (isAnswerLine(trimmed)) {
        appendParagraph(fragment, trimmed, { answer: true });
      } else {
        const heading = document.createElement('h3');
        heading.className = 'section-heading';
        appendInline(heading, trimmed);
        fragment.appendChild(heading);
      }
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      fragment.appendChild(document.createElement('hr'));
      i += 1;
      continue;
    }

    // Markdown table.
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const table = document.createElement('table');
      const thead = document.createElement('thead');
      const headerRow = document.createElement('tr');
      for (const cellText of headers) {
        const th = document.createElement('th');
        appendInline(th, cellText);
        headerRow.appendChild(th);
      }
      thead.appendChild(headerRow);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i]);
        const row = document.createElement('tr');
        for (let c = 0; c < headers.length; c += 1) {
          const td = document.createElement('td');
          appendInline(td, cells[c] ?? '');
          row.appendChild(td);
        }
        tbody.appendChild(row);
        i += 1;
      }
      table.appendChild(tbody);
      fragment.appendChild(table);
      continue;
    }

    // Unordered list.
    if (/^\s*[-*+•]\s+/.test(line)) {
      const list = document.createElement('ul');
      while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInline(li, lines[i].replace(/^\s*[-*+•]\s+/, ''));
        list.appendChild(li);
        i += 1;
      }
      fragment.appendChild(list);
      continue;
    }

    // Ordered list.
    if (/^\s*\d+[.)、]\s+/.test(line)) {
      const list = document.createElement('ol');
      while (i < lines.length && /^\s*\d+[.)、]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInline(li, lines[i].replace(/^\s*\d+[.)、]\s+/, ''));
        list.appendChild(li);
        i += 1;
      }
      fragment.appendChild(list);
      continue;
    }

    // Blockquote.
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const quote = document.createElement('blockquote');
      appendParagraph(quote, quoteLines.join('\n'));
      fragment.appendChild(quote);
      continue;
    }

    // Paragraph: collect until a blank line or a block starter.
    const paragraphLines = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrim = next.trim();
      if (!nextTrim) break;
      if (
        /^```/.test(nextTrim) ||
        /^#{1,6}\s+/.test(nextTrim) ||
        isBlockMathStart(nextTrim) ||
        isBoldOnlyLine(nextTrim) ||
        /^\s*[-*+•]\s+/.test(next) ||
        /^\s*\d+[.)、]\s+/.test(next) ||
        /^>\s?/.test(nextTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        (nextTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paragraphLines.push(next);
      i += 1;
    }
    const paragraphText = paragraphLines.join('\n');
    const answer = paragraphLines.length === 1 && isAnswerLine(paragraphText.trim());
    appendParagraph(fragment, paragraphText, { answer });
  }

  return fragment;
}
