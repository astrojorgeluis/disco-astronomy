export function zoomDomain(domain, focus, factor) {
  const [lo,hi]=domain;
  if (!(hi>lo) || !(factor>0)) return domain;
  return [focus+(lo-focus)*factor,focus+(hi-focus)*factor];
}
export function dragDomain(domain, start, end, pan=false) {
  if (![start,end].every(Number.isFinite) || start===end) return domain;
  return pan ? domain.map(x=>x+start-end) : [Math.min(start,end),Math.max(start,end)];
}

export function chartExtent(data, keys, log=false) {
  let low=Infinity, high=-Infinity;
  for(const row of data) for(const key of keys) {
    for(const value of Array.isArray(row[key])?row[key]:[row[key]]) {
      if(!Number.isFinite(value) || (log && value<=0))continue;
      low=Math.min(low,value);high=Math.max(high,value);
    }
  }
  if(!Number.isFinite(low))return log?[1,10]:[0,1];
  if(log)return [Math.min(1,low),Math.max(10,high*1.05)];
  const padding=(high-low || Math.abs(high) || 1)*.04;
  return [Math.min(0,low-padding),high+padding];
}
export function scaleValue(domain, fraction, log=false) {
  if(log)return Math.exp(Math.log(domain[0])+fraction*Math.log(domain[1]/domain[0]));
  return domain[0]+fraction*(domain[1]-domain[0]);
}
export function zoomScaleDomain(domain, fraction, factor, log=false) {
  if(!log)return zoomDomain(domain,scaleValue(domain,fraction),factor);
  return zoomDomain(domain.map(Math.log),Math.log(scaleValue(domain,fraction,true)),factor).map(Math.exp);
}
export function dragAxes(dx,dy) {
  if(Math.abs(dx)<4 && Math.abs(dy)<4)return null;
  return Math.abs(dx)>Math.abs(dy)*2?'x':Math.abs(dy)>Math.abs(dx)*2?'y':'xy';
}
