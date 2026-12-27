import { useEffect, useState } from 'react';
/** Measure the rendered grid rather than approximating axis margins. */
export default function usePlotBounds(root) {
  const [bounds,setBounds]=useState(null);
  useEffect(()=>{
    const element=root.current;
    if(!element)return;
    const measure=()=>{
      const grid=element.querySelector('[data-plot-rect]');
      if(!grid)return;
      const parent=element.getBoundingClientRect(), plot=grid.getBoundingClientRect();
      const next={left:plot.left-parent.left,top:plot.top-parent.top,width:plot.width,height:plot.height};
      setBounds(old=>old && Object.keys(next).every(key=>Math.abs(old[key]-next[key])<.1)?old:next);
      resize.observe(grid);
    };
    const resize=new ResizeObserver(measure);
    const mutations=new MutationObserver(measure);
    resize.observe(element);
    mutations.observe(element,{childList:true,subtree:true});
    measure();
    return ()=>{resize.disconnect();mutations.disconnect();};
  },[root]);
  return bounds;
}
