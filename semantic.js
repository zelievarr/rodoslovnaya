// Semantic zoom lives entirely outside the normal layout and camera.
// Prepare one ordered set of slots. Changing scale never sorts or rebuilds the graph.
import {generationMap,layout,unconfirmedAncestry,spouseLabel} from './genealogy.js?v=semantic-1';
import {routingPlan,compactRoutingPlan,associationKey,associationLabel,bridgePaths,labelSegment,pathData} from './routing.js?v=large-tree-1';

const mixZoom=(a,b,t)=>a+(b-a)*t;
function reveal(t){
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
    if(a.people.sex==='F'||b.people.sex==='M')[a,b]=[b,a];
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
  const scores=[];
  for(const n of ordered){
    if(n.direct||n.island)continue;
    const count=visits.get(n.anchor)||0;
    visits.set(n.anchor,count+1);
    const density=n.w/(n.w+Math.max(0,n.room));
    const extra=Math.log1p(count)*1.1 + density*1.35 + Math.log(n.w*n.h/18400);
    n.score=Math.max((n.via.score||0)+3,n.cost+Math.min(4.5,extra));
    scores.push(n.score);
  }
  scores.sort((a,b)=>a-b);
  const max=scores.at(-1)||1;
  let index=0;
  const percentiles=new Map();
  for(const score of scores)if(!percentiles.has(score))percentiles.set(score,index++);
  for(const n of ordered){
    if(n.direct){n.start=-1;continue;}
    if(n.island){n.start=.925;n.fade=.065;continue;}
    const relative=percentiles.get(n.score)/Math.max(1,index-1);
    const depth=Math.log1p(n.score/12)/Math.log1p(max/12);
    n.start=.17+.665*(.53*relative+.47*depth);
    n.fade=.075;
  }
}

// Weighted isotonic projection (pool adjacent violators). Subtract cumulative
// half-widths and margins, project to a nondecreasing sequence, then put the
// widths back. This only pushes apart blocks that would otherwise collide.
function packRow(row){
  const runs=[];
  let cursor=0;
  for(const b of row.blocks){
    b.shift=cursor+b.width/2;
    cursor+=b.width;
    const w=b.weight;
    let total=(b.target-b.shift)*w,weight=w,start=runs.length;
    while(start>0&&runs[start-1].value>total/weight){
      const last=runs[--start];
      total+=last.total;weight+=last.weight;
    }
    const from=start<runs.length?runs[start].from:b.index;
    runs.length=start;
    runs.push({from,total,weight,value:total/weight});
  }
  for(let i=0;i<runs.length;i++){
    const run=runs[i],end=runs[i+1]?.from??row.blocks.length;
    for(let j=run.from;j<end;j++){
      const b=row.blocks[j];
      for(const n of b.pair)n.cx=run.value+b.shift+n.offset;
    }
  }
}

function packSample(rows,ordered,families,t,lead,focus){
  for(const n of ordered){
    n.space=n.direct?1:reveal((t-n.start+lead+.145)/.145);
    n.span=(n.w+28)*n.space;
  }
  for(const row of rows){
    row.blocks.forEach((b,index)=>{
      b.index=index;
      const [a,c]=b.pair;
      const size=a.span+(c?.span||0);
      a.offset=-(c?.span||0)/2;
      if(c)c.offset=a.span/2;
      b.width=size+Math.max(a.space,c?.space||0)*(28*t);
      if(a.direct&&c?.direct)b.width=Math.max(b.width,Math.abs(a.home-c.home)+a.w+28);
      b.weight=b.first.direct?1:1e-12+Math.max(a.space,c?.space||0);
      b.target=b.base;
    });
    packRow(row);
  }
  // Share the displacement of a crowded row with the rest of that branch.
  // For a direct relationship preserve its original offset, including a
  // perfectly vertical single-parent stem. Lateral children pull towards
  // their own family, never towards the middle of the whole chart.
  const passes=ordered.length>900?6:13;
  for(let pass=0;pass<passes;pass++){
    for(const row of rows)for(const b of row.blocks){
      const n=b.first;
      const weight=(n.direct ? .48 : .12)*Math.max(1e-12,n.space,n.mate?.space||0);
      b.total=weight*(n.direct?n.home-n.offset:n.anchor?.cx??n.home);
      b.mass=weight;
    }
    for(const family of families){
      const {parents:ps,children}=family;
      if(!children.length)continue;
      let mid=0,base=0,size=0,directSize=0;
      for(const p of ps){
        mid+=p.cx*p.space;size+=p.space;
        if(p.direct){base+=p.home;directSize++;}
      }
      if(!size)continue;
      mid/=size;
      if(directSize)base/=directSize;
      for(const c of children){
        if(!c.space||c.rank!==ps[0].rank+1)continue;
        const direct=c.direct&&directSize;
        const strength=(direct?4:1)*c.space*Math.min(1,size);
        const delta=direct?c.home-base:0;
        c.block.total+=(mid+delta-c.offset)*strength;
        c.block.mass+=strength;
        for(const p of ps){
          const w=strength*p.space/size;
          p.block.total+=(c.cx-delta+p.cx-mid-p.offset)*w;
          p.block.mass+=w;
        }
      }
    }
    for(const row of rows){
      for(const b of row.blocks){
        b.target=mixZoom(b.first.cx-b.first.offset,b.total/b.mass,.65);
        b.weight=b.mass;
      }
      packRow(row);
    }
  }
  // Keep the focus exactly beneath its direct parents when it is the
  // only direct child. Translating its whole row preserves all slot gaps.
  const main=focus.parentsBlock;
  if(main){
    const shift=main.reduce((sum,n)=>sum+n.cx-n.home,0)/main.length-(focus.cx-focus.home);
    for(const n of rows[focus.rank].cards)n.cx+=shift;
  }
  const shift=focus.cx-focus.home;
  return Float64Array.from(ordered,n=>n.cx-shift);
}

// Plan paths in the whitespace of the final order. Each long connection
// crosses intermediate rows through fixed slots, including on the way back.
// The slot moves with its enclosing cards and never switches sides.
function planConnections(data,sets,rows,families,associations,hidePrivate,seed,samples){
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
      slots.push({left,right});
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
    const g=group('association-'+groups.length,[a,b]);
    const r=register(g,a,b,{top:true,bottom:b.rank<a.rank,color:'#9b7147',width:1.6,dash:'7 5',title:caption,caption});
    port(a,'associations',r,'start');
    port(b,b.rank<a.rank?'below':'associations',r,'end');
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
  // Reuse the normal direct/upward generation centres. Add space only when
  // a new, taller card actually needs the gutter, never to fit hidden people.
  for(const row of rows){
    const direct=row.cards.find(n=>n.direct),s=direct&&seed.get(direct.id);
    row.centre=s?s.y+s.h/2:null;
  }
  const first=rows.findIndex(r=>r.centre!==null);
  for(let i=first-1;i>=0;i--)rows[i].centre=rows[i+1].centre-130-(rows[i+1].height+rows[i].height)/2;
  for(let i=first+1;i<rows.length;i++)if(rows[i].centre===null){
    rows[i].centre=rows[i-1].centre+130+(rows[i-1].height+rows[i].height)/2;
  }
  for(const [i,row] of rows.entries()){
    if(i>0){
      const prev=rows[i-1];
      row.centre=Math.max(row.centre,prev.centre+(prev.height+row.height)/2+64);
    }
    for(const n of row.cards)n.y=row.centre-n.h/2;
  }
  for(const [i,gutter] of gutters.entries()){
    const prev=rows[i-1],next=rows[i];
    const y=prev?prev.centre+prev.height/2:next.centre-next.height/2-110;
    const end=next?next.centre-next.height/2:y+110;
    const count=heights[i],pitch=Math.min(19,(end-y-36)/count);
    for(const g of gutter)g.lanes.set(i,(y+end)/2+(g.lanes.get(i)-(count-1)/2)*pitch);
  }
  return {groups,routes};
}

function slotCentre({left,right}){
  if(!left)return right.cx-right.occupied/2-14;
  if(!right)return left.cx+left.occupied/2+14;
  return (left.cx+left.occupied/2+right.cx-right.occupied/2)/2;
}
function drawConnections({groups,routes},clip){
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
    edges.push({key,points,alpha,marker,owner:style.g?.owner??style.owner,color:style.color,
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
    const tail=[];
    let i=from;
    for(const slot of slots){
      const sx=slotCentre(slot);
      tail.push([sx,g.lanes.get(i)],[sx,g.lanes.get(i+step)]);
      i+=step;
    }
    tail.push([end,g.lanes.get(to)],[end,bottom?dst.y+dst.h:dst.y]);
    // Crossfade the single-parent stem into the couple stem in the same
    // gutter. Sliding its origin across a parent would cut through the card.
    const pairAlpha=r.mate?r.mate.alpha:0;
    if(pairAlpha<1)emit(r,r,[[x,y],[x,g.lanes.get(from)],...tail],alpha*(1-pairAlpha));
    if(pairAlpha>0)emit(r,r.mateKey??={},[g.mid,[g.mid[0],g.lanes.get(from)],...tail],alpha*pairAlpha);
  }
  return edges;
}

function zoomBounds(nodes){
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const n of nodes.values()){
    x=Math.min(x,n.x);y=Math.min(y,n.y);right=Math.max(right,n.x+n.w);bottom=Math.max(bottom,n.y+n.h);
  }
  return {x:x-80,y:y-150,w:right-x+160,h:bottom-y+300};
}

// Consecutive samples preserve the same ordering and half-width constraints.
// Reserving a slot one sample before its fade guarantees the inequalities
// also hold at EVERY interpolated scale, even at alpha just above zero.
export function semanticLayout(data,eligible,sets,{hidePrivate=false,measureCard=()=>{},width=1000,height=800}={}){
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
    rows[rank].height=Math.max(rows[rank].height,n.h);
  }
  const directHeights=new Map();
  for(const s of seed.values()){
    s.h=all.get(s.id).h;
    directHeights.set(s.rank,Math.max(directHeights.get(s.rank)||0,s.h));
  }
  const plan=seed.size>=700?compactRoutingPlan(seed,directHeights):routingPlan(data,seed,directHeights);
  const {ordered,families,associations}=disclosureOrder(data,all,seed);
  orderSlots(rows,ordered,families);
  scheduleCards(rows,ordered);
  const steps=48;
  const root=all.get(sets.ancestors.keys().next().value);
  ordered.forEach((n,i)=>n.index=i);
  const primary=families.find(f=>f.children.includes(root)&&f.children.filter(c=>c.direct).length===1&&f.parents.every(p=>p.direct&&p.rank+1===root.rank));
  if(primary)root.parentsBlock=primary.parents;
  const samples=Array.from({length:steps+1},(_,i)=>packSample(rows,ordered,families,i/steps,1/steps,root));
  const connections=planConnections(data,sets,rows,families,associations,hidePrivate,seed,samples);
  const graph={all,nodes:new Map(),rows,progress:-1,edges:clip=>drawConnections(connections,clip)};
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
      n.occupied=n.alpha?n.w:n.w*reveal((t-n.start+.145)/.145);
      if(n.alpha>0)graph.nodes.set(n.id,n);
    }
    graph.bounds=zoomBounds(graph.nodes);
  };
  graph.at(0);
  const x=Math.min(backbone.bounds.x,graph.bounds.x);
  const w=Math.max(backbone.bounds.x+backbone.bounds.w,graph.bounds.x+graph.bounds.w)-x;
  graph.baseBounds={x,w,y:-100,h:Math.max(plan.height+140,graph.bounds.y+graph.bounds.h+100)};
  graph.baseScale=Math.max(.002,Math.min(.5,(width-44)/graph.baseBounds.w,(height-90)/graph.baseBounds.h));
  graph.scale=k=>graph.at(Math.log(k/graph.baseScale)/Math.log(3/graph.baseScale));
  return graph;
}

// World coordinates in a card's local frame remain fixed during reflow.
// Empty canvas has its own stationary world coordinates.
export function zoomAnchor(graph,camera,px,py){
  const wx=(px-camera.x)/camera.k,wy=(py-camera.y)/camera.k;
  const hit=[...graph.nodes.values()].find(n=>wx>=n.x&&wx<=n.x+n.w&&wy>=n.y&&wy<=n.y+n.h);
  const x=wx-(hit?.cx||0);
  return k=>{
    graph.scale(k);
    return {k,x:px-(x+(hit?.cx||0))*k,y:py-wy*k};
  };
}

export function zoomController(graph,getCamera,apply){
  let pending=null;
  function cancel(){
    if(pending)cancelAnimationFrame(pending.frame);
    pending=null;
  }
  // Keep one animation frame scheduled while a trackpad is sending
  // events. Restarting the animation on each event can starve the display.
  function move(target,position,duration,wheel=false){
    const from=getCamera().k;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches||!duration){
      cancel();apply(position(target,1));return;
    }
    const now=performance.now();
    const previous=pending;
    pending={target,position,duration,wheel,from,start:now,frame:previous?.frame};
    if(previous)return;
    const step=time=>{
      const state=pending;
      if(!state)return;
      const elapsed=Math.max(1,time-state.start);
      const t=Math.min(1,elapsed/state.duration);
      const ease=state.wheel?1-(1-t)**2:reveal(t);
      const k=t===1?state.target:state.from*(state.target/state.from)**ease;
      if(t===1)pending=null;
      apply(state.position(k,ease));
      if(t<1)state.frame=requestAnimationFrame(step);
    };
    pending.frame=requestAnimationFrame(step);
  }
  return {
    cancel,
    zoom(factor,x,y,instant=false){
      const camera=getCamera();
      const last=pending?.wheel?pending:null;
      const k=Math.min(3,Math.max(.002,(last?.target??camera.k)*factor));
      const anchor=last?.x===x&&last.y===y?last.position:zoomAnchor(graph,camera,x,y);
      const duration=Math.min(850,130+Math.abs(Math.log(k/camera.k))*385);
      move(k,anchor,instant?0:duration,true);
      if(pending){pending.x=x;pending.y=y;}
    },
    visit(n,x,y){
      const camera=getCamera(),k0=camera.k;
      const sx=camera.x+n.cx*k0,sy=camera.y+(n.y+n.h/2)*k0;
      move(Math.max(1.35,k0),(k,u)=>{
        graph.scale(k);
        return {k,x:mixZoom(sx,x,u)-n.cx*k,y:mixZoom(sy,y,u)-(n.y+n.h/2)*k};
      },650);
    }
  };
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
  function update(layer,clip){
    const visible=new Set();
    for(const n of graph.nodes.values()){
      if(clip&&(n.x>clip.right||n.x+n.w<clip.x||n.y>clip.bottom||n.y+n.h<clip.y))continue;
      visible.add(n);
      let card=layer.people.get(n);
      if(!card){
        card=makeCard(n);
        layer.people.set(n,card);
        layer.cards.append(card);
      }
      card.setAttribute('transform',`translate(${n.x} ${n.y})`);
      card.setAttribute('opacity',n.alpha);
    }
    for(const [n,card] of layer.people)if(!visible.has(n)){
      card.remove();layer.people.delete(n);
    }
    const records=graph.edges(clip);
    const paths=records.length<700?bridgePaths(records,5):records.map(r=>pathData(r.points));
    visible.clear();
    records.forEach((r,i)=>{
      visible.add(r.key);
      let entry=layer.edges.get(r.key);
      if(!entry){
        const el=create('g',layer.lines);
        el.setAttribute('class','relationship-line');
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
        layer.edges.set(r.key,entry);
      }
      entry.el.setAttribute('opacity',r.alpha);
      entry.path.setAttribute('d',paths[i]);
      if(entry.dot){entry.dot.setAttribute('cx',r.marker[0]);entry.dot.setAttribute('cy',r.marker[1]);}
      if(entry.guide){
        const [a,b]=labelSegment(r.points);
        const length=Math.hypot(a[0]-b[0],a[1]-b[1]);
        entry.label.setAttribute('opacity',reveal((length-r.caption.length*7)/18));
        entry.guide.setAttribute('d',pathData([a,b]));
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
    draw({x,y,k},width,height){
      graph.scale(k);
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
