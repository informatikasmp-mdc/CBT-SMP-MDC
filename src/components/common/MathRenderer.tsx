import React, { useMemo } from 'react';
import katex from 'katex';

interface MathRendererProps {
  content: string;
  className?: string;
}

type Segment =
  | { kind: 'block-math'; value: string }
  | { kind: 'inline-math'; value: string }
  | { kind: 'text'; value: string };

function tokenizeMath(input: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ kind: 'block-math', value: token.slice(2, -2).trim() });
    } else {
      segments.push({ kind: 'inline-math', value: token.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return segments;
}

function renderFormattedText(text: string, keyPrefix: string): React.ReactNode[] {
  const lines = text.split('\n');
  const nodes: React.ReactNode[] = [];

  lines.forEach((line, lineIdx) => {
    const tokenRegex = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*)/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    const lineParts: React.ReactNode[] = [];
    let partIdx = 0;

    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIdx) {
        lineParts.push(line.slice(lastIdx, match.index));
      }
      const raw = match[0];
      if (raw.startsWith('**') && raw.endsWith('**')) {
        lineParts.push(
          <strong key={`${keyPrefix}-b-${lineIdx}-${partIdx++}`} className="font-semibold text-slate-950">
            {raw.slice(2, -2)}
          </strong>
        );
      } else if (raw.startsWith('__') && raw.endsWith('__')) {
        lineParts.push(
          <span key={`${keyPrefix}-u-${lineIdx}-${partIdx++}`} className="underline decoration-slate-400 underline-offset-2">
            {raw.slice(2, -2)}
          </span>
        );
      } else if (raw.startsWith('*') && raw.endsWith('*')) {
        lineParts.push(
          <em key={`${keyPrefix}-i-${lineIdx}-${partIdx++}`} className="italic">
            {raw.slice(1, -1)}
          </em>
        );
      }
      lastIdx = tokenRegex.lastIndex;
    }

    if (lastIdx < line.length) {
      lineParts.push(line.slice(lastIdx));
    }

    nodes.push(
      <React.Fragment key={`${keyPrefix}-l-${lineIdx}`}>
        {lineParts}
        {lineIdx < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });

  return nodes;
}

function isPipeTableSeparator(line: string): boolean {
  const cleaned = line.trim();
  if (!cleaned.includes('|')) return false;
  const cells = cleaned
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitPipeRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

type PromptChunk =
  | { kind: 'text'; value: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

function splitPromptChunks(input: string): PromptChunk[] {
  const lines = (input || '').replace(/\r\n/g, '\n').split('\n');
  const chunks: PromptChunk[] = [];
  let textBuf: string[] = [];
  let i = 0;

  const flushText = () => {
    if (textBuf.length > 0) {
      chunks.push({ kind: 'text', value: textBuf.join('\n') });
      textBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.includes('|') && i + 1 < lines.length && isPipeTableSeparator(lines[i + 1])) {
      flushText();
      const headers = splitPipeRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const cells = splitPipeRow(lines[i]);
        while (cells.length < headers.length) cells.push('');
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      chunks.push({ kind: 'table', headers, rows });
      continue;
    }

    if (
      line.includes('\t') &&
      line.split('\t').length >= 2 &&
      i + 1 < lines.length &&
      lines[i + 1].includes('\t') &&
      lines[i + 1].split('\t').length >= 2
    ) {
      flushText();
      const tsvRows: string[][] = [];
      while (i < lines.length && lines[i].includes('\t') && lines[i].split('\t').length >= 2) {
        tsvRows.push(lines[i].split('\t').map((c) => c.trim()));
        i += 1;
      }
      const colCount = Math.max(...tsvRows.map((r) => r.length));
      const headers = tsvRows[0].map((c, idx) => c || `Kolom ${idx + 1}`);
      while (headers.length < colCount) headers.push(`Kolom ${headers.length + 1}`);
      const rows = tsvRows.slice(1).map((r) => {
        const copy = [...r];
        while (copy.length < colCount) copy.push('');
        return copy.slice(0, colCount);
      });
      chunks.push({ kind: 'table', headers, rows });
      continue;
    }

    textBuf.push(line);
    i += 1;
  }

  flushText();
  return chunks;
}

const MathTextChunk: React.FC<{ content: string }> = ({ content }) => {
  const segments = useMemo(() => tokenizeMath(content || ''), [content]);
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'block-math') {
          const html = katex.renderToString(seg.value, {
            displayMode: true,
            throwOnError: false,
            trust: false,
            strict: false,
          });
          return (
            <div
              key={idx}
              className="my-2.5 overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        if (seg.kind === 'inline-math') {
          const html = katex.renderToString(seg.value, {
            displayMode: false,
            throwOnError: false,
            trust: false,
            strict: false,
          });
          return (
            <span
              key={idx}
              className="inline-block align-middle mx-0.5"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return <React.Fragment key={idx}>{renderFormattedText(seg.value, `seg-${idx}`)}</React.Fragment>;
      })}
    </>
  );
};

export const MathRenderer: React.FC<MathRendererProps> = ({ content, className = '' }) => {
  const isInline = className.includes('inline');
  const chunks = useMemo(
    () => (isInline ? [{ kind: 'text' as const, value: content || '' }] : splitPromptChunks(content || '')),
    [content, isInline]
  );

  if (isInline) {
    return (
      <span className={`leading-relaxed break-words ${className}`}>
        <MathTextChunk content={content || ''} />
      </span>
    );
  }

  return (
    <div className={`leading-relaxed break-words space-y-2.5 ${className}`}>
      {chunks.map((chunk, idx) => {
        if (chunk.kind === 'table') {
          return (
            <div key={idx} className="overflow-x-auto rounded-lg border border-slate-200 my-2">
              <table className="w-full text-left text-sm border-collapse">
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr>
                    {chunk.headers.map((header, hIdx) => (
                      <th
                        key={hIdx}
                        className="px-3 py-2 text-xs font-bold text-slate-800 border-r last:border-r-0 border-slate-200"
                      >
                        <MathTextChunk content={header} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {chunk.rows.map((row, rIdx) => (
                    <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-3 py-2 text-slate-800 border-r last:border-r-0 border-slate-200 align-top"
                        >
                          <MathTextChunk content={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <div key={idx}>
            <MathTextChunk content={chunk.value} />
          </div>
        );
      })}
    </div>
  );
};
