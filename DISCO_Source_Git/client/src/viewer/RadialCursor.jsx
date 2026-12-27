import React, { useEffect, useRef } from 'react';
import { interaction } from './InteractionEngine';
import { rebaseOffsets, skyToDisk } from './scienceCoords';
import usePlotBounds from './usePlotBounds';
import { record } from './metrics';

/** Local geometry only: no HTTP round trip and no re-render of chart series. */
export default function RadialCursor({root,domain,imageId,disk}) {
  const bounds=usePlotBounds(root), line=useRef(null);
  useEffect(()=>{
    const draw=(position,measure=false)=>{
      const node=line.current;
      if(!node)return;
      node.style.display='none';
      if(!bounds || !disk || !position?.disk || position.imageId!==imageId)return;
      const sky=rebaseOffsets(position.east,position.north,position.disk,disk);
      const point=skyToDisk(sky.east,sky.north,disk), radius=Math.hypot(point.minor,point.major);
      if(!Number.isFinite(radius) || radius<domain[0] || radius>domain[1])return;
      const x=bounds.left+(radius-domain[0])/(domain[1]-domain[0])*bounds.width;
      node.setAttribute('x1',x);node.setAttribute('x2',x);
      node.setAttribute('data-radius',radius);
      node.style.display='';
      if(measure)record('radial_cursor_dom_latency',performance.now()-position.inputTime);
    };
    draw(interaction.latest.get('cursor'));
    return interaction.subscribe('cursor',position=>draw(position,true));
  },[bounds,domain,imageId,disk]);
  return <svg className="chart-interaction-overlay" aria-hidden="true"><line ref={line} y1={bounds?.top||0} y2={(bounds?.top||0)+(bounds?.height||0)} stroke="var(--disco-warning)" strokeDasharray="3 3" style={{display:'none'}} /></svg>;
}
