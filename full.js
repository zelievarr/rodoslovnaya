import {layout,unconfirmedAncestry,spouseLabel,EVENT_LABELS,dateRu} from './genealogy.js?v=atlas-1';
import {familyLayout} from './geometry.js?v=contour-1';
import {descentJunction,returnCost,straightRuns} from './descent.js?v=descent-1';
import {routingPlan,compactRoutingPlan,associationKey,associationLabel,routeLocal,associationRoute,optimizeFamilyLanes} from './routing.js?v=large-tree-1';

// In very large pedigrees, use the same generation gutters without scoring
// every connection against all previous ones. Cross each intermediate row
// in the nearest free slot, including for links spanning several generations.
function compactRouter(nodes){
  const sorted=[...nodes.values()].sort((a,b)=>a.x-b.x);
  return ([sx,sy],[tx,ty])=>{
    if(sy===ty)return [[sx,sy],[tx,ty]];
    const top=Math.min(sy,ty),bottom=Math.max(sy,ty),middle=(sx+tx)/2;
    let start=-Infinity,best=Infinity,x=middle;
    function gap(end){
      if(start>end)return;
      const at=Math.max(start,Math.min(end,middle));
      if(Math.abs(at-middle)<best){best=Math.abs(at-middle);x=at;}
    }
    for(const n of sorted){
      if(n.y>=bottom||n.y+n.h<=top)continue;
      gap(n.x-12);
      start=Math.max(start,n.x+n.w+12);
    }
    gap(Infinity);
    return [[sx,sy],[x,sy],[x,ty],[tx,ty]];
  };
}

function extendBounds(bounds,points){
  for(const [x,y] of points){
    const right=Math.max(bounds.x+bounds.w,x+45),bottom=Math.max(bounds.y+bounds.h,y+45);
    bounds.x=Math.min(bounds.x,x-45);
    bounds.y=Math.min(bounds.y,y-45);
    bounds.w=right-bounds.x;
    bounds.h=bottom-bounds.y;
  }
}

// Full-tree routing runs once per file, focus and privacy setting.
export function fullLayout(data,eligible,sets,{hidePrivate=false,measureCard=()=>{},trial=false,
  shownName=id=>data.people.get(id).name,privateHidden=id=>hidePrivate&&data.people.get(id)?.private}={}){
  const graph=(trial?familyLayout:layout)(data,eligible,sets,{directMode:false});
  const {nodes,bounds}=graph;
  const rowH=new Map();
  for(const n of nodes.values()){
    measureCard(n);
    n.alpha=1;n.cx=n.x+n.w/2;
    rowH.set(n.rank,Math.max(rowH.get(n.rank)||0,n.h));
  }
  const large=nodes.size>=700;
  const plan=trial?trialLanes(data,nodes,rowH):large?compactRoutingPlan(nodes,rowH):routingPlan(data,nodes,rowH);
  const unconfirmed=unconfirmedAncestry(data,sets.direct);
  bounds.h=plan.height+140;bounds.y=-100;
  const edges=[],linksByChild=new Map(),parentFamilies=new Map();
  for(const link of data.links){
    const key=link.family+'|'+link.child;
    if(!linksByChild.has(key))linksByChild.set(key,[]);
    linksByChild.get(key).push(link);
  }
  for(const family of data.families)if(family.parents.some(id=>nodes.has(id))){
    for(const child of family.children)parentFamilies.set(child,(parentFamilies.get(child)||0)+1);
  }
  const compact=large&&!trial&&compactRouter(nodes);
  function add(owner,kind,points,style){
    extendBounds(bounds,points);
    edges.push({id:'edge-'+edges.length,owner,kind,points,alpha:1,dash:'',caption:'',...style});
  }
  let index=0;
  for(const family of data.families){
    const owner='family:'+family.id;
    const parents=family.parents.map(id=>nodes.get(id)).filter(Boolean);
    const children=family.children.map(id=>nodes.get(id)).filter(Boolean);
    if(!parents.length)continue;
    const lane=index++;
    const below=n=>plan.laneY(n.rank,owner);
    const above=n=>plan.laneY(n.rank-1,owner);
    const port=(n,side)=>plan.portX(n,side,owner);
    const route=trial?((a,b,back)=>plan.route(a,b,owner,back)):compact||((a,b)=>routeLocal(a,b,nodes,lane,edges,owner));
    const hidden=hidePrivate&&(family.private||[...family.parents,...family.children].some(privateHidden));
    const primary=parents.some(n=>n.direct)&&children.some(n=>n.direct);
    const color=primary?'#819273':'#b4bbaa';
    if(!children.length){
      const anchor=parents.reduce((a,b)=>a.rank<b.rank?a:b);
      const ax=port(anchor,'top'),ay=above(anchor);
      for(const partner of parents)if(partner!==anchor){
        const px=port(partner,'top'),py=above(partner);
        const status=spouseLabel(data,anchor.id,partner.id);
        const caption=hidden?'Личная связь':status.startsWith('гражданск')?'Гражданский брак':status==='партнёр'?'Партнёрство':'Брак';
        add(owner,'pair',[[ax,anchor.y],...route([ax,ay],[px,py]),[px,partner.y]],{
          source:anchor.id,endPerson:partner.id,color:'#82917b',width:1.5,caption,
          title:hidden?'Личная семейная связь':`${shownName(partner.id)} — ${caption}`
        });
      }
      continue;
    }
    const [a,b]=[...parents].sort((a,b)=>a.x-b.x);
    const adjacent=trial?plan.pairs.has(owner):parents.length===2&&a.rank===b.rank&&(large?b.x-a.x-a.w<45:
      ![...nodes.values()].some(n=>n.rank===a.rank&&n.x>a.x&&n.x<b.x));
    let hx,hy,exitY;
    if(adjacent){
      hx=(a.x+a.w+b.x)/2;hy=a.y+a.h/2;exitY=below(a);
      const title=hidden?'Личная семейная связь':family.events.filter(e=>!hidePrivate||!e.private)
        .map(e=>[EVENT_LABELS[e.tag]||e.type||e.tag,dateRu(e.date)].filter(Boolean).join(' · ')).join(', ')||'Семейная связь';
      add(owner,'pair',[[a.x+a.w,hy],[b.x,hy]],{color,width:1.5,title});
    }else{
      const anchor=parents.reduce((a,b)=>a.rank>b.rank?a:b);
      hx=parents.length===1&&!trial?anchor.cx:port(anchor,'bottom');
      hy=exitY=below(anchor);
      const marked=family.unconfirmedRelationship||children.some(c=>unconfirmed.ancestors.has(c.id))||
        family.parents.some(id=>unconfirmed.roots.has(id));
      const stems=[];
      for(const p of parents){
        const px=parents.length===1&&!trial?p.cx:port(p,'bottom');
        const points=[[px,p.y+p.h],...route([px,below(p)],[hx,hy])];
        stems.push(points);
      }
      if(trial&&parents.length===1){
        // Keep the stem/child boundary in the clear strip next to the card.
        // Splitting a straight drop on a crossing would suppress its bridge.
        hy=anchor.y+anchor.h+16;
        stems[0]=[stems[0][0],[hx,hy]];
      }else if(trial){
        // A union routed below separated parents needs its own horizontal
        // segment, with the children's lane immediately below the junction.
        [hx,hy]=plan.join(stems,exitY);
      }
      for(const [i,p] of parents.entries()){
        const points=stems[i];
        add(owner,'stem',points,{
          endPerson:p.id,color:marked?'#a76552':color,width:1.4,dash:marked?'8 6':'',
          title:marked?'Родство не подтверждено':'Семейная связь',caption:parents.length>1?'Семья':''
        });
      }
    }
    if(parents.length>1)edges.at(-1).marker=[hx,hy];
    const nextRank=Math.max(...parents.map(p=>p.rank))+1;
    for(const c of children){
      const links=linksByChild.get(family.id+'|'+c.id)||[];
      const adopted=links.some(l=>!l.biological),disputed=links.some(l=>l.uncertain);
      const marked=family.unconfirmedRelationship||unconfirmed.ancestors.has(c.id)||links.some(l=>unconfirmed.roots.has(l.parent));
      const cx=parentFamilies.get(c.id)===1&&!trial?c.cx:port(c,'top');
      const caption=hidden?'':disputed?'Спорное родительство':adopted?'Приёмная связь':'';
      const title=marked?'Родство не подтверждено':hidden?'Личная семейная связь':
        caption||parents.map(n=>shownName(n.id)).join(' + ')+' → '+shownName(c.id);
      // Even a child placed above the couple shares the lower sibling lane.
      const turns=c.rank===nextRank?[[hx,exitY],[cx,exitY]]:route([hx,exitY],[cx,above(c)],c.rank<nextRank);
      add(owner,'child',[[hx,hy],...turns,[cx,c.y]],{
        endPerson:c.id,color:marked?'#a76552':color,width:primary?1.8:1.35,
        dash:marked||disputed?'8 6':'',title,caption
      });
    }
  }
  if(!large&&!trial){
    const changes=optimizeFamilyLanes(edges,plan.laneRows);
    for(const e of edges)if(e.marker)e.marker[1]=changes.get(e.owner+'|'+e.marker[1])??e.marker[1];
  }
  const seen=new Set();
  for(const p of data.people.values()){
    const a=nodes.get(p.id);
    if(!a)continue;
    for(const assoc of p.associations){
      const b=nodes.get(assoc.id);
      if(!b||a===b)continue;
      const key=associationKey(p.id,assoc,data);
      if(seen.has(key))continue;
      seen.add(key);
      const owner='association:'+key;
      const hidden=privateHidden(p.id)||privateHidden(assoc.id);
      const caption=hidden?'Личная связь':associationLabel(assoc.relation,data.people.get(assoc.id).sex);
      const upward=/^Восприем/.test(caption);
      let points;
      if(trial){
        const fromAbove=b.rank<=a.rank;
        const sx=plan.portX(a,fromAbove?'top':'bottom',owner,b);
        const tx=plan.portX(b,b.rank<a.rank?'bottom':'top',owner,a);
        const s=[sx,plan.laneY(a.rank-Number(fromAbove),owner)],t=[tx,plan.laneY(b.rank-Number(b.rank>=a.rank),owner)];
        points=[[sx,fromAbove?a.y:a.y+a.h],...plan.route(s,t,owner),[tx,b.rank<a.rank?b.y+b.h:b.y]];
      }else if(large){
        const sx=upward?a.x+a.w*(b.x<a.x?.25:.75):a.cx;
        const sy=upward?a.y:a.y+a.h,ty=upward?b.y+b.h:b.y;
        const from=[sx,plan.laneY(a.rank-Number(upward))],to=[b.cx,plan.laneY(b.rank-Number(!upward))];
        points=[[sx,sy],...compact(from,to),[b.cx,ty]];
      }else points=associationRoute(a,b,nodes,plan,edges,owner,upward);
      add(owner,'association',points,{
        source:p.id,endPerson:assoc.id,color:'#9b7147',width:1.6,dash:'7 5',caption,
        title:hidden?'Личная связь':`${caption} · ${shownName(assoc.id)} — ${shownName(p.id)}`
      });
    }
  }
  if(trial){
    plan.finish(edges);
    for(const e of edges)extendBounds(bounds,e.points);
  }
  graph.edges=clip=>{
    if(!clip||!large)return edges;
    return edges.filter(({points})=>points.some(([x])=>x>=clip.x)&&points.some(([x])=>x<=clip.right)
      &&points.some(([,y])=>y>=clip.y)&&points.some(([,y])=>y<=clip.bottom));
  };
  return graph;
}

// Provisional gutter coordinates are private to each owner. Once every
// horizontal interval is known, families with disjoint intervals share the
// middle lane. Intersecting intervals are ordered by the stems they would cut.
function trialLanes(data,nodes,heights){
  const rows=new Map(),gutters=new Map(),ports=new Map(),axes=new Map(),primary=new Set();
  const pairs=new Set(),joined=new Set();
  const gutter=r=>{
    if(!gutters.has(r))gutters.set(r,{r,items:new Map(),stems:new Map()});
    return gutters.get(r);
  };
  let top=0;
  for(const [rank,h] of [...heights].sort((a,b)=>a[0]-b[0])){
    rows.set(rank,{y:top,h,cards:[]});
    const before=gutter(rank-1),after=gutter(rank);
    before.y=top-125;after.y=top+h+125;
    top+=h+250;
  }
  for(const n of nodes.values()){
    const row=rows.get(n.rank);
    row.cards.push(n);n.y=row.y+(row.h-n.h)/2;
  }
  for(const row of rows.values())row.cards.sort((a,b)=>a.x-b.x);
  const mark=(n,side,owner,x)=>{
    const g=gutter(n.rank-Number(side==='top'));
    for(const d of [0,14,-14,28,-28,42,-42,56,-56,70,-70,84,-84]){
      const key=Math.round((x+d)/7);
      if(Math.abs(x+d-n.cx)>n.w*.465)continue;
      if(g.stems.has(key)&&g.stems.get(key)!==owner)continue;
      g.stems.set(key,owner);return x+d;
    }
    return x;
  };
  function reserve(n,side,owner){
    const key=n.id+'|'+side;
    if(!ports.has(key))ports.set(key,{n,side,items:new Map()});
    ports.get(key).items.set(owner,n.cx);
  }
  for(const f of data.families){
    const ps=f.parents.map(id=>nodes.get(id)).filter(Boolean);
    if(!ps.length)continue;
    const owner='family:'+f.id,cs=f.children.map(id=>nodes.get(id)).filter(Boolean);
    if(cs.length)primary.add(owner);
    const [a,b]=ps.slice().sort((a,b)=>a.x-b.x);
    if(cs.length&&ps.length===2&&a.rank===b.rank&&b.x-a.x-a.w<45&&!joined.has(a)){
      pairs.add(owner);joined.add(a);
      gutter(a.rank).stems.set(Math.round((a.x+a.w+b.x)/14),owner);
    }else if(ps.length>1||cs.length)for(const p of ps)reserve(p,cs.length?'bottom':'top',owner);
    for(const c of cs)reserve(c,'top',owner);
  }
  for(const {n,side,items} of ports.values()){
    let i=0;
    const sorted=[...items.keys()].sort((a,b)=>Number(primary.has(b))-Number(primary.has(a)));
    for(const owner of sorted){
      const step=Math.min(32,n.w*.68/items.size);
      const x=n.cx+(i%2===0?1:-1)*Math.ceil(i/2)*step;i++;
      items.set(owner,mark(n,side,owner,x));
    }
  }
  const portX=(n,side,owner,other)=>{
    const normal=ports.get(n.id+'|'+side)?.items.get(owner);
    if(normal!==undefined)return normal;
    if(!owner.startsWith('association:'))return n.cx;
    return mark(n,side,owner,n.cx+(other.cx<n.cx?-1:1)*n.w*.29);
  };
  function laneY(r,owner){
    const g=gutter(r);
    if(!g.items.has(owner)){
      const y=g.y+g.items.size/(nodes.size+g.items.size+1);
      const item={owner,y,lo:Infinity,hi:-Infinity,up:new Set(),down:new Set(),g};
      g.items.set(owner,item);axes.set(y,item);
    }
    return g.items.get(owner).y;
  }
  function join(stems,y){
    const lane=axes.get(y),{stems:used}=lane.g;
    const xs=stems.map(points=>points.at(-2)[0]);
    const x=descentJunction(Math.min(...xs),Math.max(...xs),v=>{
      const owner=used.get(Math.round(v/7));
      return owner&&owner!==lane.owner;
    });
    used.set(Math.round(x/7),lane.owner);
    // Keep the rails and the children's lane together during optimization.
    // Reserve the entire path to the more distant spouse, including every
    // intermediate opening, so a return to a child cannot reuse it.
    const railFor=p=>{
      if(!p.rail){
        p.rail=p.y+2;
        axes.set(p.rail,p);
      }
      return p.rail;
    };
    for(const points of stems){
      for(let j=1;j<points.length;j++){
        const p=axes.get(points[j][1]);
        points[j][1]=railFor(p);
        (p.partnerPorts??=new Set()).add(Math.round(points[j][0]/7));
      }
      points[points.length-1]=[x,lane.rail];
    }
    return [x,lane.rail];
  }
  function route(a,b,owner,returning=false){
    if(a[1]===b[1])return [a,b];
    const i=axes.get(a[1]).g.r,j=axes.get(b[1]).g.r;
    const step=Math.sign(j-i),points=[a];
    let last=a;
    for(let r=i;r!==j;r+=step){
      const row=rows.get(Math.max(r,r+step));
      if(!row)continue;
      const left=gutter(r).stems,right=gutter(r+step).stems;
      const partner=returning&&gutter(r).items.get(owner)?.partnerPorts;
      let nearest=Infinity,best;
      const consider=x=>{
        const key=Math.round(x/7);
        if(partner&&partner.has(key))return;
        if((left.has(key)&&left.get(key)!==owner)||(right.has(key)&&right.get(key)!==owner))return;
        // A return must not retrace the descending trunk or the final
        // drop. Prefer a gap near the child over an early turn upwards.
        if(returning&&((r===i&&Math.abs(x-a[0])<12)||(r+step===j&&Math.abs(x-b[0])<12)))return;
        const score=returning?returnCost(x,last[0],b[0]):
          Math.abs(last[0]-x)+Math.abs(b[0]-x)+.1*Math.abs(last[0]-x);
        if(score<nearest){nearest=score;best=x;}
      };
      let low=-Infinity,previous;
      for(const n of row.cards){
        const high=n.x-15;
        if(low<=high){
          consider(Math.min(high,Math.max(low,last[0])));
          consider(Math.min(high,Math.max(low,b[0])));
          if(Number.isFinite(low))consider(low);
          consider(high);
        }else if(returning&&!joined.has(previous)&&n.x-previous.x-previous.w>=24){
          // A narrow opening is still usable unless a spouse link occupies it.
          consider((previous.x+previous.w+n.x)/2);
        }
        low=n.x+n.w+15;
        previous=n;
      }
      consider(Math.max(low,b[0]));consider(Math.max(low,last[0]));
      // There cannot be more occupied exits than the two stem maps.
      for(let n=0;best===undefined&&n<=left.size+right.size+(partner?.size||0)+4;n++)consider(low+14*n);
      left.set(Math.round(best/7),owner);right.set(Math.round(best/7),owner);
      last=[best,laneY(r+step,owner)];
      points.push([best,laneY(r,owner)],last);
    }
    points.push(b);return points;
  }
  function finish(edges){
    for(const e of edges)for(let i=1;i<e.points.length;i++){
      const a=e.points[i-1],b=e.points[i],p=axes.get(a[1]),q=axes.get(b[1]);
      if(p&&p===q){p.lo=Math.min(p.lo,a[0],b[0]);p.hi=Math.max(p.hi,a[0],b[0]);}
      else{
        if(p)(b[1]<a[1]?p.up:p.down).add(a[0]);
        if(q)(a[1]<b[1]?q.up:q.down).add(b[0]);
      }
    }
    function hits(a,ports){
      let n=0;
      for(const x of ports)if(a.lo<x&&x<a.hi)n++;
      return n;
    }
    const before=(a,b)=>hits(a,b.up)+hits(b,a.down);
    for(const g of gutters.values()){
      const groups=[...g.items.values()].filter(p=>p.lo<p.hi).sort((a,b)=>a.lo-b.lo||a.hi-b.hi);
      let active=[],depth=0;
      for(const p of groups){
        active=active.filter(a=>a.hi+15>=p.lo);
        let low=-Infinity,high=Infinity,penalty=0;
        const occupied=new Map();
        for(const a of active){
          const upper=before(p,a),lower=before(a,p);
          penalty+=upper;
          occupied.set(a.level,lower-upper);
          if(lower<=upper)low=Math.max(low,a.level+1);
          else high=Math.min(high,a.level-1);
        }
        let best=0,cost=Infinity;
        for(let l=-depth-1;l<=depth+1;l++){
          if(occupied.has(l)){penalty+=occupied.get(l);continue;}
          if(low<=high&&(l<low||l>high))continue;
          const v=Math.abs(l)*.01+(low>high?penalty:0);
          if(v<cost){best=l;cost=v;}
        }
        p.level=best;active.push(p);
        depth=Math.max(depth,Math.abs(best));
      }
      const pitch=Math.min(23,94/Math.max(1,depth));
      for(const p of g.items.values()){
        p.final=g.y+(p.level||0)*pitch;
        if(p.rail)axes.set(p.rail,{final:p.final-pitch/2});
      }
    }
    for(const e of edges){
      e.points=straightRuns(e.points.map(([x,y])=>[x,axes.get(y)?.final??y]));
      if(e.marker)e.marker=[e.marker[0],axes.get(e.marker[1])?.final??e.marker[1]];
    }
  }
  return {portX,laneY,route,join,finish,pairs,height:top};
}
