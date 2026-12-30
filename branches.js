import {generationMap,layout,unconfirmedAncestry,spouseLabel} from './genealogy.js?v=atlas-1';
import {familyLayout} from './geometry.js?v=contour-1';
import {descentJunction,returnCost,straightRuns} from './descent.js?v=descent-1';
import {routingPlan,compactRoutingPlan,associationKey,associationLabel} from './routing.js?v=large-tree-1';

const interpolateX=(a,b,t)=>a+(b-a)*t;
export function reveal(t){
  t=Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
}

// Weighted isotonic projection (pool adjacent violators). Subtract cumulative
// half-widths and margins, project to a nondecreasing sequence, then put the
// widths back. This only pushes apart blocks that would otherwise collide.
function packRow(row){
  const runs=row.runs??=[];
  let cursor=0,length=0;
  for(const b of row.blocks){
    b.shift=cursor+b.width/2;
    cursor+=b.width;
    const w=b.weight;
    let total=(b.target-b.shift)*w,weight=w,start=length;
    while(start>0&&runs[start-1].value>total/weight){
      const last=runs[--start];
      total+=last.total;weight+=last.weight;
    }
    const from=start<length?runs[start].from:b.index;
    const run=runs[start]??={};
    run.from=from;run.total=total;run.weight=weight;run.value=total/weight;
    length=start+1;
  }
  for(let i=0;i<length;i++){
    const run=runs[i],end=i+1<length?runs[i+1].from:row.blocks.length;
    for(let j=run.from;j<end;j++){
      const b=row.blocks[j];
      for(const n of b.pair)n.cx=run.value+b.shift+n.offset;
    }
  }
}

// Plan paths in the whitespace of the final order. Each long connection
// crosses intermediate rows through fixed slots, including on the way back.
// The slot moves with its enclosing cards and never switches sides.
export function planConnections(data,sets,rows,families,associations,hidePrivate,samples,trial=false){
  const uncertain=unconfirmedAncestry(data,sets.direct);
  const routes=[],groups=[],gutters=Array.from({length:rows.length+1},()=>[]);
  const slotsByRow=trial?rows.map(()=>new Map()):null;
  const paired=new Set();
  const group=(owner,members)=>{
    const g={owner,members,channels:new Set(members),lanes:new Map()};
    groups.push(g);
    return g;
  };
  function register(g,src,dst,opts){
    // The relationship determines the ports, even across a pedigree loop.
    // All children start on their family's single lane below the parents.
    const from=src.rank+Number(!opts.top),to=dst.rank+Number(!!opts.bottom);
    const step=Math.sign(to-from),slots=[];
    const returning=trial&&step<0&&!opts.top&&!opts.partner;
    for(let i=from;;i+=step){
      g.lanes.set(i,0);
      if(i===to)break;
      const rank=Math.min(i,i+step),row=rows[rank];
      const x=returning?dst.goal:interpolateX(src.cx,dst.cx,(i-from+.5*step)/(to-from));
      let k;
      if(returning){
        const source=g.pair?junctionX(g):src.goal;
        k=returnGap(row.cards,source,x,g.join?.slots[from-i]);
      }else{
        const next=row.cards.findIndex(n=>n.cx>=x);
        k=next<0?row.cards.length:next;
        // Do not thread a long link through the junction of a couple.
        const prev=row.cards[k-1];
        if(prev?.mate&&prev.side===-1)k+=x<prev.cx+prev.w/2?-1:1;
      }
      const left=row.cards[k-1],right=row.cards[k];
      if(left)g.channels.add(left);
      if(right)g.channels.add(right);
      const slot={left,right,x};
      if(trial){
        const spaces=slotsByRow[rank],key=left||right?k:x;
        if(!spaces.has(key))spaces.set(key,new Map());
        const owners=spaces.get(key);
        if(!owners.has(g))owners.set(g,[]);
        owners.get(g).push(slot);
      }
      slots.push(slot);
    }
    const route={g,src,dst,from,to,step,slots,...opts};
    routes.push(route);
    return route;
  }
  function port(n,key,route,end){
    const list=n[key]??=[];
    list.push({route,end});
  }
  for(const {parents,children,f} of families){
    const ps=[...parents].sort((a,b)=>(trial&&children.length?b.rank-a.rank:0)||Number(b.direct)-Number(a.direct));
    const [a,b]=ps;
    const g=group(f.id,[...ps,...children]);
    const primary=ps.some(x=>x.direct)&&children.some(x=>x.direct);
    const color=primary?'#819273':'#b4bbaa',width=primary?1.8:1.35;
    const together=ps.length===2&&a.mate===b&&(!trial||!paired.has(a));
    if(trial&&together){paired.add(a);paired.add(b);}
    const hidden=hidePrivate&&(f.private||[...f.parents,...f.children].some(id=>data.people.get(id)?.private));
    const title=hidden?'Личная семейная связь':'Семейная связь';
    if(together){
      const [left,right]=a.side===-1?[a,b]:[b,a];
      g.pair={left,right,color,title};
    }
    for(const partner of ps.slice(1)){
      if(together)continue;
      const status=spouseLabel(data,a.id,partner.id);
      const caption=hidden?'Личная связь':children.length?'Семья':status.startsWith('гражданск')?'Гражданский брак':status==='партнёр'?'Партнёрство':'Брак';
      const r=register(g,a,partner,{bottom:true,color,width:1.5,title,caption,partner:true});
      if(trial&&ps.length===2&&children.length){
        g.join=r;
        g.rails=new Map();
      }
      port(partner,'below',r,'end');
    }
    for(const c of children){
      if(a===c)continue;
      const links=c.people.parents.filter(l=>l.family===f.id);
      const disputed=links.some(l=>l.uncertain),adopted=links.some(l=>!l.biological);
      const unconfirmed=f.unconfirmedRelationship||uncertain.ancestors.has(c.id)||links.some(l=>uncertain.roots.has(l.parent));
      const caption=hidden?'':disputed?'Спорное родительство':adopted?'Приёмная связь':'';
      const r=register(g,a,c,{mate:together?b:null,width,color:unconfirmed?'#a76552':color,
        dash:unconfirmed||disputed?'8 6':adopted?'2 5':'',caption,
        title:unconfirmed?'Родство не подтверждено':caption||title});
      port(c,'above',r,'end');
    }
    if(!together||!a.direct||!b.direct)port(a,'below',g,'start');
  }
  for(const {a,b,caption} of associations){
    const g=group('association-'+a.id+'|'+b.id+'|'+caption,[a,b]);
    const r=register(g,a,b,{top:true,bottom:b.rank<a.rank,color:'#9b7147',width:1.6,dash:'7 5',title:caption,caption});
    port(a,'associations',r,'start');
    port(b,'associations',r,'end');
  }
  for(const row of rows)for(const n of row.cards){
    if(trial&&n.associations?.length>1){
      const length=({route:r})=>Math.abs(r.src.goal-r.dst.goal);
      n.associations.sort((a,b)=>length(a)-length(b));
    }
    for(const list of [n.below,n.above])list?.forEach(({route,end},i)=>{
      route[end]=(i-(list.length-1)/2)*Math.min(25,n.w*.42/list.length);
    });
    n.associations?.forEach(({route,end},i)=>{
      const other=route.src===n?route.dst:route.src;
      const side=other.cx<n.cx?-1:1;
      route[end]=side*n.w*(.26+.16*i/n.associations.length);
    });
  }
  // Distinct long links using the same opening get distinct vertical
  // tracks. All offsets fit even at the narrowest animated card gap.
  if(trial)for(const spaces of slotsByRow)for(const owners of spaces.values()){
    if(owners.size<2)continue;
    let i=0;
    for(const slots of owners.values()){
      const shift=(i++/(owners.size-1)-.5)*16;
      for(const slot of slots)slot.shift=shift;
    }
  }
  // Start and destination must both fit the same routing lane.
  const share=(a,b)=>{
    const left=a.min[0]<b.min[0]?a:b,right=left===a?b:a;
    return left.max.every((end,i)=>end+16<=right.min[i]);
  };
  for(const g of groups){
    g.min=new Float64Array(samples.length).fill(Infinity);
    g.max=new Float64Array(samples.length).fill(-Infinity);
    for(const n of g.channels)for(let i=0;i<samples.length;i++){
      const x=samples[i][n.index];
      const margin=n.w/2+(trial?0:14);
      g.min[i]=Math.min(g.min[i],x-margin);
      g.max[i]=Math.max(g.max[i],x+margin);
    }
    for(const i of g.lanes.keys())gutters[i].push(g);
  }
  const heights=gutters.map((list,i)=>{
    const lanes=[];
    for(const g of list.sort((a,b)=>a.min.at(-1)-b.min.at(-1))){
      let lane=lanes.findIndex(x=>share(x,g));
      if(lane===-1)lane=lanes.length;
      lanes[lane]=g;
      g.lanes.set(i,lane);
    }
    return Math.max(1,lanes.length);
  });
  if(trial){
    // Reorder only occupied lanes. A shared family trunk is one interval.
    // If A is above B it can only cut B's incoming or its own outgoing
    // stems. Compare both orders without moving the family cards.
    const ends=new Map();
    for(const r of routes)if(r.from===r.to){
      const g=r.g;
      if(!ends.has(g))ends.set(g,new Map());
      const ports=ends.get(g);
      if(!ports.has(r.from))ports.set(r.from,{up:new Set(),down:new Set(),low:Infinity,high:-Infinity});
      const p=ports.get(r.from);
      const a=r.mate?junctionX(g):r.src.goal+(r.start??g.start??0);
      const b=r.dst.goal+(r.end||0);
      (r.top?p.down:p.up).add(a);
      (r.bottom?p.up:p.down).add(b);
      p.low=Math.min(p.low,a,b);p.high=Math.max(p.high,a,b);
    }
    const hits=(p,ports)=>{
      let count=0;
      for(const x of ports)if(p.low<x&&x<p.high)count++;
      return count;
    };
    for(const [i,list] of gutters.entries()){
      if(heights[i]<2)continue;
      const lanes=Array.from({length:heights[i]},()=>[]);
      for(const g of list)lanes[g.lanes.get(i)].push(g);
      for(let pass=0;pass<6;pass++){
        let changed=false;
        for(let l=1;l<lanes.length;l++){
          let score=0;
          for(const a of lanes[l-1])for(const b of lanes[l]){
            const p=ends.get(a)?.get(i),q=ends.get(b)?.get(i);
            if(!p||!q||p.high<=q.low||q.high<=p.low)continue;
            score+=hits(p,q.up)+hits(q,p.down)-hits(q,p.up)-hits(p,q.down);
          }
          if(score>0){
            [lanes[l-1],lanes[l]]=[lanes[l],lanes[l-1]];
            changed=true;
          }
        }
        if(!changed)break;
      }
      for(const [l,lane] of lanes.entries())for(const g of lane)g.lanes.set(i,l);
    }
  }
  for(const g of groups){delete g.channels;delete g.min;delete g.max;}
  // The channels and lane indices are stable. Only move their coordinates
  // if a newly admitted card actually needs more vertical space.
  const fractions=gutters.map((gutter,i)=>gutter.map(g=>g.lanes.get(i)-(heights[i]-1)/2));
  function position(levels=rows){
    for(const [i,row] of rows.entries()){
      for(const n of row.cards)n.y=levels[i].centre-n.h/2;
    }
    for(const [i,gutter] of gutters.entries()){
      const prev=levels[i-1],next=levels[i];
      const y=prev?prev.centre+prev.height/2:next.centre-next.height/2-110;
      const end=next?next.centre-next.height/2:y+110;
      const pitch=Math.min(19,(end-y-36)/heights[i]);
      for(let j=0;j<gutter.length;j++){
        const g=gutter[j];
        g.lanes.set(i,(y+end)/2+fractions[i][j]*pitch);
        if(g.rails)g.rails.set(i,g.lanes.get(i)-pitch/2);
      }
    }
  }
  position();
  // Two unrelated vertical stems can line up perfectly across the same
  // gutter. In local layouts move the bottom endpoint just off that axis.
  {
    const stems=gutters.map(()=>new Map()),tracks=trial?gutters.map(()=>new Set()):null;
    const reserve=(rank,x,owner)=>{
      const key=Math.round(x/4);
      stems[rank].set(key,owner);
      if(trial)tracks[rank].add(Math.round(x*1e4));
    };
    for(const r of routes){
      const x=r.mate?trial?junctionX(r.g):(r.src.goal+r.mate.goal)/2:r.src.goal+(r.start??r.g.start??0);
      if(!r.top)reserve(r.from,x,r.g.owner);
      if(r.bottom)reserve(r.to,r.dst.goal+(r.end||0),r.g.owner);
    }
    const nudge=(r,rank,node,port)=>{
      const occupied=stems[rank],x=node.goal+(r[port]||0);
      for(const delta of [0,14,-14,27,-27]){
        const owner=occupied.get(Math.round((x+delta)/4));
        if((owner&&owner!==r.g.owner)||Math.abs(x+delta-node.goal)>node.w*.46)continue;
        r[port]=(r[port]||0)+delta;
        reserve(rank,x+delta,r.g.owner);
        break;
      }
    };
    for(const r of routes){
      if(r.top)nudge(r,r.from,r.src,'start');
      if(!r.bottom)nudge(r,r.to,r.dst,'end');
    }
    if(trial)for(const [rank,spaces] of slotsByRow.entries())for(const owners of spaces.values()){
      for(const [g,slots] of owners){
        const {left,right,x,shift=0}=slots[0];
        const l=left?left.goal+left.w/2:null,h=right?right.goal-right.w/2:null;
        const mid=l==null?h==null?x:h-14:h==null?l+14:(l+h)/2;
        const free=d=>[rank,rank+1].every(i=>{
          const owner=stems[i].get(Math.round((mid+d)/4));
          return !owner||owner===g.owner;
        });
        // A very dense opening may be narrower than the normal four-unit
        // clearance. Keep separate axes even there, within the opening.
        let d=[shift,0,6,-6,9,-9,3,-3].find(free);
        if(d==null){
          const count=tracks[rank].size+tracks[rank+1].size+1;
          for(let i=0;i<count;i++){
            d=i===0?shift:-9+18*(i-.5)/count;
            const x=Math.round((mid+d)*1e4);
            if(!tracks[rank].has(x)&&!tracks[rank+1].has(x))break;
          }
        }
        for(const slot of slots)slot.shift=d;
        reserve(rank,mid+d,g.owner);reserve(rank+1,mid+d,g.owner);
      }
    }
    if(trial)for(const g of groups)if(g.join){
      const {src,dst,from,slots,end}=g.join;
      const a=src.goal+(g.start||0),b=slots.length?slotCentre(slots[0],true):dst.goal+end;
      const x=descentJunction(a,b,v=>{
        const owner=stems[from].get(Math.round(v/4));
        return owner&&owner!==g.owner;
      });
      g.offset=x-(a+b)/2;
      reserve(from,x,g.owner);
    }
  }
  return {groups,routes,position,trial};
}

// Turn back up beside the child, staying on the siblings' lane for as
// long as possible. Keep the same gap between neighbours while they move.
function returnGap(cards,source,target,partnerSlot){
  let best=Infinity,index=0;
  for(let k=0;k<=cards.length;k++){
    const left=cards[k-1],right=cards[k];
    if(left?.mate&&left.mate===right)continue;
    if(partnerSlot&&partnerSlot.left===left&&partnerSlot.right===right)continue;
    const low=left?left.goal+left.w/2:-Infinity,high=right?right.goal-right.w/2:Infinity;
    const x=!left?high-14:!right?low+14:(low+high)/2;
    const cost=returnCost(x,source,target);
    if(cost<best){best=cost;index=k;}
  }
  return index;
}
function junctionX({pair:{left,right}}){
  return (left.goal+left.w/2+right.goal-right.w/2)/2;
}
function slotCentre({left,right,x,shift=0},goal=false){
  if(!left&&!right)return x+shift;
  const l=left&&(goal?left.goal:left.cx)+left.occupied/2;
  const r=right&&(goal?right.goal:right.cx)-right.occupied/2;
  return (!left?r-14:!right?l+14:(l+r)/2)+shift;
}
export function drawConnections({groups,routes,trial},clip){
  const edges=[];
  function emit(style,key,points,alpha,marker){
    if(alpha<=0)return;
    if(clip){
      let left=true,right=true,above=true,below=true;
      for(const [x,y] of points){
        if(x>=clip.x)left=false;if(x<=clip.right)right=false;
        if(y>=clip.y)above=false;if(y<=clip.bottom)below=false;
      }
      if(left||right||above||below)return;
    }
    if(trial&&points.length>2)points=straightRuns(points);
    const owner=style.g?.owner??style.owner;
    const base=style.localKey??=owner+'|'+(style.src?.id??'pair')+'|'+(style.dst?.id??'')+'|'+(marker?'dot':'')+'|'+style.color+'|'+(style.caption||'')+'|'+(style.partner?'p':'c');
    edges.push({source:style.src?.id,kind:style.top?'association':style.partner||!style.dst?'pair':'child',
      endPerson:style.dst?.id,key,keyString:key===style?base:base+'|junction',points,alpha,marker,owner,color:style.color,
      title:style.title,dash:style.dash,width:style.width||1.5,caption:style.caption});
  }
  for(const g of groups)if(g.pair){
    const {left,right,color,title}=g.pair;
    const y=left.y+left.h/2,l=left.x+left.w,r=right.x;
    g.mid=[(l+r)/2,y];
    const alpha=Math.min(left.alpha,right.alpha);
    emit({owner:g.owner,color,title},g,[[l,y],[r,y]],alpha,g.members.length>2?g.mid:null);
  }else if(g.join){
    const {src,dst,slots,end,from}=g.join;
    const a=src.cx+(g.start||0),b=slots.length?slotCentre(slots[0]):dst.cx+end;
    g.mid=[(a+b)/2+g.offset,g.rails.get(from)];
  }
  for(const r of routes){
    const {g,src,dst,from,to,step,slots,top,bottom}=r;
    const alpha=Math.min(src.alpha,dst.alpha);
    if(!alpha)continue;
    const x=src.cx+(r.start??g.start??0),y=top?src.y:src.y+src.h;
    const end=dst.cx+(r.end||0);
    const endY=bottom?dst.y+dst.h:dst.y;
    const lanes=r===g.join?g.rails:g.lanes;
    const lane=lanes.get(from);
    // Most links use one gutter. Reject those entirely outside the viewport
    // before allocating paths. Include both stems during a spouse's fade.
    if(clip&&from===to){
      const mx=g.mid?.[0]??x,my=g.mid?.[1]??y;
      if(Math.max(x,mx,end)<clip.x||Math.min(x,mx,end)>clip.right||
         Math.max(y,my,lane,endY)<clip.y||Math.min(y,my,lane,endY)>clip.bottom)continue;
    }
    const tail=[];
    let i=from;
    for(const slot of slots){
      const sx=slotCentre(slot);
      tail.push([sx,lanes.get(i)],[sx,lanes.get(i+step)]);
      i+=step;
    }
    tail.push([end,lanes.get(to)],[end,endY]);
    if(r===g.join){
      emit(r,r,[[x,y],[x,lane],...tail],alpha,g.mid);
      continue;
    }
    // Crossfade the single-parent stem into the couple stem in the same
    // gutter. Sliding its origin across a parent would cut through the card.
    const pairAlpha=r.mate?.alpha??g.join?.dst.alpha??0;
    if(pairAlpha<1)emit(r,r,[[x,y],[x,lane],...tail],alpha*(1-pairAlpha));
    if(pairAlpha>0)emit(r,r.mateKey??={},[g.mid,[g.mid[0],lane],...tail],alpha*pairAlpha);
  }
  return edges;
}

export function treeBounds(nodes){
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const n of nodes.values()){
    x=Math.min(x,n.x);y=Math.min(y,n.y);right=Math.max(right,n.x+n.w);bottom=Math.max(bottom,n.y+n.h);
  }
  return {x:x-80,y:y-150,w:right-x+160,h:bottom-y+300};
}

export function preparePedigree(data,eligible,sets,{measureCard=()=>{},trial=false}={}){
  const {nodes:seed}=(trial?familyLayout:layout)(data,new Set([...sets.direct].filter(id=>eligible.has(id))),sets,{directMode:true});
  const generations=generationMap(data,sets);
  const levels=[...new Set([...eligible].map(id=>generations.get(id)))].sort((a,b)=>a-b);
  const ranks=new Map(levels.map((gen,i)=>[gen,i]));
  const rows=levels.map(()=>({height:0,cards:[]}));
  const all=new Map();
  for(const id of eligible){
    const generation=generations.get(id),rank=ranks.get(generation),direct=seed.has(id);
    const n={id,rank,generation,direct,w:direct?250:184,h:direct?128:100};
    all.set(id,n);
    measureCard(n);
    rows[rank].cards.push(n);
    if(direct)rows[rank].height=Math.max(rows[rank].height,n.h);
  }
  const directHeights=new Map();
  for(const s of seed.values()){
    s.h=all.get(s.id).h;
    directHeights.set(s.rank,Math.max(directHeights.get(s.rank)||0,s.h));
  }
  if(trial||seed.size>=700)compactRoutingPlan(seed,directHeights);
  else routingPlan(data,seed,directHeights);
  // Some pedigrees (e.g. multiple single-parent descendants) have
  // conflicting exact alignments in the legacy layout. Resolve only the
  // actual collisions, without moving distant families.
  for(const row of rows){
    const cards=row.cards.filter(n=>n.direct).sort((a,b)=>seed.get(a.id).x-seed.get(b.id).x);
    if(!cards.some((n,i)=>i&&seed.get(n.id).x-seed.get(cards[i-1].id).x<cards[i-1].w+27.999))continue;
    const blocks=cards.map((n,index)=>{
      n.offset=0;
      return {index,pair:[n],target:seed.get(n.id).x+n.w/2,width:n.w+28,weight:1};
    });
    packRow({blocks});
    for(const n of cards)seed.get(n.id).x=n.cx-n.w/2;
  }
  // Only direct cards set the baseline. Hidden generations beyond either
  // end have a provisional origin outside the bounds of the overview.
  for(const row of rows){
    const direct=row.cards.find(n=>n.direct);
    const s=direct&&seed.get(direct.id);
    row.origin=s?s.y+s.h/2:null;
    row.baseHeight=row.height;
  }
  const first=rows.findIndex(r=>r.origin!==null);
  for(let i=first-1;i>=0;i--)rows[i].origin=rows[i+1].origin-180-(rows[i+1].height||100)/2;
  for(let i=first+1;i<rows.length;i++)if(rows[i].origin===null){
    rows[i].origin=rows[i-1].origin+180+(rows[i-1].height||100)/2;
  }
  for(const row of rows)row.centre=row.origin;
  const associations=[],seen=new Set();
  let index=0;
  for(const n of all.values()){
    n.index=index++;
    n.people=data.people.get(n.id);
    if(n.direct)n.home=seed.get(n.id).x+n.w/2;
    for(const a of n.people.associations){
      const other=all.get(a.id);
      if(!other||other===n)continue;
      const key=associationKey(n.id,a,data);
      if(seen.has(key))continue;
      seen.add(key);
      associations.push({a:n,b:other,caption:associationLabel(a.relation,data.people.get(a.id).sex)});
    }
  }
  const members=ids=>ids.map(id=>all.get(id)).filter(Boolean);
  const families=data.families.map(f=>({f,parents:members(f.parents),children:members(f.children)}));
  return {all,rows,families,associations,seed};
}

// Push only as far as the nearest free gutter on either side of the pin.
// Linear interpolation of two valid solutions preserves vertical clearance.
export function generationCentres(rows,heights,anchor){
  const pin=anchor?.rank??rows.findIndex(r=>r.baseHeight>0);
  const centres=rows.map(r=>r.origin);
  if(anchor)centres[pin]=rows[pin].centre;
  for(const dir of [-1,1])for(let i=pin+dir;i>=0&&i<rows.length;i+=dir){
    const prev=i-dir;
    const edge=centres[prev]+dir*((heights[prev]+heights[i])/2+64);
    if(dir*(edge-centres[i])>0)centres[i]=edge;
  }
  return centres;
}
