import React, { useState } from 'react';
import { BookOpen, ImageOff } from 'lucide-react';
import { FontSizeOption, PackageNarrative } from '../../types/database';
import { RichNarrativeRenderer } from '../common/RichNarrativeRenderer';

interface NarrativePaneProps {
  narrative: PackageNarrative;
  fontSize: FontSizeOption;
}

const fontClassMap: Record<FontSizeOption, string> = {
  small: 'text-sm',
  medium: 'text-[15.5px]',
  large: 'text-lg',
};

export const NarrativePane: React.FC<NarrativePaneProps> = ({ narrative, fontSize }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      aria-label="Wacana Soal"
      className="flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden lg:h-full"
    >
      <div className="flex items-center gap-2.5 border-b border-slate-200 bg-slate-50 px-5 py-3">
        <BookOpen className="h-4 w-4 text-[#1e4e8c] shrink-0" />
        <h2 className="text-sm font-bold text-slate-900 truncate">{narrative.title}</h2>
      </div>
      <div className={`flex-1 overflow-y-auto cbt-scroll p-5 space-y-4 text-slate-800 ${fontClassMap[fontSize]}`}>
        {narrative.imageUrl && !imgFailed ? (
          <figure className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <img
              src={narrative.imageUrl}
              alt={narrative.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="mx-auto max-h-72 w-auto rounded object-contain"
            />
          </figure>
        ) : narrative.imageUrl && imgFailed ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
            <ImageOff className="h-4 w-4 shrink-0" />
            <span>Gambar pendukung wacana tidak dapat dimuat.</span>
          </div>
        ) : null}
        <RichNarrativeRenderer
          content={narrative.content}
          videoUrl={narrative.videoUrl}
        />
      </div>
    </section>
  );
};
