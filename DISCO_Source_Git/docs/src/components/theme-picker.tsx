'use client';
import { useState } from 'react';
import { base } from '@/lib/shared';

const themes = [
  ['violet', 'DISCO Violet', '#a855f7', 'Elias 27'],
  ['blue', 'Classic Blue', '#4c90f0', 'HD 163296'],
  ['teal', 'Teal', '#2cb5ba', 'HD 143006'],
  ['green', 'Green', '#3bb273', 'Elias 24'],
  ['amber', 'Amber', '#e0952f', 'DoAr 25'],
  ['rose', 'Rose', '#ea5a98', 'HD 163296'],
  ['graphite', 'Graphite', '#97a1b3', 'IM Lup'],
  ['light', 'Light mode', '#f4f1fa', 'GW Lup'],
];

/** The interface, in the theme that the reader chooses. */
export function ThemePicker() {
  const [now, setNow] = useState(0);
  const [id, name, , disk] = themes[now];
  return (
    <figure className="not-prose my-6">
      <img src={`${base}/images/themes/${id}.webp`} width={1440} height={900} alt={`DISCO with the theme ${name} and the disk ${disk}`} className="w-full rounded-xl border shadow-2xl" />
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Theme of the interface">
        {themes.map(([key, label, colour], i) => (
          <button
            key={key}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={i === now}
            onClick={() => setNow(i)}
            style={{ background: colour }}
            className={`size-7 rounded-full border-2 border-fd-background outline-2 ${i === now ? 'outline-fd-foreground' : 'outline-transparent hover:outline-fd-border'}`}
          />
        ))}
        <span className="ml-2 w-44 text-sm text-fd-muted-foreground">{name}, {disk}</span>
      </div>
    </figure>
  );
}
