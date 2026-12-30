// Camera-only transforms. Manual input composes immediately, with one
// paint per display frame. The camera has no knowledge of the family graph.
export function scaleAt(camera,factor,x,y,dx=0,dy=0){
  const k=Math.max(.002,Math.min(3,camera.k*factor));
  const ratio=k/camera.k;
  return {x:x+dx-(x-camera.x)*ratio,y:y+dy-(y-camera.y)*ratio,k};
}

export function cameraController(paint){
  let view={x:0,y:0,k:1},pending=null,animation=null;
  function cancel(){
    if(animation!==null)cancelAnimationFrame(animation);
    animation=null;
  }
  function flush(){
    if(pending!==null)cancelAnimationFrame(pending);
    pending=null;
    paint(view);
  }
  function set(next){
    cancel();
    view=next;
    flush();
  }
  function input(factor,x,y,dx=0,dy=0){
    cancel();
    view=scaleAt(view,factor,x,y,dx,dy);
    if(pending===null)pending=requestAnimationFrame(()=>{pending=null;paint(view);});
  }
  // Programmatic navigation only. The first manual event interrupts it.
  function visit(target,duration,done){
    cancel();
    const from=view,start=performance.now();
    const frame=now=>{
      const t=Math.max(0,Math.min(1,(now-start)/duration));
      const u=1-(1-t)**3;
      const interpolate=key=>from[key]+(target[key]-from[key])*u;
      set(t===1?target:{x:interpolate('x'),y:interpolate('y'),k:interpolate('k')});
      if(t<1)animation=requestAnimationFrame(frame);
      else done?.();
    };
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)frame(start+duration);
    else animation=requestAnimationFrame(frame);
  }
  return {get view(){return view;},set,cancel,input,visit};
}

export function bindCanvas(port,camera,{activate,zoom,fit}){
  const pointers=new Map();
  let start,dragged=false;
  port.addEventListener('wheel',e=>{
    e.preventDefault();
    const r=port.getBoundingClientRect();
    const dy=(e.deltaY||(e.shiftKey?e.deltaX:0))*(e.deltaMode===1?16:e.deltaMode===2?r.height:1);
    if(pointers.size)dragged=true;
    camera.input(Math.exp(-dy*.0015),e.clientX-r.left,e.clientY-r.top);
  },{passive:false});
  port.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    camera.cancel();
    const point={x:e.clientX,y:e.clientY};
    if(!pointers.size){start=point;dragged=false;}
    else dragged=true;
    pointers.set(e.pointerId,point);
    port.setPointerCapture(e.pointerId);
  });
  const distance=([a,b])=>Math.hypot(a.x-b.x,a.y-b.y);
  port.addEventListener('pointermove',e=>{
    const old=pointers.get(e.pointerId);
    if(!old)return;
    const next={x:e.clientX,y:e.clientY};
    if(!dragged&&distance([start,next])<3)return;
    dragged=true;
    const dx=next.x-old.x,dy=next.y-old.y;
    const before=[...pointers.values()];
    pointers.set(e.pointerId,next);
    if(pointers.size===2){
      const r=port.getBoundingClientRect(),[a,b]=before;
      const d=distance(before);
      if(d>0)camera.input(distance([...pointers.values()])/d,(a.x+b.x)/2-r.left,(a.y+b.y)/2-r.top,dx/2,dy/2);
    }else if(pointers.size===1)camera.input(1,0,0,dx,dy);
  });
  port.addEventListener('pointerup',e=>{
    if(!pointers.delete(e.pointerId)||dragged||pointers.size)return;
    const target=document.elementFromPoint(e.clientX,e.clientY);
    if(target&&port.contains(target))activate(target);
  });
  for(const name of ['pointercancel','lostpointercapture'])port.addEventListener(name,e=>{
    if(pointers.delete(e.pointerId))dragged=true;
  });
  port.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    const arrows={ArrowLeft:[60,0],ArrowRight:[-60,0],ArrowUp:[0,60],ArrowDown:[0,-60]};
    if(e.target.closest('[data-id]')&&(e.key==='Enter'||e.key===' '))activate(e.target);
    else if(arrows[e.key])camera.input(1,0,0,...arrows[e.key]);
    else if(e.key==='+'||e.key==='=')zoom(1.25);
    else if(e.key==='-')zoom(.8);
    else if(e.key==='0')fit();
    else return;
    e.preventDefault();
  });
}
