/**
 * Utilities for converting pasted HTML (Microsoft Word, Google Docs, Excel, Web)
 * and tab-separated text (TSV) into clean Markdown + Markdown pipe tables.
 */

function cleanCellText(raw: string): string {
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '/')
    .trim();
}

const INLINE_TAGS = new Set([
  'span',
  'a',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'del',
  'sub',
  'sup',
  'font',
  'small',
  'mark',
  'code',
  'abbr',
  'label',
  'br',
  'img',
]);

function isInlineElement(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag.includes(':')) return true; // Office tags like <o:p>, <w:...>
  return INLINE_TAGS.has(tag);
}

function wrapWithSpaces(inner: string, prefix: string, suffix: string): string {
  const leading = /^\s/.test(inner) ? ' ' : '';
  const trailing = /\s$/.test(inner) ? ' ' : '';
  const core = inner.trim();
  if (!core) return inner;
  if (core.startsWith(prefix) && core.endsWith(suffix)) {
    return `${leading}${core}${trailing}`;
  }
  return `${leading}${prefix}${core}${suffix}${trailing}`;
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    // Collapse HTML source line wraps (\r, \n, \t) to spaces just like HTML layout does
    return (node.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[\r\n\t ]+/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') return '\n';
  if (tag === 'style' || tag === 'script' || tag === 'xml' || tag === 'meta' || tag === 'link') {
    return '';
  }

  // Office namespace tags like <o:p>
  if (tag.includes(':')) {
    return Array.from(el.childNodes).map(serializeInlineNode).join('');
  }

  if (tag === 'img') {
    const src = (el.getAttribute('src') || '').trim();
    const alt = (el.getAttribute('alt') || 'Gambar').trim();
    if (/^(https?:\/\/|data:image\/)/i.test(src)) {
      return `![${alt}](${src})`;
    }
    return '';
  }

  const inner = Array.from(el.childNodes).map(serializeInlineNode).join('');
  if (!inner.trim()) return inner;

  const styleAttr = (el.getAttribute('style') || '').toLowerCase();
  const isBoldStyle = /font-weight\s*:\s*(bold|[6-9]00)\b/.test(styleAttr);
  const isItalicStyle = /font-style\s*:\s*italic\b/.test(styleAttr);

  if (tag === 'strong' || tag === 'b' || (tag === 'span' && isBoldStyle)) {
    return wrapWithSpaces(inner, '**', '**');
  }
  if (tag === 'em' || tag === 'i' || (tag === 'span' && isItalicStyle)) {
    return wrapWithSpaces(inner, '*', '*');
  }
  if (tag === 'u') {
    return wrapWithSpaces(inner, '__', '__');
  }
  if (tag === 'sup') return `^${inner.trim()}`;
  if (tag === 'sub') return `_${inner.trim()}`;

  return inner;
}

function serializeTableElement(tableEl: HTMLTableElement): string {
  const rowEls = Array.from(
    tableEl.rows ||
      tableEl.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr, :scope > tr')
  );

  // Detect 1x1 layout wrapper box (very common in Word stimulus callouts)
  if (rowEls.length === 1 && rowEls[0].cells.length === 1) {
    const onlyCell = rowEls[0].cells[0];
    const hasNestedBlockOrTable = Boolean(
      onlyCell.querySelector('table, p, div, ul, ol, h1, h2, h3, h4')
    );
    if (hasNestedBlockOrTable) {
      return serializeBlockChildren(onlyCell);
    }
  }

  const parsedRows: string[][] = [];

  for (const tr of rowEls) {
    const cells = Array.from(tr.children).filter(
      (c) => c.tagName.toLowerCase() === 'td' || c.tagName.toLowerCase() === 'th'
    ) as HTMLTableCellElement[];
    if (cells.length === 0) continue;

    const rowValues: string[] = [];
    for (const cell of cells) {
      const span = Math.max(1, Math.min(8, Number(cell.getAttribute('colspan') || 1)));
      const cellText = cleanCellText(serializeInlineNode(cell));
      rowValues.push(cellText || '-');
      for (let s = 1; s < span; s++) {
        rowValues.push('');
      }
    }
    if (rowValues.length > 0) {
      parsedRows.push(rowValues);
    }
  }

  if (parsedRows.length === 0) return '';

  const colCount = Math.max(...parsedRows.map((r) => r.length));
  if (colCount === 0) return '';

  const normalizedRows = parsedRows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy.slice(0, colCount);
  });

  const header = normalizedRows[0].map((c, idx) => (c.trim() ? c.trim() : `Kolom ${idx + 1}`));
  const sep = header.map(() => '---');
  const bodyRows = normalizedRows.slice(1);

  const mdLines = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...bodyRows.map((r) => `| ${r.map((c) => c.trim() || '-').join(' | ')} |`),
  ];
  return mdLines.join('\n');
}

function serializeListElement(listEl: HTMLElement, ordered: boolean, depth = 0): string {
  const items = Array.from(listEl.children).filter(
    (c) => c.tagName.toLowerCase() === 'li'
  ) as HTMLElement[];
  const listType = (listEl.getAttribute('type') || '').trim();
  const lines: string[] = [];

  items.forEach((li, idx) => {
    const nestedLists = Array.from(li.children).filter((c) => {
      const t = c.tagName.toLowerCase();
      return t === 'ul' || t === 'ol';
    }) as HTMLElement[];

    const clone = li.cloneNode(true) as HTMLElement;
    Array.from(clone.children).forEach((c) => {
      const t = c.tagName.toLowerCase();
      if (t === 'ul' || t === 'ol') c.remove();
    });

    const text = serializeInlineNode(clone).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
    if (text) {
      let prefix = '- ';
      if (ordered) {
        if (listType === 'A' || (depth === 1 && !listType)) {
          prefix = `${String.fromCharCode(65 + idx)}. `;
        } else if (listType === 'a') {
          prefix = `${String.fromCharCode(97 + idx)}. `;
        } else {
          prefix = `${idx + 1}. `;
        }
      }
      const alreadyPrefixed = /^([A-Ha-h]|[0-9]{1,3})[.)]\s+/.test(text);
      lines.push(alreadyPrefixed ? text : `${prefix}${text}`);
    }

    for (const sub of nestedLists) {
      const subText = serializeListElement(sub, sub.tagName.toLowerCase() === 'ol', depth + 1);
      if (subText) lines.push(subText);
    }
  });

  return lines.join('\n');
}

interface SerializedBlock {
  kind: 'para' | 'spaced' | 'blank';
  text: string;
}

function normalizeInlineBlockText(raw: string): string {
  return raw
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function serializeBlockChildren(container: Node): string {
  const blocks: SerializedBlock[] = [];
  let inlineBuf = '';

  const flushInlineBuf = () => {
    const cleaned = normalizeInlineBlockText(inlineBuf);
    inlineBuf = '';
    if (cleaned) {
      blocks.push({ kind: 'para', text: cleaned });
    }
  };

  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      inlineBuf += serializeInlineNode(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;

    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'style' || tag === 'script' || tag === 'xml' || tag === 'meta' || tag === 'link') {
      continue;
    }

    if (isInlineElement(el)) {
      inlineBuf += serializeInlineNode(el);
      continue;
    }

    flushInlineBuf();

    if (tag === 'table') {
      const mdTable = serializeTableElement(el as HTMLTableElement);
      if (mdTable) blocks.push({ kind: 'spaced', text: mdTable });
      continue;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const headingText = normalizeInlineBlockText(serializeInlineNode(el)).replace(/\n+/g, ' ');
      if (headingText) {
        const cleanHeading = headingText.replace(/^\*\*(.+)\*\*$/, '$1');
        blocks.push({ kind: 'spaced', text: `### ${cleanHeading}` });
      }
      continue;
    }

    if (tag === 'ul') {
      const ulText = serializeListElement(el, false, 0);
      if (ulText) blocks.push({ kind: 'spaced', text: ulText });
      continue;
    }

    if (tag === 'ol') {
      const olText = serializeListElement(el, true, 0);
      if (olText) blocks.push({ kind: 'spaced', text: olText });
      continue;
    }

    if (tag === 'p' || tag === 'blockquote' || tag === 'section' || tag === 'article' || tag === 'div') {
      if (el.querySelector('table, ul, ol, h1, h2, h3, h4, p, div')) {
        const nested = serializeBlockChildren(el);
        if (nested) {
          blocks.push({
            kind: nested.includes('| --- |') || nested.startsWith('### ') ? 'spaced' : 'para',
            text: nested,
          });
        }
      } else {
        const text = normalizeInlineBlockText(serializeInlineNode(el));
        if (text) {
          blocks.push({ kind: 'para', text });
        } else if (blocks.length > 0 && blocks[blocks.length - 1].kind !== 'blank') {
          blocks.push({ kind: 'blank', text: '' });
        }
      }
      continue;
    }

    const fallback = normalizeInlineBlockText(serializeInlineNode(el));
    if (fallback) blocks.push({ kind: 'para', text: fallback });
  }

  flushInlineBuf();

  // Trim trailing blanks
  while (blocks.length > 0 && blocks[blocks.length - 1].kind === 'blank') {
    blocks.pop();
  }

  let out = '';
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (cur.kind === 'blank') continue;
    if (!out) {
      out = cur.text;
      continue;
    }
    const prev = blocks[i - 1];
    const needsDoubleBreak =
      prev.kind === 'blank' || prev.kind === 'spaced' || cur.kind === 'spaced';
    out += (needsDoubleBreak ? '\n\n' : '\n') + cur.text;
  }

  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function convertHtmlToRichMarkdown(html: string): string {
  if (!html || !html.trim()) return '';
  // Unwrap Word conditional list markers <!--[if !supportLists]-->...<!--[endif]--> while stripping Office XML/VML comments
  const cleanedHtml = html
    .replace(/<!--\[if\s+!supportLists\]-->([\s\S]*?)<!--\[endif\]-->/gi, '$1')
    .replace(/<!\[if\s+!supportLists\]>([\s\S]*?)<!\[endif\]>/gi, '$1')
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const parser = new DOMParser();
  const doc = parser.parseFromString(cleanedHtml, 'text/html');
  return serializeBlockChildren(doc.body);
}

/**
 * Detects contiguous blocks of tab-separated lines (2+ rows, 2+ columns per row)
 * and converts each block into a clean Markdown pipe table.
 */
export function convertTsvTablesInText(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.includes('\t')) {
      const tsvBlock: string[][] = [];
      let j = i;
      while (j < lines.length && lines[j].includes('\t')) {
        const cols = lines[j].split('\t').map((c) => cleanCellText(c));
        if (cols.length >= 2) {
          tsvBlock.push(cols);
          j++;
        } else {
          break;
        }
      }

      if (tsvBlock.length >= 2) {
        const colCount = Math.max(...tsvBlock.map((r) => r.length));
        const normalized = tsvBlock.map((r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push('');
          return copy.slice(0, colCount);
        });
        const headers = normalized[0].map((c, idx) => (c ? c : `Kolom ${idx + 1}`));
        const sep = headers.map(() => '---');
        if (out.length > 0 && out[out.length - 1].trim() !== '') {
          out.push('');
        }
        out.push(`| ${headers.join(' | ')} |`);
        out.push(`| ${sep.join(' | ')} |`);
        for (const bodyRow of normalized.slice(1)) {
          out.push(`| ${bodyRow.map((c) => c || '-').join(' | ')} |`);
        }
        if (j < lines.length && lines[j].trim() !== '') {
          out.push('');
        }
        i = j;
        continue;
      }
    }

    out.push(line);
    i++;
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function hasTabSeparatedTable(raw: string): boolean {
  const lines = (raw || '').replace(/\r\n/g, '\n').split('\n');
  let consecutive = 0;
  for (const line of lines) {
    if (line.includes('\t') && line.split('\t').length >= 2) {
      consecutive++;
      if (consecutive >= 2) return true;
    } else {
      consecutive = 0;
    }
  }
  return false;
}

/**
 * Inspects clipboardData on paste. Returns converted Markdown if the clipboard
 * contains an HTML table, rich Word/Docs HTML, or tab-separated table rows.
 * Returns null when standard plain-text paste should proceed untouched.
 */
export function convertClipboardToRichMarkdown(clipboardData: DataTransfer | null): string | null {
  if (!clipboardData) return null;

  const html = clipboardData.getData('text/html') || '';
  const plain = clipboardData.getData('text/plain') || '';

  const hasHtmlTable = /<table[\s>]/i.test(html);
  const hasRichMarkup =
    /<(table|strong|b|em|i|ul|ol|h[1-4]|img|p)[\s>]/i.test(html) ||
    /font-(weight|style)\s*:/i.test(html);

  if (hasHtmlTable || (hasRichMarkup && html.trim().length > 0)) {
    const converted = convertTsvTablesInText(convertHtmlToRichMarkdown(html));
    if (converted.trim()) {
      return converted;
    }
  }

  if (hasTabSeparatedTable(plain)) {
    return convertTsvTablesInText(plain);
  }

  return null;
}
