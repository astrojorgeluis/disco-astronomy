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
      <span aria-live="polite" className="font-sans text-xs text-fd-muted-foreground">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
