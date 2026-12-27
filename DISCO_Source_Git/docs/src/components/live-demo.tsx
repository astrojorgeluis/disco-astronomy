'use client';
import { useEffect, useState } from 'react';
import { base } from '@/lib/shared';

/** The interface of DISCO with one disk and one button that works. It does not fit on a phone, which gets the two images. */
export function LiveDemo() {
  const [narrow, setNarrow] = useState<boolean>();
  const [done, setDone] = useState(false);
  useEffect(() => {
    const query = matchMedia('(max-width: 799px)'), read = () => setNarrow(query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return (
    <figure className="not-prose my-6">
      {narrow ? (
        <div className="overflow-hidden rounded-xl border bg-fd-card">
          <img src={`${base}/images/disks/AS209-${done ? 'face' : 'sky'}.webp`} alt={done ? 'AS 209 deprojected: its rings are round' : 'AS 209 as observed: its rings are ellipses'} className="aspect-square w-full" />
          <div className="flex items-center justify-between gap-4 p-4 text-sm">
            <span>{done ? 'Seen from above' : 'Tilted by 35°'}</span>
            <button type="button" onClick={() => setDone(!done)} className="rounded-lg bg-fd-primary px-5 py-2.5 font-semibold text-fd-primary-foreground">{done ? 'Show the original' : 'Deproject'}</button>
          </div>
        </div>
      ) : (
        <div className="relative aspect-[1360/780] min-h-[600px] w-full overflow-hidden rounded-xl border bg-[#1d1a26] shadow-2xl">
          {narrow === false && <iframe src={`${base}/app/index.html`} loading="lazy" title="DISCO with an image of AS 209, ready to deproject" className="absolute inset-0 size-full border-0" />}
        </div>
      )}
      <figcaption className="mt-3 text-xs text-fd-muted-foreground">
        AS 209 at 1.25 mm. Data: <a href="https://almascience.eso.org/almadata/lp/DSHARP/" target="_blank" rel="noreferrer" className="font-medium text-fd-primary hover:underline">DSHARP</a>, an ALMA Large Program (<a href="https://doi.org/10.3847/2041-8213/aaf741" target="_blank" rel="noreferrer" className="font-medium text-fd-primary hover:underline">Andrews et al. 2018</a>).
      </figcaption>
    </figure>
  );
}
