import { base } from '@/lib/shared';

const views = [
  ['DoAr25-sky', 'On the sky', 'DoAr 25 as observed: its rings are ellipses'],
  ['DoAr25-face', 'Face-on', 'DoAr 25 deprojected: its rings are round'],
];

/** The same disk before and after DISCO, side by side. */
export function Pair() {
  return (
    <figure className="not-prose my-6">
      <div className="grid grid-cols-2 gap-3">
        {views.map(([name, label, alt]) => (
          <div key={name} className="relative">
            <img src={`${base}/images/disks/${name}.webp`} alt={alt} width={900} height={900} className="w-full rounded-lg border" />
            <span className="absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium text-white">{label}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 text-center text-xs text-fd-muted-foreground">DoAr 25, observed by ALMA and deprojected by DISCO. Data: DSHARP.</figcaption>
    </figure>
  );
}
