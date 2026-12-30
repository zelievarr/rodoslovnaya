// Optional family layout. The coordinates produced here never feed back into
// generation assignment, relationship paths, membership or the camera.
import {generationMap} from './genealogy.js?v=atlas-1';

const familyMean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const familyMid=(first,last)=>(first+last)/2;
const branchGap=92;

// Contract unions in a generation. Each family keeps its own port on a
// multiple-marriage block. Put the union leading to the focus on the inside.
function familyNetwork(data,visible,sets){
  const generations=generationMap(data,sets),people=new Map(),unions=[];
  const root=sets.ancestors.keys().next().value;
  let min=Infinity,serial=0;
  for(const id of visible){
    const gen=generations.get(id),direct=sets.direct.has(id);
    const n={id,gen,direct,w:direct?250:184,sex:data.people.get(id).sex,partners:[],order:serial++,priority:0};
    people.set(id,n);
    min=Math.min(min,gen);
  }
  const members=ids=>ids.map(id=>people.get(id)).filter(Boolean);
  for(const f of data.families){
    const parents=members(f.parents),children=members(f.children);
    if(!parents.length)continue;
    const weight=(children.some(c=>c.id===root)?1e5:children.some(c=>c.direct)?1e4:0)+children.length;
    for(const n of parents){
      n.priority=Math.max(n.priority,weight);
      for(const m of parents)if(n!==m&&n.gen===m.gen)n.partners.push(m);
    }
    unions.push({f,parents,children});
  }
  const rows=[],blocks=[];
  for(const n of people.values()){
    if(n.block)continue;
    const rank=n.gen-min,g={rank,list:[n],up:[],down:[],branches:[],peers:new Set(),index:blocks.length};
    n.block=g;
    for(const p of g.list)for(const m of p.partners)if(!m.block){m.block=g;g.list.push(m);}
    const gender=p=>p.sex==='M'?-1:p.sex==='F'?1:0;
    g.list.sort((a,b)=>gender(a)-gender(b)||gender(a)*(b.priority-a.priority)||a.order-b.order);
    g.direct=g.list.some(p=>p.direct);
    g.width=g.list.reduce((sum,p)=>sum+28+p.w,-28);
    let x=-g.width/2;
    for(const p of g.list){p.dx=x+p.w/2;x+=p.w+28;}
    blocks.push(g);
    (rows[rank]??=[]).push(g);
  }
  let exceptions=0;
  const links=[];
  for(const u of unions){
    for(const child of u.children){
      exceptions+=u.parents.filter(p=>child.gen!==p.gen+1).length;
      const used=new Set();
      for(const p of u.parents){
        const parent=p.block,kid=child.block;
        // A repeated ancestor can put a child on a parent's generation.
        // These links don't enter the inversion count between two rows.
        if(parent!==kid&&parent.rank===kid.rank){
          parent.peers.add(kid);
          kid.peers.add(parent);
        }
        if(parent===kid||used.has(parent)||parent.rank+1!==kid.rank)continue;
        if(u.parents.some(q=>q.gen===child.gen))continue;
        used.add(parent);
        const attached=u.parents.filter(n=>n.block===parent);
        const port=attached.length===2&&Math.abs(attached[0].dx-attached[1].dx)<(attached[0].w+attached[1].w)/2+30
          ?(Math.min(...attached.map(n=>n.dx+n.w/2))+Math.max(...attached.map(n=>n.dx-n.w/2)))/2
          :familyMean(attached.map(n=>n.dx));
        const e={parent,kid,port,child,u,single:u.parents.length===1,direct:p.direct&&child.direct};
        links.push(e);parent.down.push(e);kid.up.push(e);
      }
    }
  }
  return {root:people.get(root)||people.values().next().value,people,blocks,rows:rows.filter(Boolean),links,exceptions};
}

// The tree used for packing is a spanning forest only. Every non-tree link
// (including a repeated ancestor) is drawn by the normal data-driven router.
function branchForest(net){
  const {blocks,root}=net;
  const order=[],roots=[];
  for(const first of [root.block,...blocks]){
    if(first.seen)continue;
    roots.push(first);
    first.seen=true;
    const start=order.length;
    order.push(first);
    for(let i=start;i<order.length;i++){
      const g=order[i];
      for(const edge of [...g.up,...g.down]){
        const up=edge.kid===g,b=up?edge.parent:edge.kid;
        if(b.seen)continue;
        b.seen=true;
        const here=up?edge.child.dx:edge.port,there=up?edge.port:edge.child.dx;
        const arm={up,edge,b,here,there,ideal:here-there};
        g.branches.push(arm);
        b.entry=arm;
        order.push(b);
      }
    }
  }
  for(let i=order.length-1;i>=0;i--){
    const g=order[i];
    g.mass=1+g.branches.reduce((s,t)=>s+t.b.mass,0);
    g.spine=g.direct||g.branches.some(t=>t.b.spine);
  }
  return {order,roots};
}

// Contours are indexed by actual generation, not by depth in the spanning
// tree. Reuse the larger map when joining long single-parent chains.
function familyOutline(g){
  return {levels:new Map([[g.rank,[-g.width/2,g.width/2]]]),x:0};
}
function clearance(a,b,gap=branchGap,touch=-1){
  const small=a.levels.size<=b.levels.size?a:b;
  let d=-Infinity;
  for(const r of small.levels.keys()){
    const l=a.levels.get(r),h=b.levels.get(r);
    if(l&&h)d=Math.max(d,l[1]-h[0]+(r===touch?28:gap));
  }
  return d+a.x-b.x;
}
function mergeOutline(a,b){
  if(b.levels.size>a.levels.size)[a,b]=[b,a];
  const shift=b.x-a.x;
  for(const [r,[l,h]] of b.levels){
    const range=a.levels.get(r);
    if(!range)a.levels.set(r,[l+shift,h+shift]);
    else{range[0]=Math.min(range[0],l+shift);range[1]=Math.max(range[1],h+shift);}
  }
  return a;
}

function packBranches(net,local){
  const {order,roots}=branchForest(net);
  for(let i=order.length-1;i>=0;i--){
    const g=order[i];
    let outline=familyOutline(g);
    // Married siblings with extensive in-law branches belong on the outside
    // of their sibling group. Use the actual spouse's position to break ties.
    const facing=g.entry?.here||0;
    const arms=g.branches;
    for(const t of arms){
      t.bias=t.b.spine?0:Math.sign(-t.there||facing||1)*Math.sqrt(t.b.mass);
    }
    for(const up of [true,false]){
      const fan=arms.filter(t=>t.up===up).sort((a,b)=>a.here-b.here||a.bias-b.bias||a.b.index-b.b.index);
      if(!fan.length)continue;
      let joined;
      for(const t of fan){
        const b=t.b;
        const gap=!up&&t.edge.u===fan[0].edge.u?46:branchGap;
        const tight=up&&t.edge.single&&fan.length===2&&fan.every(s=>s.edge.single);
        b.shift=joined?Math.max(t.ideal,clearance(joined,b.outline,gap,tight?b.rank:-1)):t.ideal;
        b.outline.x+=b.shift;
        joined=joined?mergeOutline(joined,b.outline):b.outline;
      }
      const l=fan[0],r=fan.at(-1);
      // Subtract the mean signed residual, making the two shoulders exact
      // mirrors. In a mixed pair the unpaired parent has a fixed axis.
      let shift=familyMid(l.ideal-l.b.shift,r.ideal-r.b.shift);
      if(local&&up&&fan.length===2&&l.edge.single!==r.edge.single){
        const fixed=l.edge.single?l:r;
        shift=fixed.ideal-fixed.b.shift;
      }
      joined.x+=shift;
      // A spouse's other relatives can reach back into this row. Resolve
      // against the outline already occupied by the hosting family.
      const left=clearance(joined,outline),right=clearance(outline,joined);
      if(left>0&&right>0){
        const d=left<right?-left:right;
        shift+=d;joined.x+=d;
      }
      for(const t of fan){t.b.shift+=shift;delete t.b.outline;}
      outline=mergeOutline(outline,joined);
    }
    g.outline=outline;
  }
  let combined;
  for(const r of roots){
    r.x=combined?clearance(combined,r.outline,146):0;
    if(!Number.isFinite(r.x))r.x=0;
    r.outline.x+=r.x;
    combined=combined?mergeOutline(combined,r.outline):r.outline;
    delete r.outline;
  }
  for(const g of order)for(const t of g.branches)t.b.x=g.x+t.b.shift;
  for(const row of net.rows)row.sort((a,b)=>a.x-b.x||a.index-b.index);
}

export function familyLayout(data,visible,sets,{directMode=false}={}){
  const net=familyNetwork(data,visible,sets);
  packBranches(net,directMode);
  if(!directMode)refineFamilies(net,data);
  const x0=net.root.block.x+net.root.dx,nodes=new Map();
  let left=Infinity,right=-Infinity,bottom=0;
  for(const g of net.blocks)for(const p of g.list){
    const cx=g.x+p.dx-x0,x=cx-p.w/2,y=g.rank*250,h=p.direct?128:100;
    nodes.set(p.id,{id:p.id,x,y,w:p.w,h,rank:g.rank,generation:p.gen,direct:p.direct});
    left=Math.min(left,x);right=Math.max(right,x+p.w);bottom=Math.max(bottom,y+h);
  }
  return {nodes,bounds:{x:left-100,y:-100,w:right-left+200,h:bottom+240},
    generationCount:net.rows.length,exceptions:net.exceptions};
}


// A port order distinguishes the two spouses even though the pair itself
// stays indivisible. A family with several children shares one source port.
function orderFamilies(net){
  const {blocks,rows}=net;
  for(const g of blocks){
    g.left=g.up.map(e=>({block:e.parent,offset:e.port,edge:e}));
    g.right=g.down.map(e=>({block:e.kid,offset:e.child.dx,edge:e}));
  }
  const assign=row=>row.forEach((g,i)=>{g.pos=i;});
  const pin=t=>t.block.pos+t.offset/t.block.width;
  // Adjacent exchange changes just the inversions between these two
  // groups. Keep ties stable, particularly among siblings.
  function cost(a,b){
    if(!a.length||!b.length)return 0;
    let d=0;
    const na=Math.min(64,a.length),nb=Math.min(64,b.length);
    for(let i=0;i<na;i++){
      const x=a[Math.floor(i*a.length/na)],pos=pin(x);
      for(let j=0;j<nb;j++){
        const y=b[Math.floor(j*b.length/nb)];
        d+=Math.sign(pos-pin(y))*(x.edge.direct&&y.edge.direct?9:1);
      }
    }
    return d*(a.length/na)*(b.length/nb);
  }
  function improve(row){
    for(let pass=0;pass<6;pass++){
      let done=true;
      for(let j=1;j<row.length;j++){
        const i=pass%2?row.length-j:j,a=row[i-1],b=row[i];
        if(cost(a.left,b.left)+cost(a.right,b.right)<=0)continue;
        row[i-1]=b;row[i]=a;b.pos=i-1;a.pos=i;done=false;
      }
      if(done)break;
    }
  }
  // Score whole arrangements. Count crossings using a Fenwick tree over
  // target ports; never charge siblings sharing a source for an inversion.
  for(const row of rows)assign(row);
  function score(){
    let total=0;
    for(const row of rows){
      const arcs=[];
      for(const g of row)for(const e of g.down)arcs.push(e);
      if(arcs.length<2)continue;
      arcs.sort((a,b)=>a.kid.pos-b.kid.pos||a.child.dx-b.child.dx);
      let at=0,prev;
      for(const e of arcs){if(e.child!==prev)at++;e.end=at;prev=e.child;}
      arcs.sort((a,b)=>a.parent.pos-b.parent.pos||a.port-b.port||a.end-b.end);
      const counts=new Int32Array(at+1);
      let seen=0;
      for(const e of arcs){
        let after=seen;
        for(let i=e.end;i;i-=i&-i)after-=counts[i];
        total+=after;
        for(let i=e.end;i<=at;i+=i&-i)counts[i]++;
        seen++;
      }
    }
    // A small tie-breaker rewards compact sibling groups.
    for(const g of blocks)if(g.down.length>1){
      let l=Infinity,r=-Infinity;
      for(const e of g.down){l=Math.min(l,e.kid.pos);r=Math.max(r,e.kid.pos);}
      total+=.055*Math.max(0,r-l+1-g.down.length);
    }
    return total;
  }
  let best=Infinity,record;
  const reversed=[...rows].reverse();
  for(let pass=0;pass<12;pass++){
    const up=pass%2===0;
    for(const row of up?reversed:rows){
      const loose=[];
      for(const b of row){
        const ports=up?b.right:b.left;
        if(!ports.length)continue;
        const values=ports.map(pin).sort((a,b)=>a-b);
        b.target=pass%4<2?familyMean(values):
          familyMid(values[(values.length-1)>>1],values[values.length>>1]);
        loose.push(b);
      }
      loose.sort((a,b)=>a.target-b.target||a.pos-b.pos);
      let j=0;
      for(let i=0;i<row.length;i++)if((up?row[i].right:row[i].left).length)row[i]=loose[j++];
      assign(row);
      improve(row);
    }
    const value=score();
    if(value<best){best=value;record=rows.map(row=>row.slice());}
  }
  for(const [i,row] of rows.entries()){
    for(let j=0;j<row.length;j++)row[j]=record[i][j];
    assign(row);
  }
  // An unconstrained card between otherwise ordered families can block two
  // swaps. Test bounded runs in either direction, counting the exact change
  // in inversions over both adjacent generations.
  for(let pass=0;pass<3;pass++)for(const row of pass%2?reversed:rows){
    if(row.length<2)continue;
    // Broad rows have already had the unbounded median sweeps. Limit the
    // cost of local refinement without switching to a different layout.
    const radius=Math.min(50,Math.max(12,Math.ceil(4400/row.length)));
    for(const g of row.slice()){
      const start=g.pos;
      const target=list=>list.map(t=>(pin(t)+.5)*row.length/net.rowsByRank.get(t.block.rank).length-.5);
      const near=[...target(g.left),...target(g.right)];
      if(!near.length&&!g.peers.size)continue;
      const goal=near.length?familyMean(near):start;
      const penalty=i=>{
        let cost=Math.abs(i-goal)*.18;
        for(const peer of g.peers)cost+=1.6*Math.abs(i-peer.pos);
        return cost;
      };
      let minimum=penalty(start),choice=start;
      for(const dir of [-1,1]){
        let delta=0;
        for(let i=start+dir;i>=0&&i<row.length&&Math.abs(i-start)<=radius;i+=dir){
          const b=row[i];
          delta-=dir*(cost(g.left,b.left)+cost(g.right,b.right));
          const value=delta+penalty(i);
          if(value<minimum-1e-6){choice=i;minimum=value;}
        }
      }
      if(choice!==start){
        row.splice(start,1);row.splice(choice,0,g);
        for(let j=Math.min(start,choice);j<=Math.max(start,choice);j++)row[j].pos=j;
      }
    }
  }
}

function rowDistances(rows){
  for(const row of rows){
    let at=0;
    for(const [j,g] of row.entries()){
      const prev=row[j-1];
      const siblings=prev&&g.up.some(e=>prev.up.some(t=>t.u===e.u));
      const joint=prev&&prev.down.length===1&&g.down.length===1&&g.down[0].kid===prev.down[0].kid;
      g.gap=prev?(prev.width+g.width)/2+(joint?28:siblings?46:branchGap):0;
      at+=g.gap;g.base=at;
    }
    for(const g of row)g.x=g.base-at/2;
  }
}

// Weighted isotonic projection with unequal box widths. The constraint is
// imposed in both directions, including after each symmetry correction.
function projectFamilies(row){
  const runs=[];
  for(const [i,g] of row.entries()){
    const item={from:i,sum:g.sum-g.base*g.weight,w:g.weight};
    while(runs.length&&runs.at(-1).sum*item.w>item.sum*runs.at(-1).w){
      const prev=runs.pop();
      item.sum+=prev.sum;item.w+=prev.w;item.from=prev.from;
    }
    runs.push(item);
  }
  let end=row.length;
  for(let j=runs.length-1;j>=0;j--){
    const t=runs[j];
    for(let i=t.from;i<end;i++)row[i].x=row[i].base+t.sum/t.w;
    end=t.from;
  }
}

function refineFamilies(net,data){
  net.rowsByRank=new Map(net.rows.map(r=>[r[0].rank,r]));
  orderFamilies(net);
  const {blocks,rows}=net;
  rowDistances(rows);
  const up=[...rows].reverse();
  const aim=(g,target,w)=>{g.sum+=target*w;g.weight+=w;};
  for(const g of blocks){
    g.fans=new Map();
    for(const e of g.down){
      if(!g.fans.has(e.u))g.fans.set(e.u,[]);
      g.fans.get(e.u).push(e);
    }
    for(const fan of g.fans.values())fan.sort((a,b)=>a.kid.pos-b.kid.pos||a.child.dx-b.child.dx);
    g.sponsors=[];
  }
  for(const p of net.people.values())for(const a of data.people.get(p.id).associations){
    const t=net.people.get(a.id);
    if(!t)continue;
    p.block.sponsors.push({other:t.block,delta:t.dx-p.dx});
    t.block.sponsors.push({other:p.block,delta:p.dx-t.dx});
  }
  for(let pass=0;pass<24;pass++){
    let maxChange=0;
    for(const row of pass%2?up:rows){
      for(const g of row){
        g.old=g.x;g.sum=g.x*.1;g.weight=.1;
        for(const e of g.up){
          const group=e.parent.fans.get(e.u),only=group.length===1;
          aim(g,e.parent.x+e.port-e.child.dx,only?(e.single?5:1.75):.72);
        }
        for(const fan of g.fans.values()){
          const a=fan[0],b=fan.at(-1);
          const target=familyMid(a.kid.x+a.child.dx,b.kid.x+b.child.dx)-a.port;
          aim(g,target,fan.length===1?(a.single?5:1.75):3);
        }
        if(g.up.length===2&&g.up[0].child!==g.up[1].child){
          const [a,b]=g.up;
          aim(g,familyMid(a.parent.x+a.port-a.child.dx,b.parent.x+b.port-b.child.dx),4);
        }
        for(const s of g.sponsors)aim(g,s.other.x+s.delta,(g.up.length||g.down.length) ? .08 : 2);
      }
      projectFamilies(row);
      for(const g of row)maxChange=Math.max(maxChange,Math.abs(g.old-g.x));
    }
    if(maxChange<.01)break;
  }
  attachSatellites(net,data);
  balanceFamilies(net,data);
  // Place unconstrained leaves in the real gap nearest their child. Moving
  // these before contraction keeps unrelated rows from inheriting a bend.
  for(const row of up){
    for(const g of row)if(g.down.length===1&&g.down[0].single&&(g.up.length===0||g.down[0].kid.up.filter(t=>t.single).length>1)){
      const e=g.down[0];
      g.x=e.kid.x+e.child.dx-e.port;
    }
    row.sort((a,b)=>a.x-b.x||a.index-b.index);
  }
  const saved=blocks.map(g=>g.x);
  rowDistances(rows);
  for(const g of blocks)g.x=saved[g.index];
  alignSingles(net);
  balanceColumns(net);
}

// A small independent family may be known only through a baptism record.
// Insert its whole contour near the other endpoint before solving distances.
// Do the same for components separated by a generation-skipping marriage.
function attachSatellites(net,data){
  const parts=[];
  for(const g of net.blocks)if(!g.part){
    const part={list:[g],ties:[],id:parts.length};
    parts.push(part);g.part=part;
    for(const block of part.list)for(const e of [...block.up,...block.down]){
      const other=e.parent===block?e.kid:e.parent;
      if(!other.part){other.part=part;part.list.push(other);}
    }
  }
  if(parts.length<2)return;
  function tie(a,b,w){
    if(!a||!b||a.block.part===b.block.part)return;
    const link=(x,y)=>x.block.part.ties.push({from:x,to:y,w});
    link(a,b);link(b,a);
  }
  for(const p of net.people.values()){
    const src=data.people.get(p.id);
    for(const a of src.associations)tie(p,net.people.get(a.id),1);
    for(const s of src.spouses)tie(p,net.people.get(s),5);
    for(const {parent} of src.parents)tie(p,net.people.get(parent),3);
  }
  const main=parts.slice().sort((a,b)=>b.list.length-a.list.length);
  for(const part of main){
    const ties=part.ties.filter(t=>t.to.block.part.placed);
    if(ties.length){
      let sum=0,w=0;
      for(const {from,to,w:weight} of ties){
        sum+=weight*(to.block.x+to.dx-from.block.x-from.dx);w+=weight;
      }
      for(const b of part.list)b.x+=sum/w;
    }
    part.placed=true;
  }
  for(const row of net.rows)row.sort((a,b)=>a.x-b.x||a.index-b.index);
  const saved=net.blocks.map(g=>g.x);
  rowDistances(net.rows);
  for(const g of net.blocks)g.x=saved[g.index];
}

// A rigid column can span many rows. Collapse equality constraints into a
// component with relative offsets; every row supplies separation inequalities
// between these components. Sweep both ways and average feasible solutions.
// Opposing constraints (pedigree collapse) keep their projected coordinates.
function alignSingles(net,skip=new Set(),attempt=0){
  const {blocks,rows}=net;
  for(const g of blocks){g.fixed=[];g.unit=null;}
  for(const e of net.links){
    const a=e.parent,b=e.kid;
    if(!e.single||a.fans.get(e.u).length!==1||skip.has(e))continue;
    a.fixed.push([b,e.port-e.child.dx]);b.fixed.push([a,e.child.dx-e.port]);
  }
  const parts=[];
  for(const start of blocks)if(!start.unit){
    const u={list:[start],before:[],after:[],degree:0};
    start.unit=u;start.offset=0;parts.push(u);
    for(const g of u.list)for(const [b,d] of g.fixed)if(!b.unit){b.offset=g.offset+d;b.unit=u;u.list.push(b);}
    u.x=familyMean(u.list.map(g=>g.x-g.offset));
    u.low=u.high=u.x;
  }
  for(const row of rows)for(let i=1;i<row.length;i++){
    const a=row[i-1],b=row[i],d=b.gap+a.offset-b.offset;
    if(a.unit===b.unit&&d<=.001)continue;
    a.unit.after.push([b.unit,d]);b.unit.before.push([a.unit,d]);b.unit.degree++;
  }
  const order=parts.filter(u=>!u.degree);
  for(const u of order)for(const [v,d] of u.after){
    v.low=Math.max(v.low,u.low+d);
    if(!--v.degree)order.push(v);
  }
  if(order.length!==parts.length){
    if(attempt===6){
      // In an over-constrained pedigree drop column equalities before ever
      // relaxing the actual card clearance.
      for(const row of rows){
        for(const g of row){g.sum=g.x;g.weight=1;}
        projectFamilies(row);
      }
      return;
    }
    const pending=parts.filter(u=>u.degree);
    for(const u of pending)u.outgoing=u.after.filter(([v])=>v.degree).length;
    const leaves=pending.filter(u=>!u.outgoing);
    for(const u of leaves)for(const [v] of u.before)if(v.degree&&!--v.outgoing)leaves.push(v);
    for(const u of pending)if(u.outgoing&&u.list.length>1){
      let worst=null;
      for(const g of u.list)for(const e of g.down)if(e.kid.unit===u&&e.single&&!skip.has(e)){
        const dist=Math.abs(g.x+e.port-e.child.dx-e.kid.x);
        if(!worst||dist>worst.dist)worst={e,dist};
      }
      if(worst)skip.add(worst.e);
    }
    return alignSingles(net,skip,attempt+1);
  }
  for(let i=order.length-1;i>=0;i--){
    const u=order[i];
    for(const [v,d] of u.before)v.high=Math.min(v.high,u.high-d);
    u.value=familyMid(u.low,u.high);
  }
  // With the column axes fixed, snap short residual elbows to the shared
  // centreline whenever the constraints of every generation permit it.
  for(let pass=0;pass<6;pass++)for(const u of order){
    let low=-Infinity,high=Infinity;
    for(const [v,d] of u.before)low=Math.max(low,v.value+d);
    for(const [v,d] of u.after)high=Math.min(high,v.value-d);
    let goal=u.x,best=44;
    for(const g of u.list)for(const e of [...g.up,...g.down]){
      if(e.parent.unit===e.kid.unit||e.parent.fans.get(e.u).length!==1)continue;
      const a=e.parent,b=e.kid;
      const diff=a.offset+e.port-b.offset-e.child.dx;
      const target=g===a?b.unit.value-diff:a.unit.value+diff;
      const dist=Math.abs(target-u.x);
      if(dist<best&&target>=low&&target<=high){best=dist;goal=target;}
    }
    u.value=Math.max(low,Math.min(goal,high));
  }
  for(const g of blocks)g.x=g.unit.value+g.offset;
  net.columnOrder=order;
}

// Optimize a single convex objective rather than alternating incompatible
// local wishes. Each term is an affine residual involving two or three
// family centres. Median-length ties are broken by the fan midpoint term.
function balanceFamilies(net,data){
  const terms=[];
  function term(w,pairs,delta){
    const t={w,pairs,delta};
    terms.push(t);
    for(const [g,c] of pairs)g.weight+=w*Math.abs(c)*2;
  }
  for(const g of net.blocks)g.weight=.025;
  for(const g of net.blocks){
    for(const fan of g.fans.values()){
      const a=fan[0],b=fan.at(-1);
      const n=fan.length;
      for(const e of fan)term(n===1?(e.single?3:1.2):.5,[[g,1],[e.kid,-1]],e.port-e.child.dx);
      if(n>1)term(3,[[g,1],[a.kid,-.5],[b.kid,-.5]],a.port-familyMid(a.child.dx,b.child.dx));
    }
    if(g.up.length===2&&g.up[0].child!==g.up[1].child){
      const [a,b]=g.up;
      term(g.direct?60:2,[[g,1],[a.parent,-.5],[b.parent,-.5]],
        familyMid(a.child.dx-a.port,b.child.dx-b.port));
    }
    for(const s of g.sponsors)term(g.part!==s.other.part ? .12 : .035,[[g,1],[s.other,-1]],-s.delta);
    g.start=g.x;g.last=g.x;
  }
  for(const p of net.people.values()){
    const src=data.people.get(p.id);
    for(const s of src.spouses){
      const t=net.people.get(s);
      if(t&&p.gen<t.gen)term(.95,[[p.block,1],[t.block,-1]],p.dx-t.dx);
    }
    for(const {parent} of src.parents){
      const t=net.people.get(parent);
      if(t&&p.gen!==t.gen+1)term(1.5,[[p.block,1],[t.block,-1]],p.dx-t.dx);
    }
  }
  net.terms=terms;
  for(let k=0;k<88;k++){
    const momentum=k/(k+3);
    for(const g of net.blocks){
      const current=g.x;
      g.x+=momentum*(current-g.last);
      g.last=current;
      g.sum=g.weight*g.x+.006*(g.start-g.x);
    }
    for(const {w,pairs,delta} of terms){
      let d=delta;
      for(const [g,c] of pairs)d+=g.x*c;
      for(const [g,c] of pairs)g.sum-=w*d*c;
    }
    for(const row of net.rows)projectFamilies(row);
  }
}

// Polish unblocked columns, without ever reordering them or breaking the
// equalities. Feasible limits come from all the rows in a column.
function balanceColumns(net){
  const units=[...new Set(net.blocks.map(g=>g.unit))];
  if(units.some(u=>!Number.isFinite(u.value)))return;
  // Solve the same quadratic over the contracted columns. Project onto
  // adjacent inequalities using warm-started nonnegative multipliers.
  const topological=net.columnOrder;
  const bounds=[];
  for(const u of units){
    u.weight=1/u.list.reduce((s,g)=>s+g.weight,0);
    u.last=u.value;
    for(const [v,d] of u.after)bounds.push({u,v,d,lambda:0});
  }
  const backward=[...bounds].reverse();
  for(let pass=0;pass<48;pass++){
    const momentum=pass/(pass+4);
    for(const u of units){
      const prev=u.value;
      u.value+=momentum*(prev-u.last);
      u.last=prev;u.grad=0;
    }
    for(const t of net.terms){
      let d=t.delta;
      for(const [g,c] of t.pairs)d+=(g.unit.value+g.offset)*c;
      for(const [g,c] of t.pairs)g.unit.grad+=d*t.w*c;
    }
    for(const u of units)u.value-=u.grad*u.weight;
    for(const {u,v,lambda} of bounds){
      u.value-=lambda*u.weight;v.value+=lambda*v.weight;
    }
    for(let j=0;j<16;j++)for(const item of j%2?backward:bounds){
      const {u,v,d,lambda}=item;
      const change=Math.max(-lambda,(u.value+d-v.value)/(u.weight+v.weight));
      item.lambda+=change;
      u.value-=change*u.weight;v.value+=change*v.weight;
    }
  }
  for(const u of topological)for(const [v,d] of u.after)v.value=Math.max(v.value,u.value+d);
  for(const g of net.blocks)g.x=g.unit.value+g.offset;
  for(const u of units){u.terms=[];u.norm=.002;}
  for(const t of net.terms){
    const weights=new Map();
    for(const [g,c] of t.pairs)weights.set(g.unit,(weights.get(g.unit)||0)+c);
    for(const [u,c] of weights)if(c){
      u.terms.push([t,c]);u.norm+=t.w*c*c;
    }
  }
  const reverse=[...units].reverse();
  for(let k=0;k<24;k++)for(const u of k%2?reverse:units){
    let low=-Infinity,high=Infinity,gradient=0;
    for(const [v,d] of u.before)low=Math.max(low,v.value+d);
    for(const [v,d] of u.after)high=Math.min(high,v.value-d);
    for(const [t,c] of u.terms){
      let d=t.delta;
      for(const [g,k] of t.pairs)d+=g.x*k;
      gradient+=t.w*d*c;
    }
    u.value=Math.min(high,Math.max(low,u.value-gradient/u.norm));
    for(const g of u.list)g.x=u.value+g.offset;
  }
  // Eliminate sub-card steps by moving a whole free column, never by
  // offsetting a line endpoint. Preserve any exact alignments already won.
  const fixed=new Set();
  for(const e of net.links){
    const {parent:a,kid:b,port,child}=e;
    if(a.unit===b.unit)continue;
    const dx=a.x+port-b.x-child.dx;
    if(Math.abs(dx)>14)continue;
    for(const [u,shift] of [[a.unit,-dx],[b.unit,dx]]){
      if(Math.abs(shift)<.00001)break;
      if(fixed.has(u))continue;
      const x=u.value+shift;
      if(u.before.some(([v,d])=>x<v.value+d-.00001)||u.after.some(([v,d])=>v.value<x+d-.00001))continue;
      u.value=x;
      for(const g of u.list)g.x=x+g.offset;
      break;
    }
    if(Math.abs(a.x+port-b.x-child.dx)<.00001){fixed.add(a.unit);fixed.add(b.unit);}
  }
}
