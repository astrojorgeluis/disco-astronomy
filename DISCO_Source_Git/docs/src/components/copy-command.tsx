'use client';
import { useState } from 'react';

export function CopyCommand({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(children);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button type="button" onClick={copy} title="Copy" className="inline-flex h-11 items-center gap-3 rounded-lg border bg-fd-card px-4 font-mono text-sm hover:bg-fd-accent">
      <span className="text-fd-muted-foreground">$</span>
      {children}
      {/* The hidden word keeps room for the longer one, so the button never changes size. */}
      <span className="grid text-right font-sans text-xs text-fd-muted-foreground">
        <span aria-hidden className="invisible col-start-1 row-start-1">Copied</span>
        <span aria-live="polite" className="col-start-1 row-start-1">{copied ? 'Copied' : 'Copy'}</span>
      </span>
    </button>
  );
}
