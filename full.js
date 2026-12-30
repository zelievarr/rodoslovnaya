import {layout,unconfirmedAncestry,spouseLabel,EVENT_LABELS,dateRu} from './genealogy.js?v=atlas-1';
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
export function fullLayout(data,eligible,sets,{hidePrivate=false,measureCard=()=>{},
  shownName=id=>data.people.get(id).name,privateHidden=id=>hidePrivate&&data.people.get(id)?.private}={}){
  const graph=layout(data,eligible,sets,{directMode:false});
  const {nodes,bounds}=graph;
  const rowH=new Map();
  for(const n of nodes.values()){
    measureCard(n);
    n.alpha=1;n.cx=n.x+n.w/2;
    rowH.set(n.rank,Math.max(rowH.get(n.rank)||0,n.h));
  }
  const large=nodes.size>=700;
  const plan=large?compactRoutingPlan(nodes,rowH):routingPlan(data,nodes,rowH);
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
  const compact=large&&compactRouter(nodes);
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
    const route=compact||((a,b)=>routeLocal(a,b,nodes,lane,edges,owner));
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
    const adjacent=parents.length===2&&a.rank===b.rank&&(large?b.x-a.x-a.w<45:
      ![...nodes.values()].some(n=>n.rank===a.rank&&n.x>a.x&&n.x<b.x));
    let hx,hy,exitY;
    if(adjacent){
      hx=(a.x+a.w+b.x)/2;hy=a.y+a.h/2;exitY=below(a);
      const title=hidden?'Личная семейная связь':family.events.filter(e=>!hidePrivate||!e.private)
        .map(e=>[EVENT_LABELS[e.tag]||e.type||e.tag,dateRu(e.date)].filter(Boolean).join(' · ')).join(', ')||'Семейная связь';
      add(owner,'pair',[[a.x+a.w,hy],[b.x,hy]],{color,width:1.5,title});
    }else{
      const anchor=parents.reduce((a,b)=>a.rank>b.rank?a:b);
      hx=parents.length===1?anchor.cx:port(anchor,'bottom');
      hy=exitY=below(anchor);
      const marked=family.unconfirmedRelationship||children.some(c=>unconfirmed.ancestors.has(c.id))||
        family.parents.some(id=>unconfirmed.roots.has(id));
      for(const p of parents){
        const px=parents.length===1?p.cx:port(p,'bottom');
        const points=[[px,p.y+p.h],...route([px,below(p)],[hx,hy])];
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
      const cx=parentFamilies.get(c.id)===1?c.cx:port(c,'top');
      const caption=hidden?'':disputed?'Спорное родительство':adopted?'Приёмная связь':'';
      const title=marked?'Родство не подтверждено':hidden?'Личная семейная связь':
        caption||parents.map(n=>shownName(n.id)).join(' + ')+' → '+shownName(c.id);
      const turns=c.rank===nextRank?[[hx,exitY],[cx,exitY]]:route([hx,exitY],[cx,above(c)]);
      add(owner,'child',[[hx,hy],...turns,[cx,c.y]],{
        endPerson:c.id,color:marked?'#a76552':color,width:primary?1.8:1.35,
        dash:marked||disputed?'8 6':'',title,caption
      });
    }
  }
  if(!large){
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
      if(large){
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
  graph.edges=clip=>{
    if(!clip||!large)return edges;
    return edges.filter(({points})=>points.some(([x])=>x>=clip.x)&&points.some(([x])=>x<=clip.right)
      &&points.some(([,y])=>y>=clip.y)&&points.some(([,y])=>y<=clip.bottom));
  };
  return graph;
}
