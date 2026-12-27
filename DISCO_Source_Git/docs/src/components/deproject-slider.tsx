'use client';
import { useEffect, useRef, useState } from 'react';
import { base } from '@/lib/shared';

const disks = [
  ['DoAr25', 'DoAr 25', 67],
  ['HD163296', 'HD 163296', 47],
  ['AS209', 'AS 209', 35],
] as const;

/** The same disk before and after DISCO, with a line to drag between them. */
export function DeprojectSlider() {
  const [at, setAt] = useState(50);
  const [now, setNow] = useState(0);
  const [id, name, tilt] = disks[now];
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  // Once, when it is first seen, the line moves by itself to show that it can be dragged.
  useEffect(() => {
    if (!box.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      let start = 0;
      const move = (time: number) => {
        if (touched.current) return;
        start ||= time + 600;
        const u = Math.min(1, Math.max(0, (time - start) / 3200));
        setAt(50 + 30 * Math.sin(2 * Math.PI * u * u * (3 - 2 * u)));
        if (u < 1) frame = requestAnimationFrame(move);
      };
      frame = requestAnimationFrame(move);
    }, { threshold: 0.6 });
    seen.observe(box.current);
    return () => { seen.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return (
    <figure className="m-0">
      <div ref={box} className="relative aspect-square overflow-hidden rounded-2xl border bg-[#000004] select-none">
        <img src={`${base}/images/disks/${id}-face.webp`} alt={`${name} deprojected: its rings are round`} className="absolute inset-0 size-full" />
        <img
          src={`${base}/images/disks/${id}-sky.webp`}
          alt={`${name} as observed: its rings are ellipses`}
          className="absolute inset-0 size-full"
          style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}
        />
        <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${at}%` }}>
          <span className="absolute top-1/2 left-1/2 flex size-9 -translate-1/2 items-center justify-center rounded-full bg-white text-sm font-semibold text-black shadow-lg">↔</span>
        </div>
        <span className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white">On the sky</span>
        <span className="pointer-events-none absolute top-3 right-3 rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white">Face-on</span>
        <input
          type="range"
          min={0}
          max={100}
          step="any"
          onPointerDown={() => { touched.current = true; }}
          onKeyDown={() => { touched.current = true; }}
          value={at}
          onChange={(e) => { touched.current = true; setAt(Number(e.target.value)); }}
          aria-label="Compare the observed and the deprojected disk"
          className="absolute inset-0 size-full cursor-ew-resize opacity-0"
        />
      </div>
      <div className="mt-3 flex flex-wrap justify-center gap-2" role="group" aria-label="Disk">
        {disks.map(([key, label], i) => (
          <button key={key} type="button" aria-pressed={i === now} onClick={() => setNow(i)} className={`rounded-full border px-3 py-1 text-xs font-medium ${i === now ? 'border-fd-primary bg-fd-primary/15 text-fd-foreground' : 'text-fd-muted-foreground hover:bg-fd-accent'}`}>{label}</button>
        ))}
      </div>
      <figcaption className="mt-2 text-center text-xs text-fd-muted-foreground">Tilted by {tilt}°. Measured and deprojected by DISCO. Data: DSHARP.</figcaption>
    </figure>
  );
}
