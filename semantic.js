// Semantic zoom lives entirely outside the normal layout and camera.
// Prepare one ordered set of slots. Changing scale never sorts or rebuilds the graph.
import {generationMap,layout,unconfirmedAncestry,spouseLabel} from './genealogy.js?v=semantic-1';
import {routingPlan,compactRoutingPlan,associationKey,associationLabel,bridgePaths,labelSegment,pathData} from './routing.js?v=large-tree-1';

const mixZoom=(a,b,t)=>a+(b-a)*t;
export function reveal(t){
  t=Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
}

// Multi-source shortest paths with small integer edge lengths. A child of a
// direct ancestor is usually a sibling of another person on the backbone.
// Keep the *actual* predecessor even when we place the card near a sibling.
function disclosureOrder(data,all,seed){
  const queue=[[]],direct=[],associations=[],seen=new Set();
  for(const n of all.values()){
    const s=seed.get(n.id);
    n.people=data.people.get(n.id);
    n.links=[];
    n.cost=s?0:Infinity;
    if(s){
      n.home=s.x+s.w/2;
      direct.push(n);
      queue[0].push(n);
    }
    for(const a of n.people.associations){
      const other=all.get(a.id);
      if(!other||other===n)continue;
      const key=associationKey(n.id,a,data);
      if(seen.has(key))continue;
      seen.add(key);
      associations.push({a:n,b:other,caption:associationLabel(a.relation,data.people.get(a.id).sex)});
    }
  }
  const link=(n,other,weight,sibling)=>{
    if(other&&other!==n)n.links.push({other,weight,sibling});
  };
  const families=[];
  for(const f of data.families){
    const parents=f.parents.map(id=>all.get(id)).filter(Boolean);
    const children=f.children.map(id=>all.get(id)).filter(Boolean);
    if(!parents.length)continue;
    families.push({f,parents,children});
    const sibling=children.find(n=>n.direct);
    for(const a of parents){
      for(const b of parents)link(a,b,a.direct?9:5);
      for(const b of children){
        link(a,b,a.direct?5:10,sibling);
        link(b,a,13);
      }
    }
  }
  for(const {a,b} of associations){link(a,b,14);link(b,a,14);}
  const ordered=[];
  for(let i=0;i<queue.length;i++)for(const n of queue[i]||[]){
    if(n.cost!==i)continue;
    ordered.push(n);
    for(const {other,weight,sibling} of n.links){
      const next=i+weight;
      if(other.cost<=next)continue;
      other.cost=next;
      other.via=n;
      other.anchor=sibling?.rank===other.rank?sibling:n;
      (queue[next]??=[]).push(other);
    }
  }
  // Components outside the selected pedigree enter together at the very end.
  // Never draw an invented edge from the focus to an unrelated record.
  let edge=Math.max(...direct.map(n=>n.home+n.w/2));
  for(const n of all.values())if(!Number.isFinite(n.cost)&&!n.island){
    const component=[n];
    edge+=450;
    n.island=edge;
    for(let i=0;i<component.length;i++){
      const v=component[i];
      v.home=edge;
      ordered.push(v);
      for(const {other} of v.links)if(!other.island){other.island=edge;component.push(other);}
    }
  }
  return {ordered,families,associations};
}

// Keep existing couples together, preferring the union carrying the direct
// line. Additional unions still get independent ports and connections.
function orderSlots(rows,ordered,families){
  const priority=g=>g.children.some(n=>n.direct)?2:g.children.length?1:0;
  for(const {parents:ps} of [...families].sort((a,b)=>priority(b)-priority(a))){
    if(ps.length!==2||ps[0].rank!==ps[1].rank||ps.some(n=>n.mate))continue;
    let [a,b]=ps;
    if(a.direct&&b.direct){
      if(a.home>b.home)[a,b]=[b,a];
      if(b.home-a.home>Math.max(a.w,b.w)+75)continue;
    }else if(a.people.sex==='F'||b.people.sex==='M')[a,b]=[b,a];
    a.mate=b;b.mate=a;a.side=-1;b.side=1;
  }
  for(const n of ordered)if(n.anchor){
    const root=n.anchor;
    const siblings=root.sprouts??=[];
    const partner=root.people.spouses.includes(n.id);
    const direction=partner?(n.people.sex==='M'?-1:1):root.side||((siblings.length%2)?1:-1);
    // Small, nested offsets order branches without forcing them apart yet.
    const delta=110/Math.pow(1.7,root.depth||0);
    n.depth=(root.depth||0)+1;
    n.home=root.home+direction*delta*(1-.65/(siblings.length+1));
    siblings.push(n);
  }
  for(const row of rows){
    const blocks=[];
    for(const n of row.cards){
      if(n.mate&&n.side===1)continue;
      const pair=n.mate?[n,n.mate]:[n];
      const first=pair.find(x=>x.direct)||pair.reduce((a,b)=>a.cost<=b.cost?a:b);
      const base=pair.every(x=>x.direct)?(pair[0].home+pair.at(-1).home)/2:first.home;
      const block={pair,base,first};
      for(const x of pair)x.block=block;
      blocks.push(block);
    }
    blocks.sort((a,b)=>a.base-b.base);
    // A previous or later partner must not split the primary couple.
    // Stable topological order keeps the direct families in their seed order.
    let previous;
    for(const b of blocks){
      b.before=new Set();
      if(b.first.direct){
        if(previous)b.before.add(previous);
        previous=b;
      }
    }
    row.blocks=blocks;
  }
  for(const {parents} of families){
    const father=parents.find(n=>n.people.sex==='M');
    const mother=parents.find(n=>n.people.sex==='F');
    if(father&&mother&&father.rank===mother.rank&&father.block!==mother.block)mother.block.before.add(father.block);
  }
  for(const row of rows){
    const sorted=[],seen=new Set();
    function visit(b){
      if(seen.has(b))return;
      seen.add(b);
      for(const prior of b.before)visit(prior);
      sorted.push(b);
    }
    for(const b of row.blocks)visit(b);
    row.blocks=sorted;
    row.cards=sorted.flatMap(b=>b.pair);
  }
}

// We use the measured footprint, local free space and the size of each
// sibling group to stagger additions at the same genealogical distance.
function scheduleCards(rows,ordered){
  const visits=new Map();
  for(const row of rows){
    let prev=-Infinity;
    for(const n of row.cards){
      if(n.direct)prev=n.home+n.w/2;
      else n.room=n.home-prev;
    }
    let next=Infinity;
    for(const n of [...row.cards].reverse()){
      if(n.direct)next=n.home-n.w/2;
      else n.room=Math.min(n.room,next-n.home);
    }
  }
  for(const n of ordered){
    if(n.direct||n.island)continue;
    const count=visits.get(n.anchor)||0;
    visits.set(n.anchor,count+1);
    const density=n.w/(n.w+Math.max(0,n.room));
    const extra=Math.log1p(count)*1.1 + density*1.35 + Math.log(n.w*n.h/18400);
    n.score=Math.max((n.via.score||0)+3,n.cost+Math.min(4.5,extra));
  }
  // Spread ties between branches. Many siblings can have the same score.
  const extras=ordered.filter(n=>!n.direct&&!n.island).sort((a,b)=>a.score-b.score);
  const max=extras.at(-1)?.score||1;
  for(const n of ordered){
    if(n.direct)n.start=-1;
    else if(n.island){n.start=.925;n.fade=.065;}
  }
  for(const [i,n] of extras.entries()){
    const relative=i/Math.max(1,extras.length-1);
    const depth=Math.log1p(n.score/12)/Math.log1p(max/12);
    // Give the busy, early generations more of the gesture range.
    n.start=.112+.765*(.76*relative+.24*depth);
    n.fade=.052;
    n.reserve=Math.min(n.start-.026,.12+.065*n.w/(n.w+Math.max(0,n.room)));
  }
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

function packSample(rows,ordered,families,t,lead,focus){
  // Zero-width slots have no vote in the projection. A full-size slot is
  // reserved before the first nonzero opacity, even between sample knots.
  for(const n of ordered){
    const ramp=n.reserve||.14;
    n.space=n.direct?1:reveal(1+(t-n.start+lead)/ramp);
    n.span=(n.w+(n.direct?28:23))*n.space;
  }
  for(const row of rows){
    row.blocks.forEach((b,index)=>{
      b.index=index;
      const [a,c]=b.pair;
      a.offset=-(c?.span||0)/2;
      if(c)c.offset=a.span/2;
      b.width=a.span+(c?.span||0);
      if(a.direct&&c?.direct){
        const half=(c.home-a.home)/2;
        a.offset=-half;c.offset=half;
        b.width=2*half+a.w+28;
      }
      const n=b.first;
      b.weight=n.direct?(n===focus?100:12):Math.max(1e-12,a.space,c?.space||0);
      b.target=n.direct?n.home-n.offset:b.base;
    });
    packRow(row);
  }
  // Existing direct families vote for their own exact coordinates. Only
  // collisions and close family ties displace them. Side branches follow their own parents /
  // children as space opens up; never apply a translation to the whole tree.
  const passes=ordered.length>1000?3:7;
  for(let pass=0;pass<passes;pass++){
    for(const row of rows)for(const b of row.blocks){
      const n=b.first;
      if(n.direct){
        b.mass=b.weight/12;b.total=b.mass*(n.home-n.offset);
        continue;
      }
      b.mass=.22*b.weight;
      b.total=b.mass*((n.anchor?.cx??n.home)-n.offset);
    }
    for(const {parents,children} of families){
      if(!children.length)continue;
      let mid=0,size=0;
      for(const p of parents){mid+=p.cx*p.space;size+=p.space;}
      if(!size)continue;
      mid/=size;
      for(const c of children){
        if(!c.space||c.rank!==parents[0].rank+1)continue;
        const w=c.space*Math.min(1,size);
        if(c.direct&&parents.every(p=>p.direct)){
          const home=parents.reduce((sum,p)=>sum+p.home,0)/parents.length;
          const delta=c.home-home;
          const strength=1.65;
          c.block.total+=(mid+delta-c.offset)*strength;
          c.block.mass+=strength;
          for(const p of parents){
            p.block.total+=(c.cx+p.cx-mid-delta-p.offset)*strength/size;
            p.block.mass+=strength/size;
          }
          continue;
        }
        if(!c.block.first.direct){
          c.block.total+=(mid-c.offset)*w;
          c.block.mass+=w;
        }
        for(const p of parents)if(p.space&&!p.block.first.direct){
          const weight=w*p.space/size;
          p.block.total+=(c.cx+p.cx-mid-p.offset)*weight;
          p.block.mass+=weight;
        }
      }
    }
    for(const row of rows){
      for(const b of row.blocks)b.target=mixZoom(b.first.cx-b.first.offset,b.total/b.mass,.65);
      packRow(row);
    }
  }
  return Float64Array.from(ordered,n=>n.cx);
}

// Plan paths in the whitespace of the final order. Each long connection
// crosses intermediate rows through fixed slots, including on the way back.
// The slot moves with its enclosing cards and never switches sides.
export function planConnections(data,sets,rows,families,associations,hidePrivate,samples){
  const uncertain=unconfirmedAncestry(data,sets.direct);
  const routes=[],groups=[],gutters=Array.from({length:rows.length+1},()=>[]);
  const group=(owner,members)=>{
    const g={owner,members,channels:new Set(members),lanes:new Map()};
    groups.push(g);
    return g;
  };
  function register(g,src,dst,opts){
    const from=src.rank+Number(!opts.top),to=dst.rank+Number(!!opts.bottom);
    const step=Math.sign(to-from),slots=[];
    for(let i=from;;i+=step){
      g.lanes.set(i,0);
      if(i===to)break;
      const row=rows[Math.min(i,i+step)],x=mixZoom(src.cx,dst.cx,(i-from+.5*step)/(to-from));
      const end=row.cards.findIndex(n=>n.cx>=x);
      const next=end<0?row.cards.length:end;
      // Do not thread a long link through the junction of a couple.
      const k=next&&row.cards[next-1].mate&&row.cards[next-1].side===-1?
        (x<row.cards[next-1].cx+row.cards[next-1].w/2?next-1:next+1):next;
      const left=row.cards[k-1],right=row.cards[k];
      if(left)g.channels.add(left);
      if(right)g.channels.add(right);
      slots.push({left,right,x});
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
    const ps=[...parents].sort((a,b)=>a.start-b.start);
    const [a,b]=ps;
    const g=group(f.id,[...ps,...children]);
    const primary=ps.some(x=>x.direct)&&children.some(x=>x.direct);
    const color=primary?'#819273':'#b4bbaa',width=primary?1.8:1.35;
    const together=ps.length===2&&a.mate===b;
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
    for(const list of [n.below,n.above])list?.forEach(({route,end},i)=>{
      route[end]=(i-(list.length-1)/2)*Math.min(25,n.w*.42/list.length);
    });
    n.associations?.forEach(({route,end},i)=>{
      const other=route.src===n?route.dst:route.src;
      const side=other.cx<n.cx?-1:1;
      route[end]=side*n.w*(.26+.16*i/n.associations.length);
    });
  }
  // Families may share a lane only when their spans stay disjoint through
  // the entire zoom. Endpoints interpolate linearly, so checking the knots
  // of the two trajectories also covers the intervening frames.
  const share=(a,b)=>{
    const start=Math.max(a.first,b.first);
    const left=a.min[start]<b.min[start]?a:b,right=left===a?b:a;
    for(let i=start;i<samples.length;i++)if(left.max[i]+16>right.min[i])return false;
    return true;
  };
  for(const g of groups){
    g.first=Math.max(0,Math.floor(Math.min(...g.members.map(n=>n.start))*(samples.length-1)));
    g.min=new Float64Array(samples.length).fill(Infinity);
    g.max=new Float64Array(samples.length).fill(-Infinity);
    for(const n of g.channels)for(let i=g.first;i<samples.length;i++){
      const x=samples[i][n.index];
      g.min[i]=Math.min(g.min[i],x-n.w/2-14);
      g.max[i]=Math.max(g.max[i],x+n.w/2+14);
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
        gutter[j].lanes.set(i,(y+end)/2+fractions[i][j]*pitch);
      }
    }
  }
  position();
  // Two unrelated vertical stems can line up perfectly across the same
  // gutter. In local layouts move the bottom endpoint just off that axis.
  if(samples.length===2){
    const stems=gutters.map(()=>new Map());
    const reserve=(rank,x,owner)=>{
      const key=Math.round(x/4);
      stems[rank].set(key,owner);
    };
    for(const r of routes){
      const x=r.mate?(r.src.goal+r.mate.goal)/2:r.src.goal+(r.start??r.g.start??0);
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
  }
  return {groups,routes,position};
}

function slotCentre({left,right,x}){
  if(!left&&!right)return x;
  if(!left)return right.cx-right.occupied/2-14;
  if(!right)return left.cx+left.occupied/2+14;
  return (left.cx+left.occupied/2+right.cx-right.occupied/2)/2;
}
export function drawConnections({groups,routes},clip){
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
    const owner=style.g?.owner??style.owner;
    const base=style.localKey??=owner+'|'+(style.src?.id??'pair')+'|'+(style.dst?.id??'')+'|'+(marker?'dot':'')+'|'+style.color+'|'+(style.caption||'')+'|'+(style.partner?'p':'c');
    edges.push({endPerson:style.dst?.id,key,keyString:key===style?base:base+'|junction',points,alpha,marker,owner,color:style.color,
      title:style.title,dash:style.dash,width:style.width||1.5,caption:style.caption});
  }
  for(const g of groups)if(g.pair){
    const {left,right,color,title}=g.pair;
    const y=left.y+left.h/2,l=left.x+left.w,r=right.x;
    g.mid=[(l+r)/2,y];
    const alpha=Math.min(left.alpha,right.alpha);
    emit({owner:g.owner,color,title},g,[[l,y],[r,y]],alpha,g.members.length>2?g.mid:null);
  }
  for(const r of routes){
    const {g,src,dst,from,to,step,slots,top,bottom}=r;
    const alpha=Math.min(src.alpha,dst.alpha);
    if(!alpha)continue;
    const x=src.cx+(r.start??g.start??0),y=top?src.y:src.y+src.h;
    const end=dst.cx+(r.end||0);
    const endY=bottom?dst.y+dst.h:dst.y;
    const lane=g.lanes.get(from);
    // Most links use one gutter. Reject those entirely outside the viewport
    // before allocating paths. Include both stems during a spouse's fade.
    if(clip&&from===to){
      const mx=r.mate?g.mid[0]:x,my=r.mate?g.mid[1]:y;
      if(Math.max(x,mx,end)<clip.x||Math.min(x,mx,end)>clip.right||
         Math.max(y,my,lane,endY)<clip.y||Math.min(y,my,lane,endY)>clip.bottom)continue;
    }
    const tail=[];
    let i=from;
    for(const slot of slots){
      const sx=slotCentre(slot);
      tail.push([sx,g.lanes.get(i)],[sx,g.lanes.get(i+step)]);
      i+=step;
    }
    tail.push([end,g.lanes.get(to)],[end,endY]);
    // Crossfade the single-parent stem into the couple stem in the same
    // gutter. Sliding its origin across a parent would cut through the card.
    const pairAlpha=r.mate?r.mate.alpha:0;
    if(pairAlpha<1)emit(r,r,[[x,y],[x,lane],...tail],alpha*(1-pairAlpha));
    if(pairAlpha>0)emit(r,r.mateKey??={},[g.mid,[g.mid[0],lane],...tail],alpha*pairAlpha);
  }
  return edges;
}

export function zoomBounds(nodes){
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const n of nodes.values()){
    x=Math.min(x,n.x);y=Math.min(y,n.y);right=Math.max(right,n.x+n.w);bottom=Math.max(bottom,n.y+n.h);
  }
  return {x:x-80,y:y-150,w:right-x+160,h:bottom-y+300};
}

export function preparePedigree(data,eligible,sets,{hidePrivate=false,measureCard=()=>{},width=1000,height=800}={}){
  const backbone=layout(data,new Set([...sets.direct].filter(id=>eligible.has(id))),sets,{directMode:true,verticalBranches:true});
  const seed=backbone.nodes;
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
  const plan=seed.size>=700?compactRoutingPlan(seed,directHeights):routingPlan(data,seed,directHeights);
  // Some pedigrees (e.g. multiple single-parent descendants) have
  // conflicting exact alignments in the legacy layout. Resolve only the
  // actual collisions, with the same stable seed for both experiments.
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
  const {ordered,families,associations}=disclosureOrder(data,all,seed);
  ordered.forEach((n,i)=>n.index=i);
  return {all,rows,ordered,families,associations,seed,backbone,plan};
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

export function overviewBounds({backbone,plan},bounds,width,height){
  const x=Math.min(backbone.bounds.x,bounds.x);
  const w=Math.max(backbone.bounds.x+backbone.bounds.w,bounds.x+bounds.w)-x;
  const baseBounds={x,w,y:-100,h:Math.max(plan.height+140,bounds.y+bounds.h+100)};
  return {baseBounds,baseScale:Math.max(.002,Math.min(.5,(width-44)/w,(height-90)/baseBounds.h))};
}

// The two experiments share the direct/upward seed, never a zoom schedule.
export function semanticLayout(data,eligible,sets,options={}){
  const {hidePrivate=false,width=1000,height=800}=options;
  const prepared=preparePedigree(data,eligible,sets,options);
  const {all,rows,ordered,families,associations,seed}=prepared;
  orderSlots(rows,ordered,families);
  scheduleCards(rows,ordered);
  const steps=eligible.size>1000?40:72;
  const root=all.get(sets.ancestors.keys().next().value);
  const space=[];
  const samples=Array.from({length:steps+1},(_,i)=>{
    const sample=packSample(rows,ordered,families,i/steps,1/steps,root);
    if(i===0)for(const n of ordered)if(n.direct)sample[n.index]=n.home;
    space.push(Float32Array.from(ordered,n=>n.space));
    return sample;
  });
  const connections=planConnections(data,sets,rows,families,associations,hidePrivate,samples);
  const graph={all,nodes:new Map(),rows,progress:-1,edges:clip=>drawConnections(connections,clip)};
  const heights=rows.map(r=>r.baseHeight);
  const tall=ordered.filter(n=>!n.direct&&n.h>rows[n.rank].baseHeight);
  graph.at=t=>{
    t=Math.min(1,Math.max(0,t));
    if(t===graph.progress)return;
    const p=t*steps,k=Math.min(steps-1,Math.floor(p));
    const a=samples[k],b=samples[k+1];
    graph.progress=t;
    graph.nodes.clear();
    for(let i=0;i<ordered.length;i++){
      const n=ordered[i];
      n.cx=mixZoom(a[i],b[i],p-k);n.x=n.cx-n.w/2;
      n.alpha=n.direct?1:reveal((t-n.start)/n.fade);
      n.occupied=n.alpha?n.w:n.w*mixZoom(space[k][i],space[k+1][i],p-k);
      if(n.alpha>0)graph.nodes.set(n.id,n);
    }
    for(let i=0;i<rows.length;i++)heights[i]=rows[i].baseHeight;
    for(const n of tall){
      const base=rows[n.rank].baseHeight;
      heights[n.rank]=Math.max(heights[n.rank],base+(n.h-base)*n.occupied/n.w);
    }
    if(rows.some((r,i)=>r.height!==heights[i])){
      const centres=generationCentres(rows,heights);
      rows.forEach((r,i)=>{r.height=heights[i];r.centre=centres[i];});
      connections.position();
    }
    graph.bounds=zoomBounds(graph.nodes);
  };
  graph.at(0);
  Object.assign(graph,overviewBounds(prepared,graph.bounds,width,height));
  // k is the actual camera scale. z is the instantaneous gesture scale.
  // Until names reach 17 CSS px these are identical, with no reservations.
  // Above it, allocate most of each delta to spacing rather than glyphs.
  const range=Math.min(6.6,Math.max(3,Math.log1p(eligible.size-seed.size)*.91));
  graph.maxZoom=eligible.size>seed.size?Math.exp(range):1.42;
  graph.screen=z=>z<=1?z:1+.24*(1-Math.exp(-Math.log(z)/.24))+.18*Math.log(z)/range;
  graph.scale=z=>graph.at(z<=1?0:Math.log(z)/range);
  return graph;
}

// World coordinates in a card's local frame remain fixed during reflow.
// Empty canvas has its own stationary world coordinates.
export function zoomAnchor(graph,camera,px,py){
  const wx=(px-camera.x)/camera.k,wy=(py-camera.y)/camera.k;
  let hit;
  for(const n of graph.nodes.values()){
    if(wy>=n.y&&wy<=n.y+n.h&&wx>=n.x&&wx<=n.x+n.w){hit=n;break;}
  }
  const x=wx-(hit?.cx||0),y=wy-(hit?.y||0);
  return z=>{
    graph.scale(z);
    const k=graph.screen?graph.screen(z):z;
    return {k,z,x:px-(x+(hit?.cx||0))*k,y:py-(y+(hit?.y||0))*k};
  };
}

export function zoomController(graph,getCamera,apply){
  let input=null,frame=null,gesture=null,motion=null;
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  function cancel(){
    if(frame!==null)cancelAnimationFrame(frame);
    frame=null;input=null;gesture=null;
  }
  function dispose(){
    cancel();
    if(motion!==null)cancelAnimationFrame(motion);
    motion=null;
  }
  function animate(now){
    motion=null;
    const pin=gesture?.person,before=pin?.cx,top=pin?.y;
    const busy=graph.tick(now);
    const camera=getCamera();
    if(pin){camera.x+=(before-pin.cx)*camera.k;camera.y+=(top-pin.y)*camera.k;}
    if(!input)apply(camera);
    if(busy)motion=requestAnimationFrame(animate);
  }
  function redraw(){
    if(reduced())graph.finish();
    if(graph.busy()&&motion===null)motion=requestAnimationFrame(animate);
    if(!input)apply(getCamera());
  }
  function flush(){
    const {k,x,y,advance,person}=input;
    input=null;frame=null;
    if(advance&&person){
      graph.expand(person.id,advance);
      if(reduced())graph.finish();
      if(graph.busy()&&motion===null)motion=requestAnimationFrame(animate);
    }
    const camera=getCamera();
    apply(zoomAnchor(graph,camera,x,y)(k));
  }
  return {
    zoom(factor,x,y,{shift=false,now=performance.now(),cameraOnly=false,pinch=false}={}){
      const camera=getCamera();
      if(!input){
        // A manual gesture immediately interrupts a search transition.
        if(frame!==null)cancel();
        input={k:camera.z??camera.k,advance:0};
        frame=requestAnimationFrame(flush);
      }
      if(graph.local){
        // Lock even a miss. OS momentum events keep the gesture alive, but
        // there is no timeout to wait for before drawing the current frame.
        if(!gesture||now-gesture.last>180||cameraOnly){
          const wx=(x-camera.x)/camera.k,wy=(y-camera.y)/camera.k;
          let person;
          if(!shift&&!cameraOnly)for(const n of graph.nodes.values()){
            if(n.alpha>.25&&wx>=n.x&&wx<=n.x+n.w&&wy>=n.y&&wy<=n.y+n.h){
              person=n;break;
            }
          }
          gesture={person,x,y};
        }
        gesture.last=now;
        const n=gesture.person;
        if(n&&!shift&&!cameraOnly){
          const threshold=16/(n.direct?17:14);
          const extra=Math.log(input.k*factor/Math.max(threshold,input.k));
          input.advance+=Math.max(0,extra)/.64;
          input.person=n;
          if(!pinch){x=gesture.x;y=gesture.y;}
        }
      }
      // Combine only events for THIS paint. Clamp each one so reversal
      // at a limit never has to consume any overshoot.
      input.k=Math.min(graph.maxZoom??3,Math.max(.002,input.k*factor));
      input.x=x;input.y=y;
    },
    cancel,dispose,redraw,endGesture(){gesture=null;},
    visit(n,x,y){
      cancel();
      const camera=getCamera(),k0=camera.k,target=Math.max(graph.visitScale||1,k0);
      const sx=camera.x+n.cx*k0,sy=camera.y+(n.y+n.h/2)*k0;
      const start=performance.now();
      function step(now){
        const t=Math.min(1,Math.max(0,(now-start)/650)),u=reveal(t);
        const k=t===1?target:k0*(target/k0)**u;
        const z=camera.z&&k0===target?camera.z:k;
        graph.scale(z);
        frame=t===1?null:requestAnimationFrame(step);
        apply({k,z,x:mixZoom(sx,x,u)-n.cx*k,y:mixZoom(sy,y,u)-(n.y+n.h/2)*k});
      }
      if(reduced())step(start+650);
      else frame=requestAnimationFrame(step);
    }
  };
}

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
export function semanticScene(scene,graph,cardMarkup,esc){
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
        if(graph.local&&clip)card.querySelector(':scope > title')?.remove();
        layer.people.set(n,card);
        layer.cards.append(card);
      }
      if(card._x!==n.x||card._y!==n.y){
        card.setAttribute('transform',`translate(${n.x} ${n.y})`);
        card._x=n.x;card._y=n.y;
      }
      if(card._alpha!==n.alpha){card.setAttribute('opacity',n.alpha);card._alpha=n.alpha;}
      if(graph.local&&clip){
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
    const paths=records.length<700?bridgePaths(records,5):records.map(r=>pathData(r.points));
    visible.clear();
    const captions=[];
    records.forEach((r,i)=>{
      const key=graph.local?r.keyString:r.key;
      visible.add(key);
      let entry=layer.edges.get(key);
      if(!entry){
        const el=create('g',layer.lines);
        el.setAttribute('class','relationship-line');
        el._connection={owner:r.owner,endPerson:r.endPerson};
        el.innerHTML=`<title>${esc(r.title)}</title><path class="relationship-stroke" fill="none" stroke="${r.color}" stroke-width="${r.width}" stroke-linejoin="round" stroke-linecap="${r.dash?'round':'square'}" stroke-dasharray="${r.dash||'none'}"/>`;
        entry={el,path:el.lastElementChild};
        if(r.marker){
          entry.dot=create('circle',el);
          entry.dot.setAttribute('fill',r.color);entry.dot.setAttribute('r',3);
        }
        if(r.caption){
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
      if(entry.alpha!==r.alpha){entry.el.setAttribute('opacity',r.alpha);entry.alpha=r.alpha;}
      if(entry.d!==paths[i]){
        entry.path.setAttribute('d',paths[i]);entry.d=paths[i];
        if(entry.dot){entry.dot.setAttribute('cx',r.marker[0]);entry.dot.setAttribute('cy',r.marker[1]);}
      }
      if(entry.guide){
        const [a,b]=records.length>700?labelSegment(r.points):captionGuide(r,records,captions);
        const length=Math.hypot(a[0]-b[0],a[1]-b[1]);
        const guide=pathData([a,b]);
        if(entry.guidePath!==guide){
          entry.label.setAttribute('opacity',reveal((length-r.caption.length*7)/18));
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
  let region,progress;
  return {
    draw({x,y,k,z=k},width,height){
      graph.scale(z);
      if(graph.local)scene.classList.toggle('overview',k<.63);
      const left=-x/k,top=-y/k,right=(width-x)/k,bottom=(height-y)/k;
      if(progress===graph.progress&&region&&left>=region.x&&top>=region.y&&right<=region.right&&bottom<=region.bottom)return;
      const pad=140/k;
      region={x:left-pad,y:top-pad,right:right+pad,bottom:bottom+pad};
      progress=graph.progress;
      update(live,region);
    },
    svg(){
      const group=document.createElementNS(ns,'g');
      update(layers(group));
      return group.innerHTML;
    }
  };
}
