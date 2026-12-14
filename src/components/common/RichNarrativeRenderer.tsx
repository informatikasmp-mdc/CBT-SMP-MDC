import React, { useMemo, useState } from 'react';
import { ExternalLink, ImageOff, PlayCircle, Video } from 'lucide-react';
import { MathRenderer } from './MathRenderer';

export interface ChartDataPoint {
  label: string;
  value: number;
}

export interface ChartConfig {
  type: 'bar' | 'line' | 'pie';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  data: ChartDataPoint[];
}

type NarrativeBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'chart'; config: ChartConfig }
  | { kind: 'image'; url: string; alt: string }
  | { kind: 'video'; url: string; title: string };

const CHART_PALETTE = [
  '#1e4e8c',
  '#0d9488',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#2563eb',
  '#059669',
  '#db2777',
];

export function sanitizeMediaUrl(raw: string, allowDataImage = false): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface ParsedVideoInfo {
  originalUrl: string;
  kind: 'youtube' | 'gdrive' | 'vimeo' | 'direct' | 'link';
  embedUrl?: string;
}

export function parseVideoUrl(rawUrl: string): ParsedVideoInfo | null {
  const safe = sanitizeMediaUrl(rawUrl, false);
  if (!safe) return null;

  try {
    const url = new URL(safe);
    const host = url.hostname.toLowerCase();

    // YouTube
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      let videoId = '';
      if (host.includes('youtu.be')) {
        videoId = url.pathname.replace(/^\/+/, '').split('/')[0] || '';
      } else if (url.pathname.startsWith('/shorts/')) {
        videoId = url.pathname.replace('/shorts/', '').split('/')[0] || '';
      } else if (url.pathname.startsWith('/embed/')) {
        videoId = url.pathname.replace('/embed/', '').split('/')[0] || '';
      } else {
        videoId = url.searchParams.get('v') || '';
      }
      if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          originalUrl: safe,
          kind: 'youtube',
          embedUrl: `https://www.youtube.com/embed/${videoId}?rel=0`,
        };
      }
    }

    // Google Drive
    if (host.includes('drive.google.com')) {
      const match = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const fileId = match?.[1] || url.searchParams.get('id') || '';
      if (fileId) {
        return {
          originalUrl: safe,
          kind: 'gdrive',
          embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        };
      }
    }

    // Vimeo
    if (host.includes('vimeo.com')) {
      const match = url.pathname.match(/\/(\d+)/);
      if (match?.[1]) {
        return {
          originalUrl: safe,
          kind: 'vimeo',
          embedUrl: `https://player.vimeo.com/video/${match[1]}`,
        };
      }
    }

    // Direct HTML5 video files
    if (/\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(url.pathname)) {
      return {
        originalUrl: safe,
        kind: 'direct',
        embedUrl: safe,
      };
    }

    return { originalUrl: safe, kind: 'link' };
  } catch {
    return null;
  }
}

function isTableSeparatorLine(line: string): boolean {
  const cleaned = line.trim();
  if (!cleaned.includes('|')) return false;
  const cells = cleaned
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function parseNarrativeBlocks(raw: string): NarrativeBlock[] {
  const lines = (raw || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: NarrativeBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Chart block: ```chart ... ```
    if (/^```chart\s*$/i.test(trimmed)) {
      const jsonLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        jsonLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing ```
      try {
        const parsed = JSON.parse(jsonLines.join('\n')) as Partial<ChartConfig>;
        if (Array.isArray(parsed.data) && parsed.data.length > 0) {
          const validData = parsed.data
            .map((d) => ({
              label: String(d.label ?? '').trim(),
              value: Number(d.value ?? 0),
            }))
            .filter((d) => d.label && Number.isFinite(d.value));
          if (validData.length > 0) {
            blocks.push({
              kind: 'chart',
              config: {
                type:
                  parsed.type === 'line' || parsed.type === 'pie' ? parsed.type : 'bar',
                title: parsed.title ? String(parsed.title) : undefined,
                xLabel: parsed.xLabel ? String(parsed.xLabel) : undefined,
                yLabel: parsed.yLabel ? String(parsed.yLabel) : undefined,
                data: validData,
              },
            });
            continue;
          }
        }
      } catch {
        blocks.push({ kind: 'paragraph', text: jsonLines.join('\n') });
        continue;
      }
      continue;
    }

    // 2. Inline image line: ![alt](url)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      blocks.push({ kind: 'image', alt: imgMatch[1].trim(), url: imgMatch[2].trim() });
      i += 1;
      continue;
    }

    // 3. Inline video tag: [[video|Title|URL]] or [[video|URL]]
    const videoMatch = trimmed.match(/^\[\[video\|([^\]]+)\]\]$/i);
    if (videoMatch) {
      const parts = videoMatch[1].split('|').map((s) => s.trim());
      if (parts.length >= 2) {
        blocks.push({ kind: 'video', title: parts[0], url: parts.slice(1).join('|') });
      } else {
        blocks.push({ kind: 'video', title: 'Video Materi Wacana', url: parts[0] });
      }
      i += 1;
      continue;
    }

    // 4. Headings: #, ##, ###
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // 5. Markdown Table (header + |---|---| + body rows)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const rowCells = splitTableRow(lines[i]);
        while (rowCells.length < headers.length) rowCells.push('');
        rows.push(rowCells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // 5b. Tab-separated table fallback (2+ consecutive lines with tabs)
    if (
      line.includes('\t') &&
      line.split('\t').length >= 2 &&
      i + 1 < lines.length &&
      lines[i + 1].includes('\t') &&
      lines[i + 1].split('\t').length >= 2
    ) {
      const tsvRows: string[][] = [];
      while (i < lines.length && lines[i].includes('\t') && lines[i].split('\t').length >= 2) {
        tsvRows.push(lines[i].split('\t').map((c) => c.trim()));
        i += 1;
      }
      const colCount = Math.max(...tsvRows.map((r) => r.length));
      const headers = tsvRows[0].map((c, idx) => c || `Kolom ${idx + 1}`);
      while (headers.length < colCount) headers.push(`Kolom ${headers.length + 1}`);
      const bodyRows = tsvRows.slice(1).map((r) => {
        const copy = [...r];
        while (copy.length < colCount) copy.push('');
        return copy.slice(0, colCount);
      });
      blocks.push({ kind: 'table', headers, rows: bodyRows });
      continue;
    }

    // 6. Bullet list (- item or * item)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // 7. Numbered list (1. item)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // 8. Standard paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        /^```chart\s*$/i.test(curTrim) ||
        /^!\[([^\]]*)\]\(([^)]+)\)$/.test(curTrim) ||
        /^\[\[video\|([^\]]+)\]\]$/i.test(curTrim) ||
        /^(#{1,3})\s+/.test(curTrim) ||
        /^[-*]\s+/.test(curTrim) ||
        /^\d+\.\s+/.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) ||
        (cur.includes('\t') &&
          cur.split('\t').length >= 2 &&
          i + 1 < lines.length &&
          lines[i + 1].includes('\t') &&
          lines[i + 1].split('\t').length >= 2)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

const SvgChartCard: React.FC<{ config: ChartConfig }> = ({ config }) => {
  const { type, title, xLabel, yLabel, data } = config;

  if (type === 'pie') {
    const total = data.reduce((acc, d) => acc + Math.max(0, d.value), 0) || 1;
    let cumulativeAngle = -Math.PI / 2;
    const cx = 110;
    const cy = 110;
    const radius = 84;

    return (
      <figure className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
        {title && (
          <figcaption className="text-sm font-bold text-slate-900 text-center">
            {title}
          </figcaption>
        )}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-6">
          <svg viewBox="0 0 220 220" className="w-48 h-48 shrink-0" role="img" aria-label={title || 'Grafik Lingkaran'}>
            {data.map((d, idx) => {
              const val = Math.max(0, d.value);
              const sliceAngle = (val / total) * Math.PI * 2;
              const startAngle = cumulativeAngle;
              const endAngle = cumulativeAngle + sliceAngle;
              cumulativeAngle = endAngle;
              const color = CHART_PALETTE[idx % CHART_PALETTE.length];

              if (data.length === 1 || sliceAngle >= Math.PI * 1.999) {
                return <circle key={idx} cx={cx} cy={cy} r={radius} fill={color} />;
              }

              const x1 = cx + radius * Math.cos(startAngle);
              const y1 = cy + radius * Math.sin(startAngle);
              const x2 = cx + radius * Math.cos(endAngle);
              const y2 = cy + radius * Math.sin(endAngle);
              const largeArc = sliceAngle > Math.PI ? 1 : 0;

              return (
                <path
                  key={idx}
                  d={`M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`}
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              );
            })}
          </svg>

          <div className="space-y-2 text-xs w-full sm:w-auto">
            {data.map((d, idx) => {
              const pct = Math.round((Math.max(0, d.value) / total) * 1000) / 10;
              return (
                <div key={idx} className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-3 w-3 rounded-xs shrink-0"
                      style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                    />
                    <span className="font-medium text-slate-800 truncate">{d.label}</span>
                  </div>
                  <span className="font-mono-tabular font-semibold text-slate-900 shrink-0">
                    {d.value} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </figure>
    );
  }

  // Bar & Line Chart layout
  const svgW = 540;
  const svgH = 260;
  const padL = 52;
  const padR = 20;
  const padT = 26;
  const padB = xLabel ? 56 : 42;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const rawMax = Math.max(...data.map((d) => d.value), 0);
  const rawMin = Math.min(...data.map((d) => d.value), 0);
  const maxVal = rawMax > 0 ? rawMax * 1.15 : 10;
  const minVal = rawMin < 0 ? rawMin * 1.15 : 0;
  const span = maxVal - minVal || 1;

  const yFor = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;
  const zeroY = yFor(0);
  const tickCount = 4;
  const ticks = Array.from({ length: tickCount + 1 }, (_, idx) => {
    const val = minVal + (span * idx) / tickCount;
    return { val: Math.round(val * 10) / 10, y: yFor(val) };
  });

  const stepW = plotW / Math.max(1, data.length);

  return (
    <figure className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
      {title && (
        <figcaption className="text-sm font-bold text-slate-900 text-center">
          {title}
        </figcaption>
      )}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full min-w-[340px] max-h-64"
          role="img"
          aria-label={title || 'Grafik Data'}
        >
          {/* Grid lines & Y ticks */}
          {ticks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                y1={t.y}
                x2={svgW - padR}
                y2={t.y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={t.y + 4}
                textAnchor="end"
                fontSize="10"
                fill="#475569"
              >
                {t.val}
              </text>
            </g>
          ))}

          {/* Axes */}
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#94a3b8" strokeWidth="1.2" />
          <line x1={padL} y1={zeroY} x2={svgW - padR} y2={zeroY} stroke="#64748b" strokeWidth="1.2" />

          {yLabel && (
            <text
              x={14}
              y={padT + plotH / 2}
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill="#334155"
            >
              {yLabel}
            </text>
          )}

          {xLabel && (
            <text
              x={padL + plotW / 2}
              y={svgH - 8}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill="#334155"
            >
              {xLabel}
            </text>
          )}

          {type === 'bar' ? (
            data.map((d, idx) => {
              const barW = Math.min(46, stepW * 0.58);
              const cx = padL + stepW * idx + stepW / 2;
              const topY = Math.min(yFor(d.value), zeroY);
              const barH = Math.max(2, Math.abs(zeroY - yFor(d.value)));
              const color = CHART_PALETTE[idx % CHART_PALETTE.length];
              return (
                <g key={idx}>
                  <rect
                    x={cx - barW / 2}
                    y={topY}
                    width={barW}
                    height={barH}
                    rx={4}
                    fill={color}
                  />
                  <text
                    x={cx}
                    y={d.value >= 0 ? topY - 5 : topY + barH + 12}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight="700"
                    fill="#0f172a"
                  >
                    {d.value}
                  </text>
                  <text
                    x={cx}
                    y={padT + plotH + 16}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#334155"
                  >
                    {d.label.length > 14 ? `${d.label.slice(0, 12)}…` : d.label}
                  </text>
                </g>
              );
            })
          ) : (
            <>
              <polyline
                fill="none"
                stroke="#1e4e8c"
                strokeWidth="2.5"
                strokeLinejoin="round"
                points={data
                  .map((d, idx) => {
                    const cx = padL + stepW * idx + stepW / 2;
                    return `${cx},${yFor(d.value)}`;
                  })
                  .join(' ')}
              />
              {data.map((d, idx) => {
                const cx = padL + stepW * idx + stepW / 2;
                const cy = yFor(d.value);
                return (
                  <g key={idx}>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={4.5}
                      fill="#ffffff"
                      stroke="#1e4e8c"
                      strokeWidth="2.5"
                    />
                    <text
                      x={cx}
                      y={cy - 9}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="700"
                      fill="#0f172a"
                    >
                      {d.value}
                    </text>
                    <text
                      x={cx}
                      y={padT + plotH + 16}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#334155"
                    >
                      {d.label.length > 14 ? `${d.label.slice(0, 12)}…` : d.label}
                    </text>
                  </g>
                );
              })}
            </>
          )}
        </svg>
      </div>
    </figure>
  );
};

const InlineImageBlock: React.FC<{ url: string; alt: string }> = ({ url, alt }) => {
  const [failed, setFailed] = useState(false);
  const safeUrl = sanitizeMediaUrl(url, true);

  if (!safeUrl || failed) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
        <ImageOff className="h-4 w-4 shrink-0" />
        <span>Gambar tidak dapat dimuat{alt ? `: ${alt}` : '.'}</span>
      </div>
    );
  }

  return (
    <figure className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
      <img
        src={safeUrl}
        alt={alt || 'Gambar wacana'}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="mx-auto max-h-72 w-auto rounded object-contain"
      />
      {alt && (
        <figcaption className="text-center text-xs text-slate-500 italic">{alt}</figcaption>
      )}
    </figure>
  );
};

export const NarrativeVideoPlayer: React.FC<{ url: string; title?: string }> = ({
  url,
  title,
}) => {
  const info = useMemo(() => parseVideoUrl(url), [url]);
  const [showEmbed, setShowEmbed] = useState(true);

  if (!info) return null;

  const isEmbeddable =
    info.kind === 'youtube' ||
    info.kind === 'gdrive' ||
    info.kind === 'vimeo' ||
    info.kind === 'direct';

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Video className="h-4 w-4 text-[#1e4e8c] shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900 truncate">
              {title || 'Video Pendukung Wacana'}
            </p>
            <p className="text-[11px] text-slate-500 truncate max-w-xs sm:max-w-md">
              {info.originalUrl}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isEmbeddable && (
            <button
              type="button"
              onClick={() => setShowEmbed((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#1e4e8c] hover:bg-blue-50 cursor-pointer"
            >
              <PlayCircle className="h-3.5 w-3.5" />
              <span>{showEmbed ? 'Sembunyikan Pemutar' : 'Putar di Sini'}</span>
            </button>
          )}
          <a
            href={info.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <span>Buka Tautan</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {isEmbeddable && showEmbed && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-black">
          {info.kind === 'direct' ? (
            <video
              controls
              playsInline
              preload="metadata"
              src={info.embedUrl}
              className="w-full max-h-72 bg-black"
            />
          ) : (
            <div className="relative w-full aspect-video">
              <iframe
                src={info.embedUrl}
                title={title || 'Pemutar Video Wacana'}
                data-exam-media="true"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="absolute inset-0 h-full w-full border-0"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const RichNarrativeRenderer: React.FC<{
  content: string;
  videoUrl?: string;
  className?: string;
}> = ({ content, videoUrl, className = '' }) => {
  const blocks = useMemo(() => parseNarrativeBlocks(content), [content]);

  return (
    <div className={`space-y-4 ${className}`}>
      {videoUrl && <NarrativeVideoPlayer url={videoUrl} title="Video Stimulus Wacana" />}

      {blocks.map((block, idx) => {
        if (block.kind === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-lg font-bold text-slate-950'
              : block.level === 2
              ? 'text-base font-bold text-slate-900'
              : 'text-sm font-bold text-slate-900';
          return (
            <div key={idx} className={sizeClass}>
              <MathRenderer content={block.text} />
            </div>
          );
        }

        if (block.kind === 'ul') {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1.5 text-slate-800">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  <MathRenderer content={item} />
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === 'ol') {
          return (
            <ol key={idx} className="list-decimal pl-5 space-y-1.5 text-slate-800">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  <MathRenderer content={item} />
                </li>
              ))}
            </ol>
          );
        }

        if (block.kind === 'table') {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-lg border border-slate-300 bg-white"
            >
              <table className="w-full border-collapse text-left text-xs sm:text-sm">
                <thead className="bg-slate-100 text-slate-900 font-semibold border-b border-slate-300">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        className="px-3 py-2 border-r last:border-r-0 border-slate-200"
                      >
                        <MathRenderer content={h} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="even:bg-slate-50/50">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-3 py-2 border-r last:border-r-0 border-slate-200 text-slate-800"
                        >
                          <MathRenderer content={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.kind === 'chart') {
          return <SvgChartCard key={idx} config={block.config} />;
        }

        if (block.kind === 'image') {
          return <InlineImageBlock key={idx} url={block.url} alt={block.alt} />;
        }

        if (block.kind === 'video') {
          return <NarrativeVideoPlayer key={idx} url={block.url} title={block.title} />;
        }

        return <MathRenderer key={idx} content={block.text} />;
      })}
    </div>
  );
};
