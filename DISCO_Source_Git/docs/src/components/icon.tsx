import icons from './icons.json';

/** A button of the interface, as it looks there. `scripts/icons.mjs` copies the drawings. */
export function Icon({ name }: { name: keyof typeof icons }) {
  const { size, paths } = icons[name];
  return (
    <span
      aria-hidden
      className="me-1.5 inline-flex size-6 shrink-0 items-center justify-center rounded border bg-fd-secondary align-middle text-fd-secondary-foreground"
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="size-3.5" fill="currentColor" fillRule="evenodd">
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </span>
  );
}
