import {bridgePaths,labelSegment,pathData} from './routing.js?v=descent-1';

// Keep text on an uninterrupted piece of its own line. Choosing among
// gaps avoids covering a crossing with a text background or an eraser.
function captionGuide(edge,records,placed){
  const need=edge.caption.length*7+14;
  let best,score=-Infinity;
  for(let i=1;i<edge.points.length;i++){
    const a=edge.points[i-1],b=edge.points[i],h=a[1]===b[1];
    const axis=h?0:1,cross=1-axis,fixed=a[cross];
    const start=Math.min(a[axis],b[axis]),end=Math.max(a[axis],b[axis]);
    if(end-start<need)continue;
    const blocks=[];
    for(const r of records){
      for(let j=1;j<r.points.length;j++){
        const c=r.points[j-1],d=r.points[j];
        if(c[axis]!==d[axis])continue;
        if(Math.max(c[cross],d[cross])<fixed-19||Math.min(c[cross],d[cross])>fixed+4)continue;
        const x=c[axis];
        if(x>start&&x<end)blocks.push([x-9,x+9]);
      }
    }
    for(const rect of placed){
      if(rect[cross+2]>=fixed-20&&rect[cross]<=fixed)blocks.push([rect[axis]-6,rect[axis+2]+6]);
    }
    blocks.sort((a,b)=>a[0]-b[0]);
    let cursor=start;
    for(const [left,right] of [...blocks,[end,end]]){
      const size=Math.min(left,end)-cursor;
      const weight=size*(h?1.6:1);
      if(size>=need&&weight>score){
        const mid=cursor+size/2;
        best=h?[[cursor,fixed],[cursor+size,fixed],[mid-need/2,fixed-20,mid+need/2,fixed]]:
          [[fixed,cursor+size],[fixed,cursor],[fixed-20,mid-need/2,fixed,mid+need/2]];
        score=weight;
      }
      cursor=Math.max(cursor,right);
      if(cursor>=end)break;
    }
  }
  if(best){placed.push(best[2]);return best;}
  return labelSegment(edge.points);
}

// Keep the SVG scene and its keyboard/pointer handlers. Only reconcile the
// viewport plus overscan. The logical graph and SVG export always include
// every revealed person, including cards outside the viewport.
export function treeScene(scene,graph,cardMarkup,esc,trial=false){
  const ns='http://www.w3.org/2000/svg';
  const create=(name,parent)=>{
    const el=document.createElementNS(ns,name);
    parent.append(el);
    return el;
  };
  const makeCard=n=>{
    const temp=document.createElementNS(ns,'g');
    temp.innerHTML=cardMarkup(n);
    return temp.firstElementChild;
  };
  function layers(scene){
    return {lines:create('g',scene),cards:create('g',scene),edges:new Map(),people:new Map(),counter:0};
  }
  function badge(card,n,action,caption,label,dy){
    let el=card.querySelector('[data-family="'+action+'"]');
    if(!caption){el?.remove();return;}
    if(!el){
      el=create('g',card);
      el.setAttribute('class','person-badge');
      el.dataset.family=action;
      el.setAttribute('tabindex','0');el.setAttribute('role','button');
      el.innerHTML='<rect y="-11" height="22" rx="11"/><text text-anchor="middle" y="4"/>';
    }
    if(el.dataset.caption===caption&&el.dataset.dy===String(dy))return;
    el.setAttribute('aria-label',label);
    const w=caption.length>2?36:28;
    el.setAttribute('transform',`translate(${n.w-w/2+8} ${n.h-dy})`);
    el.firstElementChild.setAttribute('x',-w/2);
    el.firstElementChild.setAttribute('width',w);
    el.lastElementChild.textContent=caption;
    el.dataset.caption=caption;el.dataset.dy=dy;
  }
  function update(layer,clip){
    const visible=new Set();
    for(const n of graph.nodes.values()){
      if(clip&&(n.x>clip.right||n.x+n.w<clip.x||n.y>clip.bottom||n.y+n.h<clip.y))continue;
      visible.add(n);
      let card=layer.people.get(n);
      if(!card){
        card=makeCard(n);
        if(clip)card.querySelector(':scope > title')?.remove();
        layer.people.set(n,card);
        layer.cards.append(card);
      }
      if(card._x!==n.x||card._y!==n.y){
        card.setAttribute('transform',`translate(${n.x} ${n.y})`);
        card._x=n.x;card._y=n.y;
      }
      if(card._alpha!==n.alpha){card.setAttribute('opacity',n.alpha);card._alpha=n.alpha;}
      if(graph.local&&clip&&!n.privacyHidden){
        const count=graph.hidden(n.id).length;
        if(card._count!==count||card._expanded!==graph.expanded(n.id)){
          card._count=count;card._expanded=graph.expanded(n.id);
          badge(card,n,'more',count?'+'+count:'','Раскрыть ближайшие связи, скрыто '+count,6);
          badge(card,n,'less',card._expanded?'−':'','Свернуть окружение',count?31:6);
        }
      }
    }
    for(const [n,card] of layer.people)if(!visible.has(n)){
      card.remove();layer.people.delete(n);
    }
    const records=graph.edges(clip);
    const showBridges=trial||(graph.nodes.size<700&&records.length<700);
    const paths=showBridges?bridgePaths(records,graph.local?5:6):records.map(r=>pathData(r.points));
    visible.clear();
    const captions=[];
    records.forEach((r,i)=>{
      const key=r.keyString??r.id;
      visible.add(key);
      let entry=layer.edges.get(key);
      if(!entry){
        const el=create('g',layer.lines);
        el.setAttribute('class','relationship-line');

        el.innerHTML=`${clip?'<path class="relationship-hit" fill="none" stroke="transparent" stroke-width="12" vector-effect="non-scaling-stroke" pointer-events="stroke"/>':`<title>${esc(r.title)}</title>`}<path class="relationship-stroke" fill="none" stroke="${r.color}" stroke-width="${r.width}" stroke-linejoin="round" stroke-linecap="${r.dash?'round':'square'}" stroke-dasharray="${r.dash||'none'}"/>`;
        entry={el,path:el.lastElementChild,hit:clip&&el.firstElementChild};
        if(r.marker){
          entry.dot=create('circle',el);
          entry.dot.setAttribute('fill',r.color);entry.dot.setAttribute('r',3);
        }
        if(r.caption&&!clip){
          const id='zoom-label-'+(++layer.counter);
          entry.guide=create('path',el);
          entry.guide.id=id;entry.guide.setAttribute('fill','none');
          entry.label=create('text',el);
          entry.label.setAttribute('class','edge-caption');
          entry.label.setAttribute('style',`fill:${r.color};font:13px Arial,sans-serif;text-anchor:middle`);
          entry.label.setAttribute('dy',-6);
          entry.label.innerHTML=`<textPath href="#${id}" startOffset="50%">${esc(r.caption)}</textPath>`;
        }
        layer.edges.set(key,entry);
      }
      entry.el._connection=r;
      if(entry.alpha!==r.alpha){entry.el.setAttribute('opacity',r.alpha);entry.alpha=r.alpha;}
      if(entry.d!==paths[i]){
        if(entry.hit)entry.hit.setAttribute('d',paths[i]);
        entry.path.setAttribute('d',paths[i]);entry.d=paths[i];
        if(entry.dot){entry.dot.setAttribute('cx',r.marker[0]);entry.dot.setAttribute('cy',r.marker[1]);}
      }
      if(entry.guide){
        const [a,b]=records.length>700?labelSegment(r.points):captionGuide(r,records,captions);

        const guide=pathData([a,b]);
        if(entry.guidePath!==guide){
          entry.guide.setAttribute('d',guide);
          entry.guidePath=guide;
        }
      }
    });
    for(const [key,entry] of layer.edges)if(!visible.has(key)){
      entry.el.remove();layer.edges.delete(key);
    }
  }
  scene.replaceChildren();
  const live=layers(scene);
  // Small and medium trees repaint on a branch revision only. Keep the
  // complete geometry even when rendering a window into a large tree.
  let region,revision;
  return {
    draw({x,y,k},width,height){

      scene.classList.toggle('overview',graph.local&&k<.63);
      const left=-x/k,top=-y/k,right=(width-x)/k,bottom=(height-y)/k;
      if(revision===graph.revision&&region&&left>=region.x&&top>=region.y&&right<=region.right&&bottom<=region.bottom)return;
      const pad=140/k;
      region=graph.nodes.size<=700?{x:-Infinity,y:-Infinity,right:Infinity,bottom:Infinity}:{x:left-pad,y:top-pad,right:right+pad,bottom:bottom+pad};
      revision=graph.revision;
      update(live,region);
    },
    svg(){
      const group=document.createElementNS(ns,'g');
      update(layers(group));
      for(const aux of group.querySelectorAll('.ar-outline'))aux.remove();
      for(const el of group.querySelectorAll('.person-card')){
        el.removeAttribute('data-id');el.removeAttribute('role');el.removeAttribute('tabindex');
      }
      return group.innerHTML;
    }
  };
}
