import React, { useLayoutEffect, useRef } from 'react';
import usePlotBounds from './usePlotBounds';

/** Wide hit strokes make the two clipping boundaries directly draggable. */
export default function ClipHandles({root,domain,limits,onChange}) {
  const bounds=usePlotBounds(root), drag=useRef(null), frame=useRef(null), pending=useRef(null);
  useLayoutEffect(()=>()=>{if(frame.current)cancelAnimationFrame(frame.current);},[]);
  if(!bounds || !(domain[1]>domain[0]))return null;
  const x=value=>bounds.left+(value-domain[0])/(domain[1]-domain[0])*bounds.width;
  const update=(value,which)=>{
    value=Math.max(domain[0],Math.min(domain[1],value));
    const gap=Math.max(Number.EPSILON,Math.abs(limits.vmax-limits.vmin)*1e-6);
    pending.current=which==='min'?[Math.min(value,limits.vmax-gap),limits.vmax]:[limits.vmin,Math.max(value,limits.vmin+gap)];
    if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=null;onChange(...pending.current);});
  };
  const move=e=>{
    if(!drag.current)return;
    const rect=root.current.getBoundingClientRect();
    const t=Math.max(0,Math.min(1,(e.clientX-rect.left-bounds.left)/bounds.width));
    update(domain[0]+t*(domain[1]-domain[0]),drag.current);
    e.stopPropagation();
  };
  const end=e=>{
    move(e);drag.current=null;
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  };
  return <svg className="chart-interaction-overlay" aria-label="Display clipping limits">
    {['min','max'].map(which=>{
      const value=which==='min'?limits.vmin:limits.vmax, px=x(value);
      if(px<bounds.left || px>bounds.left+bounds.width)return null;
      return <g key={which} data-chart-control="clip" role="slider" aria-label={`Clip ${which==='min'?'minimum':'maximum'}`} aria-valuenow={value} aria-valuemin={which==='min'?domain[0]:limits.vmin} aria-valuemax={which==='min'?limits.vmax:domain[1]} tabIndex={0}
        style={{pointerEvents:'all',cursor:'ew-resize'}}
        onPointerDown={e=>{e.preventDefault();e.stopPropagation();drag.current=which;e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={move} onPointerUp={end} onPointerCancel={()=>{drag.current=null;}}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();update(value+(e.key==='ArrowLeft'?-1:1)*(domain[1]-domain[0])/100,which);}}}>
        <line x1={px} x2={px} y1={bounds.top} y2={bounds.top+bounds.height} stroke="transparent" strokeWidth={16}/>
        <line x1={px} x2={px} y1={bounds.top} y2={bounds.top+bounds.height} stroke="var(--disco-danger, #e76a6e)" strokeWidth={2}/>
        <path d={`M ${px-4} ${bounds.top} L ${px+4} ${bounds.top} L ${px} ${bounds.top+6} Z`} fill="var(--disco-danger, #e76a6e)"/>
      </g>;
    })}
  </svg>;
}
