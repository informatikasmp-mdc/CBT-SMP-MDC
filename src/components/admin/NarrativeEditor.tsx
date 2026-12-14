import React, { useRef, useState } from 'react';
import {
  BarChart3,
  Bold,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  Plus,
  Sigma,
  Table2,
  Trash2,
  Video,
} from 'lucide-react';
import { compressImageToWebP, formatBytes, generateId } from '../../lib/crypto';
import {
  convertClipboardToRichMarkdown,
  convertTsvTablesInText,
  hasTabSeparatedTable,
} from '../../lib/tablePaste';
import { Narrative } from '../../types/database';
import { Button } from '../common/Button';
import { RichNarrativeRenderer } from '../common/RichNarrativeRenderer';

interface NarrativeEditorProps {
  examId: string;
  initialNarrative?: Narrative | null;
  onSave: (narrative: Omit<Narrative, 'createdAt' | 'updatedAt'>) => Promise<void>;
  onCancel: () => void;
}

export const NarrativeEditor: React.FC<NarrativeEditorProps> = ({
  examId,
  initialNarrative,
  onSave,
  onCancel,
}) => {
  const [title, setTitle] = useState(initialNarrative?.title ?? '');
  const [content, setContent] = useState(initialNarrative?.content ?? '');
  const [imageUrl, setImageUrl] = useState(initialNarrative?.imageUrl ?? '');
  const [videoUrl, setVideoUrl] = useState(initialNarrative?.videoUrl ?? '');
  const [compInfo, setCompInfo] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Interactive Table Builder state
  const [activeTool, setActiveTool] = useState<'none' | 'table' | 'chart' | 'imageUrl' | 'videoInline'>('none');
  const [tableHeaders, setTableHeaders] = useState<string[]>(['Kategori', 'Tahun 2024', 'Tahun 2025']);
  const [tableRows, setTableRows] = useState<string[][]>([
    ['Data A', '120', '145'],
    ['Data B', '95', '118'],
  ]);

  // Interactive Chart Builder state
  const [chartType, setChartType] = useState<'bar' | 'line' | 'pie'>('bar');
  const [chartTitle, setChartTitle] = useState('Grafik Perkembangan Data');
  const [chartXLabel, setChartXLabel] = useState('Kategori');
  const [chartYLabel, setChartYLabel] = useState('Nilai');
  const [chartPoints, setChartPoints] = useState<Array<{ label: string; value: string }>>([
    { label: '2022', value: '45' },
    { label: '2023', value: '62' },
    { label: '2024', value: '78' },
  ]);

  // Inline media helper state
  const [inlineImgUrl, setInlineImgUrl] = useState('');
  const [inlineImgCaption, setInlineImgCaption] = useState('');
  const [inlineVideoTitle, setInlineVideoTitle] = useState('Video Penjelasan Materi');
  const [inlineVideoUrl, setInlineVideoUrl] = useState('');

  const contentRef = useRef<HTMLTextAreaElement | null>(null);

  const insertAtCursor = (snippet: string) => {
    const el = contentRef.current;
    if (!el) {
      setContent((prev) => `${prev}${prev ? '\n\n' : ''}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const prefix = start > 0 && content[start - 1] !== '\n' ? '\n\n' : '';
    const suffix = '\n';
    const next = content.slice(0, start) + prefix + snippet + suffix + content.slice(end);
    setContent(next);
    window.setTimeout(() => {
      el.focus();
    }, 0);
  };

  const wrapSelection = (prefix: string, suffix: string, fallbackText = 'teks') => {
    const el = contentRef.current;
    if (!el) {
      setContent((prev) => `${prev}${prefix}${fallbackText}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || fallbackText;
    const next = content.slice(0, start) + prefix + selected + suffix + content.slice(end);
    setContent(next);
    window.setTimeout(() => {
      el.focus();
    }, 0);
  };

  const handlePasteContent = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const converted = convertClipboardToRichMarkdown(e.clipboardData);
    if (!converted) return;

    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const prefix = start > 0 && content[start - 1] !== '\n' && converted.includes('| --- |') ? '\n\n' : '';
    const suffix = end < content.length && content[end] !== '\n' && converted.includes('| --- |') ? '\n\n' : '';
    const next = content.slice(0, start) + prefix + converted + suffix + content.slice(end);
    setContent(next);

    const nextCursor = start + prefix.length + converted.length;
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    }, 0);
  };

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const res = await compressImageToWebP(file);
      setImageUrl(res.dataUrl);
      setCompInfo(
        `${formatBytes(res.originalBytes)} → WebP ${formatBytes(res.compressedBytes)} (${res.width}×${res.height})`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompres gambar wacana.');
    }
  };

  const handleInsertTable = () => {
    const cleanHeaders = tableHeaders.map((h) => h.trim() || 'Kolom');
    const sep = cleanHeaders.map(() => '---');
    const lines = [
      `| ${cleanHeaders.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...tableRows.map(
        (row) => `| ${cleanHeaders.map((_, idx) => (row[idx] ?? '').trim() || '-').join(' | ')} |`
      ),
    ];
    insertAtCursor(lines.join('\n'));
    setActiveTool('none');
  };

  const handleInsertChart = () => {
    const validPoints = chartPoints
      .map((p) => ({ label: p.label.trim(), value: Number(p.value) }))
      .filter((p) => p.label && Number.isFinite(p.value));
    if (validPoints.length === 0) {
      setError('Tambahkan minimal 1 data grafik dengan label dan angka valid.');
      return;
    }
    const payload = {
      type: chartType,
      title: chartTitle.trim() || undefined,
      xLabel: chartType !== 'pie' && chartXLabel.trim() ? chartXLabel.trim() : undefined,
      yLabel: chartType !== 'pie' && chartYLabel.trim() ? chartYLabel.trim() : undefined,
      data: validPoints,
    };
    insertAtCursor(`\`\`\`chart\n${JSON.stringify(payload, null, 2)}\n\`\`\``);
    setActiveTool('none');
  };

  const handleInsertInlineImage = () => {
    const url = inlineImgUrl.trim();
    if (!url) return;
    insertAtCursor(`![${inlineImgCaption.trim() || 'Gambar Pendukung'}](${url})`);
    setInlineImgUrl('');
    setInlineImgCaption('');
    setActiveTool('none');
  };

  const handleInsertInlineVideo = () => {
    const url = inlineVideoUrl.trim();
    if (!url) return;
    const label = inlineVideoTitle.trim() || 'Video Materi Wacana';
    insertAtCursor(`[[video|${label}|${url}]]`);
    setInlineVideoUrl('');
    setActiveTool('none');
  };

  const handleSaveSubmit = async () => {
    if (!title.trim()) {
      setError('Judul wacana wajib diisi.');
      return;
    }
    if (!content.trim() && !imageUrl && !videoUrl.trim()) {
      setError('Isi wacana (teks, tabel, grafik, gambar, atau video) tidak boleh kosong.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: initialNarrative?.id ?? generateId('nar'),
        examId,
        title: title.trim(),
        content: content.trim(),
        imageUrl,
        videoUrl: videoUrl.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan wacana.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Judul Wacana / Stimulus
          </label>
          <input
            type="text"
            placeholder="Contoh: Wacana 1 — Grafik Pertumbuhan Energi Terbarukan"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Link Video Utama (Opsional — YouTube, Google Drive, Vimeo, MP4)
          </label>
          <div className="relative">
            <Video className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              placeholder="https://www.youtube.com/watch?v=..."
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Rich Content Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
        <button
          type="button"
          onClick={() => wrapSelection('**', '**')}
          title="Tebal"
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <Bold className="h-3.5 w-3.5" />
          <span>Tebal</span>
        </button>
        <button
          type="button"
          onClick={() => wrapSelection('*', '*')}
          title="Miring"
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <Italic className="h-3.5 w-3.5" />
          <span>Miring</span>
        </button>
        <button
          type="button"
          onClick={() => insertAtCursor('### Subjudul Bagian')}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <Heading3 className="h-3.5 w-3.5" />
          <span>Subjudul</span>
        </button>
        <button
          type="button"
          onClick={() => insertAtCursor('- Poin pertama\n- Poin kedua')}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <List className="h-3.5 w-3.5" />
          <span>Daftar</span>
        </button>
        <button
          type="button"
          onClick={() => wrapSelection('$$', '$$', '\\frac{a}{b}')}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <Sigma className="h-3.5 w-3.5 text-[#1e4e8c]" />
          <span>Rumus</span>
        </button>

        <span className="h-4 w-px bg-slate-300 mx-0.5" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === 'table' ? 'none' : 'table'))}
          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
            activeTool === 'table'
              ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
              : 'border-slate-300 bg-white text-[#1a365d] hover:bg-blue-50'
          }`}
        >
          <Table2 className="h-3.5 w-3.5" />
          <span>+ Tabel</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === 'chart' ? 'none' : 'chart'))}
          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
            activeTool === 'chart'
              ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
              : 'border-slate-300 bg-white text-[#1a365d] hover:bg-blue-50'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          <span>+ Grafik</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === 'imageUrl' ? 'none' : 'imageUrl'))}
          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
            activeTool === 'imageUrl'
              ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
              : 'border-slate-300 bg-white text-[#1a365d] hover:bg-blue-50'
          }`}
        >
          <Link2 className="h-3.5 w-3.5" />
          <span>+ Link Gambar</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTool((t) => (t === 'videoInline' ? 'none' : 'videoInline'))}
          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
            activeTool === 'videoInline'
              ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
              : 'border-slate-300 bg-white text-[#1a365d] hover:bg-blue-50'
          }`}
        >
          <Video className="h-3.5 w-3.5" />
          <span>+ Sisip Video</span>
        </button>
      </div>

      {/* Visual Table Builder */}
      {activeTool === 'table' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-[#1a365d]">Pembuat Tabel Wacana</h4>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (tableHeaders.length >= 7) return;
                  setTableHeaders([...tableHeaders, `Kolom ${tableHeaders.length + 1}`]);
                  setTableRows((prev) => prev.map((r) => [...r, '']));
                }}
              >
                <Plus className="h-3 w-3" /> Kolom
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setTableRows((prev) => [...prev, tableHeaders.map(() => '')])
                }
              >
                <Plus className="h-3 w-3" /> Baris
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  {tableHeaders.map((h, cIdx) => (
                    <th key={cIdx} className="p-1">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={h}
                          onChange={(e) =>
                            setTableHeaders((prev) =>
                              prev.map((item, idx) => (idx === cIdx ? e.target.value : item))
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-semibold"
                        />
                        {tableHeaders.length > 2 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTableHeaders((prev) => prev.filter((_, idx) => idx !== cIdx));
                              setTableRows((prev) =>
                                prev.map((r) => r.filter((_, idx) => idx !== cIdx))
                              );
                            }}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Hapus kolom"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                  <th className="w-7" />
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {tableHeaders.map((_, cIdx) => (
                      <td key={cIdx} className="p-1">
                        <input
                          type="text"
                          value={row[cIdx] ?? ''}
                          onChange={(e) =>
                            setTableRows((prev) =>
                              prev.map((r, idx) =>
                                idx === rIdx
                                  ? r.map((cell, ci) => (ci === cIdx ? e.target.value : cell))
                                  : r
                              )
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                        />
                      </td>
                    ))}
                    <td className="p-1 text-center">
                      {tableRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setTableRows((prev) => prev.filter((_, idx) => idx !== rIdx))
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Hapus baris"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setActiveTool('none')}>
              Tutup
            </Button>
            <Button type="button" size="sm" variant="primary" onClick={handleInsertTable}>
              Sisipkan Tabel ke Wacana
            </Button>
          </div>
        </div>
      )}

      {/* Visual Chart Builder */}
      {activeTool === 'chart' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
          <h4 className="text-xs font-bold text-[#1a365d]">Pembuat Grafik Wacana</h4>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Jenis Grafik</label>
              <select
                value={chartType}
                onChange={(e) => setChartType(e.target.value as 'bar' | 'line' | 'pie')}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="bar">Diagram Batang</option>
                <option value="line">Diagram Garis</option>
                <option value="pie">Diagram Lingkaran</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block font-semibold text-slate-700 mb-1">Judul Grafik</label>
              <input
                type="text"
                value={chartTitle}
                onChange={(e) => setChartTitle(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </div>
          </div>

          {chartType !== 'pie' && (
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Label Sumbu X</label>
                <input
                  type="text"
                  value={chartXLabel}
                  onChange={(e) => setChartXLabel(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Label Sumbu Y</label>
                <input
                  type="text"
                  value={chartYLabel}
                  onChange={(e) => setChartYLabel(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Data Grafik (Label &amp; Nilai)</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setChartPoints((prev) => [...prev, { label: `Item ${prev.length + 1}`, value: '50' }])
                }
              >
                <Plus className="h-3 w-3" /> Tambah Data
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {chartPoints.map((pt, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={pt.label}
                    placeholder="Label"
                    onChange={(e) =>
                      setChartPoints((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, label: e.target.value } : p))
                      )
                    }
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    step="any"
                    value={pt.value}
                    placeholder="Nilai"
                    onChange={(e) =>
                      setChartPoints((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, value: e.target.value } : p))
                      )
                    }
                    className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                  {chartPoints.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setChartPoints((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setActiveTool('none')}>
              Tutup
            </Button>
            <Button type="button" size="sm" variant="primary" onClick={handleInsertChart}>
              Sisipkan Grafik ke Wacana
            </Button>
          </div>
        </div>
      )}

      {/* Inline Image URL Helper */}
      {activeTool === 'imageUrl' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-2.5 text-xs">
          <h4 className="font-bold text-[#1a365d]">Sisipkan Gambar Tambahan via URL</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="url"
              placeholder="https://.../diagram.png"
              value={inlineImgUrl}
              onChange={(e) => setInlineImgUrl(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            />
            <input
              type="text"
              placeholder="Keterangan gambar (opsional)"
              value={inlineImgCaption}
              onChange={(e) => setInlineImgCaption(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setActiveTool('none')}>
              Tutup
            </Button>
            <Button type="button" size="sm" variant="primary" onClick={handleInsertInlineImage}>
              Sisipkan Gambar
            </Button>
          </div>
        </div>
      )}

      {/* Inline Video Link Helper */}
      {activeTool === 'videoInline' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-2.5 text-xs">
          <h4 className="font-bold text-[#1a365d]">Sisipkan Link Video di Dalam Teks Wacana</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Judul video (mis. Video Simulasi Hukum Ohm)"
              value={inlineVideoTitle}
              onChange={(e) => setInlineVideoTitle(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            />
            <input
              type="url"
              placeholder="https://www.youtube.com/watch?v=... atau link video"
              value={inlineVideoUrl}
              onChange={(e) => setInlineVideoUrl(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setActiveTool('none')}>
              Tutup
            </Button>
            <Button type="button" size="sm" variant="primary" onClick={handleInsertInlineVideo}>
              Sisipkan Video
            </Button>
          </div>
        </div>
      )}

      {/* Split Editor & Student Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2.5">
          <textarea
            ref={contentRef}
            rows={9}
            placeholder="Tulis isi bacaan wacana atau tempel (paste) langsung dari Microsoft Word / Excel. Tabel, teks tebal/miring, dan daftar akan dikonversi otomatis."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onPaste={handlePasteContent}
            className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm font-mono-tabular text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          />

          {hasTabSeparatedTable(content) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs">
              <span className="text-[#1a365d] font-medium">
                Terdeteksi baris tabel terpisah tab di dalam teks wacana.
              </span>
              <button
                type="button"
                onClick={() => setContent((prev) => convertTsvTablesInText(prev))}
                className="rounded border border-[#1e4e8c] bg-white px-2.5 py-1 font-semibold text-[#1e4e8c] hover:bg-blue-100 cursor-pointer"
              >
                Ubah Menjadi Tabel Rapi
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5 text-[#1e4e8c]" />
              <span>Unggah Gambar Utama (Auto WebP)</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleImageUpload(e.target.files?.[0])}
              />
            </label>
            {imageUrl && (
              <button
                type="button"
                onClick={() => {
                  setImageUrl('');
                  setCompInfo('');
                }}
                className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
              >
                Hapus Gambar Utama
              </button>
            )}
          </div>
          {compInfo && (
            <p className="text-xs font-mono-tabular text-emerald-700">{compInfo}</p>
          )}
        </div>

        <div className="flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700">
            Pratinjau Tampilan Siswa (Wacana)
          </div>
          <div className="flex-1 max-h-80 overflow-y-auto p-4 space-y-3 text-sm text-slate-800">
            {imageUrl && (
              <img
                src={imageUrl}
                alt="Gambar utama wacana"
                referrerPolicy="no-referrer"
                className="mx-auto max-h-48 rounded border border-slate-200 object-contain"
              />
            )}
            {content.trim() || videoUrl.trim() ? (
              <RichNarrativeRenderer content={content} videoUrl={videoUrl} />
            ) : (
              <p className="text-xs text-slate-400 italic">
                Pratinjau tulisan, tabel, grafik, gambar, dan pemutar video wacana akan tampil di sini...
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Batal
        </Button>
        <Button type="button" variant="primary" size="sm" disabled={saving} onClick={handleSaveSubmit}>
          {saving ? 'Menyimpan Wacana...' : initialNarrative ? 'Simpan Perubahan Wacana' : 'Simpan Wacana'}
        </Button>
      </div>
    </div>
  );
};
