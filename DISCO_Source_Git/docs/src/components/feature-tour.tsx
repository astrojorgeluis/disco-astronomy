'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { base } from '@/lib/shared';

const features = [
  ['find', 'Find the disk', 'One button measures the centre, inclination and position angle, with their errors. Another shows the disk from above.', '/docs/interface/geometry', 'AS 209'],
  ['match', 'Compare the same place', 'The cursor marks the same point of the disk in the image and in every result. They move and zoom together.', '/docs/interface/workspace', 'IM Lup'],
  ['tilt', 'Correct it by hand', 'Drag the handles of the ellipse and deproject again. With a wrong angle the rings are oval; with the right one they are round.', '/docs/interface/geometry', 'HD 163296'],
  ['rings', 'Measure the rings', 'DISCO finds the rings of the profile. Remove one, draw another or hold a value, and fit again.', '/docs/interface/profiles', 'Elias 24'],
  ['regions', 'Study one area', 'Draw a region to get its flux and noise, and see it on the deprojected disk and on the original.', '/docs/interface/regions-and-noise', 'DoAr 25'],
  ['yours', 'Arrange it your way', 'Five layouts, panels that you can move, seven themes and a light mode.', '/docs/interface/workspace', 'Elias 27'],
  ['cli', 'Measure a whole survey', 'The command line measures a folder of images and writes one table with every disk.', '/docs/cli/usage', 'Six disks, with shorter waits'],
] as const;

/** The real program doing one thing at a time. It goes on by itself until the reader pauses or leaves. */
export function FeatureTour() {
  const [now, setNow] = useState(0);
  const [paused, setPaused] = useState(false);
  const [seen, setSeen] = useState(false);
  const video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLSpanElement>(null), frame = useRef<HTMLDivElement>(null);
  const [id, title, , , disk] = features[now];
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) queueMicrotask(() => setPaused(true));
    const watch = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.35 });
    watch.observe(frame.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (seen && !paused) video.current?.play().catch(() => {});
    else video.current?.pause();
  }, [seen, paused, now]);
  const choose = (i: number) => {
    if (i === now && video.current) video.current.currentTime = 0;
    setNow(i);
    setPaused(false);
  };
  // The line follows the video on every frame of the screen, so it moves without steps.
  useEffect(() => {
    if (!seen) return;
    let frame = 0;
    const draw = () => {
      const v = video.current;
      if (v && bar.current) bar.current.style.transform = `scaleX(${v.currentTime / (v.duration || 1)})`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [seen, now]);
  return (
    <div className="mt-8 grid items-start gap-6 lg:grid-cols-[300px_1fr] lg:gap-8">
      <div ref={frame} className="min-w-0 rounded-2xl border bg-gradient-to-br from-[#2a1646] via-[#40205f] to-[#5b2a3f] p-3 sm:p-6 lg:order-2">
        <div className="overflow-hidden rounded-xl border border-white/15 bg-[#1d1a26] shadow-2xl">
          <video
            key={id}
            ref={video}
            src={`${base}/videos/${id}.mp4`}
            poster={`${base}/videos/${id}.webp`}
            width={1280}
            height={800}
            muted
            playsInline
            preload={seen ? 'auto' : 'none'}
            aria-label={`DISCO: ${title}, with ${disk}`}
            onEnded={() => setNow((now + 1) % features.length)}
            className="block aspect-[1280/800] w-full"
          />
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-white/85">
          <span>{disk}. Data: DSHARP, <a href="https://doi.org/10.3847/2041-8213/aaf741" target="_blank" rel="noreferrer" className="underline">Andrews et al. 2018</a></span>
          <button type="button" onClick={() => setPaused(!paused)} className="rounded-md border border-white/30 px-3 py-1.5 font-medium hover:bg-white/10">{paused ? 'Play' : 'Pause'}</button>
        </div>
      </div>
      <ol className="min-w-0 lg:order-1">
        {features.map(([key, name, text, url], i) => (
          <li key={key} className="relative border-t last:border-b">
            {i === now && <span ref={bar} aria-hidden className="absolute -top-px left-0 h-0.5 w-full origin-left bg-fd-primary" style={{ transform: 'scaleX(0)' }} />}
            <button type="button" aria-expanded={i === now} onClick={() => choose(i)} className={`block w-full py-3 text-left font-semibold ${i === now ? '' : 'text-fd-muted-foreground hover:text-fd-foreground'}`}>{name}</button>
            {i === now && (
              <p className="pb-4 text-sm leading-relaxed text-fd-muted-foreground">
                {text} <Link href={url} className="font-medium whitespace-nowrap text-fd-primary hover:underline">Learn more</Link>
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
