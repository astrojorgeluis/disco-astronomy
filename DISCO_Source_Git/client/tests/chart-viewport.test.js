import test from 'node:test';
import assert from 'node:assert/strict';
import { ChartViewport } from '../src/viewer/ChartViewport.js';
const rect = {left:20,top:30,width:400,height:200,right:420,bottom:230};
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-9, `${a} != ${b}`);
function harness(options={}) {
  const frames=new Map();let id=0,notifications=0;
  const viewport=new ChartViewport({x:[0,100],y:[-5,15],identity:'image:one',frame:fn=>{frames.set(++id,fn);return id;},cancel:key=>frames.delete(key),...options});
  viewport.subscribe(()=>notifications++);
  return {viewport,frames,get notifications(){return notifications;},flush(){for(const [key,fn] of [...frames]){frames.delete(key);fn();}}};
}

test('Focused line-chart wheel zoom preserves Y and the X anchor',()=>{
  const h=harness();
  const y=h.viewport.view.y;
  assert.equal(h.viewport.wheel(120,rect,-100),true);
  near(h.viewport.view.x[0],2.5);near(h.viewport.view.x[1],92.5);
  assert.equal(h.viewport.view.y,y);
  assert.equal(h.viewport.wheel(10,rect,-100),false);
  assert.equal(h.notifications,0);
  h.flush();assert.equal(h.notifications,1);
  assert.equal(h.viewport.wheel(120,rect,-2000),false);
});

test('Horizontal panning paints before pointer-up and survives chart data refresh',()=>{
  const h=harness();
  h.viewport.pointerDown(120,100,rect,true,1);
  h.viewport.pointerMove(160,100,1);
  h.viewport.view.x.forEach((v,i)=>near(v,[-10,90][i]));
  h.flush();assert.equal(h.notifications,1);
  h.viewport.setExtent({x:[0,100],y:[-8,20],identity:'image:one'});
  assert.ok(h.viewport.drag);
  h.viewport.pointerMove(200,100,1);
  h.viewport.view.x.forEach((v,i)=>near(v,[-20,80][i]));
  assert.deepEqual(h.viewport.view.y,[-8,20]);
  h.viewport.pointerUp(220,100,1);
  h.viewport.view.x.forEach((v,i)=>near(v,[-25,75][i]));
  assert.equal(h.viewport.drag,null);
  assert.equal(h.frames.size,0);
});

test('Horizontal, vertical and box selections control only their requested axes',()=>{
  for(const [end,expectedX,expectedY] of [
    [[220,80],[10,50],[-5,15]],
    [[60,180],[0,100],[0,10]],
    [[220,180],[10,50],[0,10]],
  ]) {
    const {viewport}=harness();
    viewport.pointerDown(60,80,rect,false,2);
    assert.ok(viewport.pointerMove(...end,2));
    viewport.pointerUp(...end,2);
    viewport.view.x.forEach((v,i)=>near(v,expectedX[i]));
    viewport.view.y.forEach((v,i)=>near(v,expectedY[i]));
  }
});

test('Vertical selection on logarithmic counts uses the actual scale',()=>{
  const {viewport}=harness({y:[1,10000],logY:true});
  viewport.pointerDown(120,80,rect,false,3);
  viewport.pointerUp(120,180,3);
  near(viewport.view.y[0],10);near(viewport.view.y[1],1000);
  viewport.reset();assert.deepEqual(viewport.view.y,[1,10000]);
});

test('Escape cancels selection; reset discards pending wheel/pan frames',()=>{
  const h=harness();
  h.viewport.pointerDown(120,80,rect,false,3);
  h.viewport.pointerMove(220,180,3);
  h.viewport.cancelDrag();
  assert.deepEqual(h.viewport.view,{x:[0,100],y:[-5,15]});
  h.viewport.wheel(220,rect,-100);
  h.viewport.reset();
  assert.equal(h.frames.size,0);
  assert.deepEqual(h.viewport.view,{x:[0,100],y:[-5,15]});
  h.flush();assert.deepEqual(h.viewport.view.x,[0,100]);
});

test('Image/product revision changes cancel old gestures even with identical extents',()=>{
  const h=harness();
  h.viewport.pointerDown(120,100,rect,true,8);
  h.viewport.pointerMove(220,100,8);
  h.viewport.setExtent({x:[0,100],y:[-5,15],identity:'image:two'});
  assert.equal(h.viewport.drag,null);assert.equal(h.frames.size,0);
  h.viewport.pointerUp(320,100,8);h.flush();
  assert.deepEqual(h.viewport.view,{x:[0,100],y:[-5,15]});
});

test('A pinned focused viewport retargets rendering without redirecting the main viewer',async()=>{
  const {widgetImageId}=await import('../src/workspace/bindings.js');
  assert.equal(widgetImageId('render',{},'AS209','synthetic'),'synthetic');
  assert.equal(widgetImageId('viewer',{},'AS209','synthetic'),'AS209');
  assert.equal(widgetImageId('render',{imageId:'ODISEA'},'AS209','synthetic'),'ODISEA');
  assert.equal(widgetImageId('render',{},'AS209',null),'AS209');
});

function chartElement() {
  const listeners=new Map(), captured=new Set();
  const element={
    ownerDocument:{createElement(){return {style:{},remove(){this.parentElement=null;}};}},
    querySelector:()=>({getBoundingClientRect:()=>rect}),
    getBoundingClientRect:()=>({left:0,top:0,width:500,height:260}),
    addEventListener:(name,fn)=>listeners.set(name,fn),
    removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);},
    setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id),
    releasePointerCapture:id=>{captured.delete(id);listeners.get('lostpointercapture')?.({pointerId:id});},
    focus(){},appendChild(child){child.parentElement=element;},
    emit(name,patch={}){const event={button:0,detail:1,clientX:120,clientY:100,pointerId:4,target:{closest:()=>null},preventDefault(){this.prevented=true;},stopPropagation(){},...patch};listeners.get(name)?.(event);return event;},
  };
  return {element,listeners,captured};
}

test('DOM chart adapter keeps Shift-pan captured across frame notifications',async()=>{
  const {bindChartViewport}=await import('../src/viewer/ChartViewport.js');
  const h=harness(), dom=chartElement(), detach=bindChartViewport(dom.element,h.viewport);
  dom.element.emit('pointerdown',{shiftKey:true});
  assert.ok(dom.captured.has(4));
  dom.element.emit('pointermove',{clientX:160});h.flush();
  assert.ok(dom.captured.has(4),'painting the chart must not release its drag');
  near(h.viewport.view.x[0],-10);
  dom.element.emit('pointerup',{clientX:220});
  near(h.viewport.view.x[0],-25);assert.equal(dom.captured.size,0);
  detach();assert.equal(dom.listeners.size,0);assert.equal(h.frames.size,0);
});

test('DOM chart adapter cancels a captured old-image drag on context replacement',async()=>{
  const {bindChartViewport}=await import('../src/viewer/ChartViewport.js');
  const h=harness(), dom=chartElement(), detach=bindChartViewport(dom.element,h.viewport);
  dom.element.emit('pointerdown',{shiftKey:true});dom.element.emit('pointermove',{clientX:220});
  h.viewport.setExtent({x:[0,100],y:[-5,15],identity:'new:image:revision'});
  assert.equal(dom.captured.size,0);assert.equal(h.frames.size,0);
  dom.element.emit('pointerup',{clientX:320});h.flush();
  assert.deepEqual(h.viewport.view,{x:[0,100],y:[-5,15]});detach();
});

test('DOM chart adapter leaves clipping handles alone and handles Escape locally',async()=>{
  const {bindChartViewport}=await import('../src/viewer/ChartViewport.js');
  const h=harness(), dom=chartElement(), detach=bindChartViewport(dom.element,h.viewport);
  dom.element.emit('pointerdown',{target:{closest:()=>({})}});
  assert.equal(dom.captured.size,0);assert.equal(h.viewport.drag,undefined);
  dom.element.emit('pointerdown');dom.element.emit('pointermove',{clientX:220,clientY:180});
  const escape=dom.element.emit('keydown',{key:'Escape'});
  assert.ok(escape.prevented);assert.equal(dom.captured.size,0);
  assert.deepEqual(h.viewport.view,{x:[0,100],y:[-5,15]});detach();
});


test('Product focus never redirects a widget to another file, and explicit bindings win',async()=>{
  const {widgetProduct}=await import('../src/workspace/bindings.js');
  const products={deproj:{},residuals:{}};
  assert.equal(widgetProduct({},'AS209','ODISEA','deproj',products),'data');
  assert.equal(widgetProduct({},'AS209','AS209','deproj',products),'deproj');
  assert.equal(widgetProduct({},'AS209','AS209','polar',products),'data');
  assert.equal(widgetProduct({product:'residuals'},'AS209','ODISEA','deproj',products),'residuals');
});
