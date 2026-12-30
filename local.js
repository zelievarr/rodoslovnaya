// The visible set has four independent owners: lineage, pinned godparents,
// manual neighbourhoods and search paths. The camera has no access to them.
import {directWithGodparents,isGodparentRelation} from './genealogy.js?v=atlas-1';
import {preparePedigree,generationCentres,planConnections,drawConnections,treeBounds,reveal} from './branches.js?v=descent-1';

function network(all){
  const adjacent=new Map(),cache=new Map();
  for(const id of all.keys())adjacent.set(id,new Map());
  function link(from,to,cost,kind){
    if(from===to||!all.has(from)||!all.has(to))return;
    const links=adjacent.get(from);
    if(!(links.get(to)?.cost<=cost))links.set(to,{id:to,cost,kind});
  }
  for(const [id,n] of all){
    const p=n.people;
    for(const l of p.parents){
      link(id,l.parent,9,'parent');
      link(l.parent,id,9,'child');
    }
    for(const other of p.spouses)link(id,other,9,'partner');
    for(const a of p.associations){
      const god=isGodparentRelation(a.relation);
      link(id,a.id,god?11:12,god?'godparent':'association');
      link(a.id,id,god?11:12,god?'godchild':'association');
    }
  }
  // Siblings cost one step. The parent stays part of the path, so this
  // shortcut can never turn into an invented sibling-to-sibling edge.
  function neighbours(id){
    if(!cache.has(id)){
      const near=new Map(adjacent.get(id));
      for(const {parent} of all.get(id).people.parents){
        if(!all.has(parent))continue;
        for(const {child} of all.get(parent).people.children){
          if(child!==id&&all.has(child)&&!near.has(child)){
            near.set(child,{id:child,cost:10,kind:'sibling',bridge:parent});
          }
        }
      }
      cache.set(id,[...near.values()].sort((a,b)=>a.cost-b.cost));
    }
    return cache.get(id);
  }

  // Weighted, bounded Dijkstra. A direct relative reached by the walk is
  // not a new source. Passing through several spine nodes cannot flood
  // distant branches. A very large family keeps all its first-degree ties.
  function neighbourhood(id){
    const queue=[[{id,cost:0,path:[]}]],dist=new Map([[id,0]]),result=[],chosen=new Set([id]);
    const limit=40;
    for(let i=0;i<=limit;i++)for(const current of queue[i]||[]){
      if(dist.get(current.id)!==i)continue;
      if(i&&result.length>=72&&i>12)continue;
      if(i){
        for(const person of current.path)if(!chosen.has(person)){
          chosen.add(person);
          if(!all.get(person).direct)result.push({id:person,cost:i});
        }
      }
      if(i>12&&result.length>=72)continue;
      if(i>=18&&all.get(current.id).direct)continue;
      if(i+9>limit)continue;
      for(const edge of neighbours(current.id)){
        const penalty=i>0&&all.get(current.id).direct?2:0;
        const cost=i+edge.cost+penalty;
        if(cost>limit||cost>=(dist.get(edge.id)??Infinity))continue;
        const path=current.path.concat(edge.bridge?[edge.bridge,edge.id]:[edge.id]);
        dist.set(edge.id,cost);
        (queue[cost]??=[]).push({id:edge.id,cost,path});
      }
    }
    const ends=[12,22,32,40];
    for(const entry of result)entry.level=1+ends.findIndex(limit=>entry.cost<=limit);
    return result;
  }

  // Real GEDCOM edges only. Return an isolated person if there is no route.
  function pathTo(id,connected,allowed){
    const queue=[id],prev=new Map([[id,null]]);
    for(let i=0;i<queue.length;i++){
      const here=queue[i];
      if(connected(here)){
        const path=[];
        for(let v=here;v!=null;v=prev.get(v))path.push(v);
        return path;
      }
      for(const other of adjacent.get(here).keys())if(!prev.has(other)&&(!allowed||allowed.has(other))){
        prev.set(other,here);
        queue.push(other);
      }
    }
    return [id];
  }
  return {neighbours,neighbourhood,pathTo};
}

const localGap=24;
const spacing=(a,b)=>(a.w+b.w)/2+localGap;
function partnerPair(a,b){
  return a&&b&&a.people.spouses.includes(b.id);
}

// Try the nearest gaps first. Only propagate a collision up to the first
// free space in that row. Existing row order and the active card are hard
// constraints. The costs favour unused gaps over disturbing direct families.
function insertLocal(row,n,near,anchor,pending){
  let target=near?.goal??0,partner;
  const parents=[],children=[];
  for(const {node,kind} of near?.linksHere||[]){
    if(kind==='partner'&&node.rank===n.rank)partner??=node;
    if(kind==='parent')parents.push(node);
    if(kind==='child')children.push(node);
  }
  const mean=list=>list.reduce((s,p)=>s+p.goal,0)/list.length;
  const side=n.people.sex==='M'?-1:n.people.sex==='F'?1:partner?.people.sex==='F'?-1:1;
  if(partner)target=partner.goal+side*spacing(n,partner);
  else if(parents.length)target=mean(parents);
  else if(children.length)target=mean(children);
  const a=row.cards;
  let best=Infinity,choice;
  const costOf=p=>pending.has(p) ? .22 : p.direct?2.9:1;
  const tryGap=(k,strict)=>{
    const l=a[k-1],r=a[k];
    if(strict&&partnerPair(l,r))return;
    if(strict&&partner&&(side<0?l?.goal>=partner.goal:r?.goal<=partner.goal))return;
    const low=l?l.goal+spacing(n,l):-Infinity,high=r?r.goal-spacing(n,r):Infinity;
    const dist=Math.max(0,low-target,target-high);
    if(dist*dist>best)return;
    const values=low<=high?[Math.max(low,Math.min(target,high))]:
      [high,low,(low+high)/2,Math.max(high,Math.min(target,low))];
    for(const x of values){
      let cost=(x-target)**2;
      if(partner)cost*=3.2;
      if(cost>=best)continue;
      const shifts=[];
      for(const dir of [-1,1]){
        let last=x,prev=n;
        for(let j=dir<0?k-1:k;j>=0&&j<a.length;j+=dir){
          const p=a[j],next=last+dir*spacing(prev,p);
          if(dir*(next-p.goal)<=1e-6)break;
          if(p===anchor){cost=Infinity;break;}
          cost+=costOf(p)*(next-p.goal)**2;
          if(cost>=best)break;
          shifts.push([p,next]);
          last=next;prev=p;
        }
        if(cost>=best)break;
      }
      if(cost<best){best=cost;choice={x,k,shifts};}
    }
  };
  let k=0;
  while(k<a.length&&a[k].goal<target)k++;
  for(let i=0;i<=Math.max(k,a.length-k);i++){
    if(k-i>=0)tryGap(k-i,true);
    if(i&&k+i<=a.length)tryGap(k+i,true);
    if((!a[k-i-1]||target-a[k-i-1].goal>Math.sqrt(best)+260)&&
       (!a[k+i]||a[k+i].goal-target>Math.sqrt(best)+260))break;
  }
  if(!choice)for(let i=0;i<=a.length;i++)tryGap(i,false);
  for(const [p,x] of choice.shifts)p.goal=x;
  n.goal=choice.x;
  a.splice(choice.k,0,n);
}

function localRoutes(data,sets,rows,families,associations,hidePrivate,trial){
  const visible=new Set(),orig=[],dest=[];
  const drawn=rows.map(row=>{
    const cards=row.cards.filter(n=>n.ready);
    for(const n of cards){
      visible.add(n);orig[n.index]=n.cx;dest[n.index]=n.goal;
      n.below=n.above=n.associations=n.side=n.mate=undefined;

    }
    // Reserve the gap only for adjacent spouses, even after multiple unions.
    for(let i=1;i<cards.length;i++){
      const a=cards[i-1],b=cards[i];
      if(!a.mate&&partnerPair(a,b)&&b.goal-a.goal<spacing(a,b)+60){
        a.mate=b;b.mate=a;a.side=-1;b.side=1;
      }
    }
    return {...row,cards};
  });
  const here=[];
  for(const {f,parents,children} of families){
    const ps=parents.filter(p=>visible.has(p));
    if(!ps.length)continue;
    const cs=children.filter(c=>visible.has(c));
    if(ps.length>1||cs.length)here.push({f,parents:ps,children:cs});
  }
  const plan=planConnections(data,sets,drawn,here,associations.filter(e=>visible.has(e.a)&&visible.has(e.b)),hidePrivate,[orig,dest],trial);
  return plan;
}


// Move survivors only as far back as their remaining neighbours allow.
// Sweeping each direction once also puts the original scaffold back exactly.
function compactLocal(row,anchor){
  const cards=row.cards;
  for(let i=0;i<cards.length;i++){
    const n=cards[i],prev=cards[i-1];
    if(n===anchor)continue;
    n.goal=Math.min(n.goal,Math.max(n.rest,prev?prev.goal+spacing(n,prev):-Infinity));
  }
  for(let i=cards.length-1;i>=0;i--){
    const n=cards[i],next=cards[i+1];
    if(n===anchor)continue;
    n.goal=Math.max(n.goal,Math.min(n.rest,next?next.goal-spacing(n,next):Infinity));
  }
}

export function localLayout(data,eligible,sets,options={}){
  const {hidePrivate=false,showGodparents=false}=options;
  const prepared=preparePedigree(data,eligible,sets,options);
  const {all,rows,families,associations,seed}=prepared;
  const net=network(all);
  const nodes=new Map(),visits=new Map(),searches=new Map();
  const direct=new Set(seed.keys()),base=new Set(direct);
  const graph={all,rows,nodes,visits,searches,base,local:true,revision:0};
  for(const row of rows){
    row.cards=row.cards.filter(n=>n.direct).sort((a,b)=>a.home-b.home);
    let last;
    for(const n of row.cards){
      n.cx=n.goal=n.rest=Math.max(n.home,last?last.cx+spacing(n,last):-Infinity);
      n.x=n.cx-n.w/2;n.alpha=1;n.occupied=n.w;n.ready=true;
      nodes.set(n.id,n);
      last=n;
    }
  }
  let wanted=new Set(base),routes,transition,restorePins;
  const appearing=new Map();
  function route(){
    routes=localRoutes(data,sets,rows,families,associations,hidePrivate,options.trial);
  }
  function frame(){
    graph.revision++;
    graph.bounds=treeBounds(nodes);
  }
  route();frame();
  graph.edges=clip=>drawConnections(routes,clip);
  graph.neighbours=net.neighbours;
  graph.hidden=id=>net.neighbours(id).filter(e=>!wanted.has(e.id));
  const rings=new Map();
  function ringsOf(id){
    if(!rings.has(id))rings.set(id,net.neighbourhood(id));
    return rings.get(id);
  }
  graph.canExpand=id=>{
    if(!graph.expanded(id)&&!graph.hidden(id).length&&!net.neighbours(id).length)return false;
    const batch=ringsOf(id);
    return batch.some(e=>!wanted.has(e.id));
  };
  graph.expanded=id=>visits.has(id)||searches.has(id);
  graph.changed=()=>visits.size>0||searches.size>0;
  graph.busy=()=>!!transition||appearing.size>0;
  graph.has=id=>wanted.has(id);

  function recalculate(anchor,now){
    const desired=new Set(base);
    for(const path of searches.values())for(const id of path)desired.add(id);
    for(const visit of visits.values()){
      for(const id of visit.path)desired.add(id);
      for(const e of visit.batch)if(e.level<=visit.depth)desired.add(e.id);
    }
    const changed=desired.size!==wanted.size||[...desired].some(id=>!wanted.has(id));
    wanted=desired;
    if(!changed){graph.revision++;return;}
    const removed=[...nodes.values()].filter(n=>!wanted.has(n.id));
    if(removed.length){
      for(const n of removed)appearing.delete(n);
      transition={remove:true,anchor,now,removed:removed.map(n=>[n,n.alpha])};
      frame();
    }else place(anchor,now);
  }

  function place(anchor,now,compact=false){
    const pending=new Set(),moved=[];
    let batch=pending,previous;
    for(const row of rows){
      row.cards=row.cards.filter(n=>n.ready);
      for(const n of row.cards)n.goal=n.cx;
      if(compact)compactLocal(row,anchor);
    }
    let right=-Infinity;
    for(const n of nodes.values())right=Math.max(right,n.goal+n.w/2);
    // Bridges and earlier rings are inserted before their dependents.
    for(const id of wanted){
      const n=all.get(id);
      if(n.ready)continue;
      const linksHere=[];
      for(const edge of net.neighbours(id)){
        const node=all.get(edge.id);
        if(node.ready||pending.has(node))linksHere.push({node,kind:edge.kind});
      }
      // Reconstruct successive local insertions on the other scaffold in
      // one pass, without replaying intermediate animations or routing.
      const owner=restorePins?.get(id)??anchor;
      if(restorePins&&previous!==owner){batch=new Set();previous=owner;}
      const near=linksHere.find(e=>e.node===owner)?.node||linksHere[0]?.node;
      insertLocal(rows[n.rank],n,{goal:near?.goal??right+400,linksHere},owner,batch);
      right=Math.max(right,n.goal+n.w/2);
      pending.add(n);
      if(restorePins)batch.add(n);
    }
    for(const n of pending){
      n.cx=n.rest=n.goal;n.x=n.cx-n.w/2;n.y=rows[n.rank].centre-n.h/2;n.alpha=0;n.occupied=n.w;
    }
    for(const n of nodes.values()){
      if(Math.abs(n.goal-n.cx)>.001)moved.push([n,n.cx]);
      else{n.cx=n.goal;n.x=n.cx-n.w/2;}
      if(n.alpha<1&&!appearing.has(n))appearing.set(n,{start:now,alpha:n.alpha});
    }
    const heights=rows.map(r=>r.cards.reduce((h,n)=>Math.max(h,n.h),0));
    const centres=generationCentres(rows,heights,anchor);
    const vertical=[];
    let distance=moved.reduce((d,[n,x])=>Math.max(d,Math.abs(n.goal-x)),0);
    for(const [i,row] of rows.entries()){
      if(row.centre===centres[i]&&row.height===heights[i])continue;
      distance=Math.max(distance,Math.abs(row.centre-centres[i]),Math.abs(row.height-heights[i])/2);
      vertical.push({row,y:row.centre,h:row.height,target:centres[i],height:heights[i]});
    }
    // Admit cards as soon as their slots are free, without restarting existing fades.
    const duration=distance?Math.min(640,110+distance*.43):0;
    transition={now,moved,pending,vertical,duration,anchor};
    admit(now);
    route();frame();
  }

  function admit(now){
    const t=transition;
    let count=0;
    for(const n of t.pending){
      const row=rows[n.rank];
      // Stop at the first unplaced predecessor. This also keeps siblings
      // behind their common parent during a multi-step search.
      if(row.height<n.h||row.cards.some(p=>p.ready&&Math.sign(n.goal-p.goal)*(n.goal-p.cx)<spacing(n,p)-.001))break;
      n.ready=true;
      nodes.set(n.id,n);
      appearing.set(n,{start:now+Math.min(95,12*count++),alpha:0});
      t.pending.delete(n);
    }
    if(!t.duration&&!t.pending.size)transition=null;
    return count>0;
  }
  // This animation only owns card positions/alpha. It never writes to the
  // camera, and a new request always starts from the actual current positions.
  graph.tick=now=>{
    const t=transition;
    if(!graph.busy())return false;
    for(const [n,{start,alpha}] of appearing){
      n.alpha=alpha+(1-alpha)*reveal((now-start)/155);
      if(n.alpha>=1)appearing.delete(n);
    }
    if(t?.remove){
      const u=reveal((now-t.now)/135);
      for(const [n,alpha] of t.removed)n.alpha=alpha*(1-u);
      if(u>=1){
        for(const [n] of t.removed){nodes.delete(n.id);n.ready=false;}
        transition=null;
        place(t.anchor,now,true);
      }
    }else if(t){
      const u=t.duration?reveal((now-t.now)/t.duration):1;
      for(const [n,x] of t.moved){n.cx=u===1?n.goal:x+(n.goal-x)*u;n.x=n.cx-n.w/2;}
      for(const {row,y,h,target,height} of t.vertical){
        row.height=u===1?height:h+(height-h)*u;
        row.centre=u===1?target:y+(target-y)*u;
        for(const n of row.cards)if(!n.ready)n.y=row.centre-n.h/2;
      }
      if(admit(now))route();
      else if(t.vertical.length)routes.position(rows);
      if(u===1){
        transition=null;
      }
    }
    frame();
    return graph.busy();
  };
  graph.finish=()=>{
    let now=transition?.now??performance.now();
    for(const f of appearing.values())now=Math.max(now,f.start);
    for(let i=0;graph.busy()&&i<4;i++)graph.tick(now+=1000);
  };
  function pathBack(id){
    const link=net.pathTo(id,x=>direct.has(x),wanted);
    if(link.length>1||direct.has(id))return link;
    // Keep an explored independent component tethered to its searched
    // person, without ever fabricating a path to the main component.
    return net.pathTo(id,x=>searches.has(x),wanted);
  }
  graph.next=(id,now=performance.now())=>{
    if(!wanted.has(id)||!nodes.has(id))return;
    const batch=ringsOf(id);
    const next=batch.find(e=>!wanted.has(e.id));
    if(!next)return;
    const path=visits.get(id)?.path||pathBack(id);
    visits.set(id,{batch,depth:next.level,path});
    recalculate(all.get(id),now);
  };
  graph.setGodparents=(on,now=performance.now())=>{
    base.clear();
    for(const id of direct)base.add(id);
    if(on){
      const pinned=directWithGodparents(data,direct,eligible);
      // Place connecting relatives first, starting at the direct ancestor.
      for(const path of pinned.paths.values())for(let i=path.length-1;i>=0;i--)base.add(path[i]);
      for(const id of pinned.godparents)base.add(id);
    }
    recalculate(null,now);
  };
  graph.collapse=(id,now=performance.now())=>{
    if(id){visits.delete(id);searches.delete(id);}
    else{visits.clear();searches.clear();}
    recalculate(undefined,now);
  };
  graph.find=(id,now=performance.now())=>{
    if(!all.has(id))return;
    if(!wanted.has(id)){
      if(transition?.remove)graph.finish();
      const path=net.pathTo(id,x=>wanted.has(x));
      searches.set(id,[...new Set([...pathBack(path[0]),...path])]);
      recalculate(null,now);
    }else if(!nodes.has(id))place(null,now);
    return all.get(id);
  };
  // Store only the decisions and final geometry for this file. Validate
  // owners on restore and recompute routes through the eligible graph.
  graph.snapshot=()=>{
    const positions=graph.busy()?null:rows.flatMap(row=>row.cards.map(n=>[n.id,n.cx,n.rest,n.y]));
    return {
      visits:[...visits].map(([id,v])=>[id,v.depth,v.path]),
      searches:[...searches],positions
    };
  };
  graph.restore=(saved,exact=false)=>{
    if(!saved)return;
    const validPath=(path,id)=>Array.isArray(path)&&path.at(-1)===id&&path.every(x=>all.has(x));
    for(const [id,old] of saved.searches||[])if(all.has(id)){
      searches.set(id,validPath(old,id)?old:net.pathTo(id,x=>direct.has(x)));
    }
    for(const [id,depth,old] of saved.visits||[])if(all.has(id)&&depth>0&&depth<=4){
      const path=validPath(old,id)?old:net.pathTo(id,x=>direct.has(x)||searches.has(x));
      if(path.length===1&&!direct.has(id)&&!searches.has(id)&&!base.has(id))continue;
      visits.set(id,{batch:ringsOf(id),depth,path});
    }
    if(options.trial&&!saved.positions){
      restorePins=new Map();
      for(const [id,visit] of visits)for(const e of visit.batch){
        if(e.level<=visit.depth&&!restorePins.has(e.id))restorePins.set(e.id,all.get(id));
      }
    }
    recalculate(null,performance.now());
    restorePins=null;
    graph.finish();
    if(!saved.positions)return;
    const prior=new Map(saved.positions.map(([id,x,rest,y])=>[id,{x,rest,y}]));
    const complete=exact&&prior.size===nodes.size&&[...nodes.keys()].every(id=>prior.has(id));
    for(const row of rows){
      if(!row.cards.length||row.cards.some(n=>!prior.has(n.id)))continue;
      const order=[...row.cards].sort((a,b)=>prior.get(a.id).x-prior.get(b.id).x);
      if(order.some((n,i)=>{
        const {x,rest,y}=prior.get(n.id),prev=order[i-1];
        return ![x,rest,y].every(Number.isFinite)||(prev&&x-prior.get(prev.id).x<spacing(prev,n)-.001);
      }))continue;
      row.cards=order;
      for(const n of row.cards){
        const {x,rest,y}=prior.get(n.id);
        n.cx=n.goal=x;n.x=x-n.w/2;
        if(!n.direct)n.rest=rest;
        if(complete)row.centre=y+n.h/2;
      }
    }
    route();frame();
  };
  if(showGodparents){graph.setGodparents(true);graph.finish();}
  return graph;
}
