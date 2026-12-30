// Optional presentation layer. Layout, GEDCOM, zoom and persistence belong to the host.
import {dateRu,dateSortKey,EVENT_LABELS,spouseLabel,compactKinship,directName,isGodparentRelation} from './genealogy.js?v=semantic-1';
import {associationLabel,associationKey} from './routing.js?v=large-tree-1';

export function archivePlace(place=''){
  return place.split(',').map(part=>part.trim().replace(/\s+/g,' ')).filter(Boolean).join(', ');
}

// GEDCOM also accepts a date phrase. Normalise qualifiers for sorting
// only, leaving the transcription and the original date untouched.
export function archiveDateKey(date=''){
  return dateSortKey(String(date).trim().replace(/^до\s+/i,'BEF ').replace(/^после\s+/i,'AFT '));
}

// Never reveal a private subrecord through the raw-record disclosure.
export function archivePublicRecord(node){
  const restricted=n=>n.children.some(c=>c.tag==='PRIV'||(c.tag==='RESN'&&/privacy|private|confidential/i.test(c.value)));
  return {...node,children:node.children.filter(c=>!restricted(c)).map(archivePublicRecord)};
}

// Only consecutive records at the same place share a heading. Each entry
// keeps its own date, qualifiers, transcription and source references.
export function archiveGroups(timeline){
  const sections=[];
  for(const item of timeline){
    const place=archivePlace(item.e.place);
    const previous=sections.at(-1);
    if(place&&item.e.tag==='RESI'&&previous?.place===place&&previous.tag==='RESI'&&
       previous.label===item.label&&!item.e.noteworthy&&!previous.items[0].e.noteworthy){
      previous.items.push(item);
    }else sections.push({items:[item],tag:item.e.tag,label:item.label,place});
  }
  return sections;
}

// Minimise uneven line lengths within the original measured rectangle.
// The name is never split into assumed surname/patronymic fields.
export function archiveLines(text,width,measure){
  const words=[];
  for(const word of String(text||'').trim().split(/\s+/).filter(Boolean)){
    if(measure(word)<=width){words.push(word);continue;}
    let current='';
    for(const c of word){
      if(current&&measure(current+c)>width){words.push(current);current='';}
      current+=c;
    }
    if(current)words.push(current);
  }
  const scores=new Array(words.length+1).fill(Infinity),next=[];
  scores[words.length]=0;
  for(let i=words.length-1;i>=0;i--){
    let line='';
    for(let j=i;j<words.length;j++){
      line+=(line?' ':'')+words[j];
      const size=measure(line);
      if(j>i&&size>width)break;
      const penalty=(words[j]==='/'||words[i]==='/') ? .24 : 0;
      const cost=scores[j+1]+2+penalty+(1-size/width)**2;
      if(cost<scores[i]){scores[i]=cost;next[i]=j+1;}
    }
  }
  const lines=[];
  for(let i=0;i<words.length;i=next[i])lines.push(words.slice(i,next[i]).join(' '));
  return lines;
}

// Enumerate recorded direct routes for display only. For collateral
// relatives prefer the application's own kinship path. A reverse association
// can also lead to a visible person absent from that directed path.
export function archivePaths(data,sets,relations,focus,target,allowed=()=>true){
  if(!data.people.has(target)||!allowed(target))return [];
  if(target===focus)return [{steps:[],label:relations.labels.get(focus)}];
  const up=sets.ancestors.has(target),down=sets.descendants.has(target);
  const routes=[];
  if(up||down){
    const lineage=up?sets.ancestors:sets.descendants;
    const queue=[{id:target,prev:null}],seen=new Set();
    for(let i=0;i<queue.length&&routes.length<64&&i<30000;i++){
      const here=queue[i];
      if(here.id===focus){
        const steps=[];
        for(let ref=here.prev;ref;ref=ref.prev){
          const p=data.people.get(ref.id);
          steps.push({id:p.id,label:directName(1,p.sex,up)});
        }
        const key=steps.map(s=>s.id).join('|');
        if(!seen.has(key)){
          seen.add(key);
          routes.push({steps,label:compactKinship(directName(steps.length,data.people.get(target).sex,up))});
        }
        continue;
      }
      const person=data.people.get(here.id),next=new Set();
      for(const link of up?person.children:person.parents){
        if(!link.biological||link.uncertain)continue;
        const id=up?link.child:link.parent;
        if(!lineage.has(id)||!allowed(id)||next.has(id))continue;
        next.add(id);
        let cursor=here;
        while(cursor&&cursor.id!==id)cursor=cursor.prev;
        if(!cursor)queue.push({id,prev:here});
      }
    }
    if(routes.length)return routes;
  }
  const path=relations.paths.get(target);
  if(path&&path.every(s=>allowed(s.id)))return [{steps:path,label:relations.labels.get(target)}];
  const reverse=new Map();
  for(const p of data.people.values())for(const edge of p.associations){
    if(!reverse.has(edge.id))reverse.set(edge.id,[]);
    const label=isGodparentRelation(edge.relation)?(p.sex==='F'?'крестница':p.sex==='M'?'крестник':'крестник / крестница'):'обратная связь';
    reverse.get(edge.id).push({id:p.id,label});
  }
  const queue=[focus],via=new Map([[focus,null]]);
  for(let i=0;i<queue.length&&!via.has(target);i++){
    const id=queue[i],p=data.people.get(id);
    const edge=(link,up)=>{
      const to=up?link.parent:link.child;
      const label=directName(1,data.people.get(to).sex,up);
      return {id:to,label:!link.biological?'Приёмная связь':link.uncertain?'Спорная связь':label};
    };
    for(const other of [...p.parents.map(l=>edge(l,true)),...p.children.map(l=>edge(l,false)),
      ...p.spouses.map(to=>({id:to,label:spouseLabel(data,id,to)})),
      ...p.associations.map(a=>({id:a.id,label:associationLabel(a.relation,data.people.get(a.id).sex)})),...(reverse.get(id)||[])]){
      if(!via.has(other.id)&&allowed(other.id)){via.set(other.id,{...other,from:id});queue.push(other.id);}
    }
  }
  if(!via.has(target))return [];
  const steps=[];
  for(let s=via.get(target);s;s=via.get(s.from))steps.unshift(s);
  return [{steps,label:relations.labels.get(target)}];
}

const folioIcons={
  search:'<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
  view:'<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
  file:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  up:'<path d="m6 15 6-6 6 6"/>',
  legend:'<path d="M10 5h11M10 12h11M10 19h11"/><circle cx="4.5" cy="5" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="4.5" cy="19" r="1.5"/>',
  center:'<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  fit:'<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  plus:'<path d="M4 12h16M12 4v16"/>',minus:'<path d="M4 12h16"/>',
  close:'<path d="m5 5 14 14m0-14L5 19"/>',
  right:'<path d="m9 6 6 6-6 6"/>',back:'<path d="M3 12h18M10 5l-7 7 7 7"/>',
  book:'<path d="M12 6C9 4 6 4 2 4v14c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2zm0 0v14"/>',
  tree:'<path d="M12 20v-6m0 0 6-6m-6 6L6 8m6 6V6"/><circle cx="12" cy="4" r="2"/><circle cx="5" cy="6.5" r="2"/><circle cx="19" cy="6.5" r="2"/><path d="M9 20h6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  upload:'<path d="M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  open:'<path d="M5 19 19 5M7 5h12v12"/>'
};
function folioIcon(key,size=18){
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${folioIcons[key]}</svg>`;
}
const folioMark=`<svg aria-hidden="true" width="36" height="38" viewBox="0 0 36 38" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.6">
 <path d="M18 30V8m0 13L9 12m9 9 9-9M4 24c5 0 10 2 14 6 4-4 9-6 14-6M4 29c6 0 10 2 14 5 4-3 8-5 14-5"/>
 <path fill="currentColor" stroke="none" d="M14 13Q4 14 4 5q9 0 10 8M22 13q10 1 10-8-9 0-10 8M14 21Q3 23 2 15q8-1 12 6M22 21q11 2 12-6-8-1-12 6"/>
 <path d="M18 1q-6 5 0 10 6-5 0-10" fill="#ae8743" stroke="none"/>
</svg>`;

function archiveCard(n,ctx,measure){
  const {data,focus,relations,graph}=ctx.state(),{esc,shownName,shownLifespan}=ctx;
  const {w,h,direct}=n,p=data.people.get(n.id),root=focus===n.id,hidden=n.privacyHidden;
  const events=ctx.marked(n.id);
  const gold=!hidden&&(p.noteworthy||events.length>0),unknown=!hidden&&p.unconfirmedRelationship;
  const title=shownName(n.id),life=shownLifespan(p);
  const relation=hidden?'Личная запись':relations.labels.get(n.id)||'';
  const degree=relation.split(' / ');
  const primary=direct?18:15;
  const colors=root?['#fffdf4','#d4e5d9','#d6e5d3']:['#1f3b30','#536650','#445e4b'];
  const serif='Georgia, "Times New Roman", serif',sans='Arial, sans-serif';
  function block(value,size,font,width,italic=false){
    measure.font=(italic?'italic ':'')+size+'px '+font;
    const lines=archiveLines(value,width,s=>measure.measureText(s).width);
    return {size,font,lines,italic};
  }
  const name=block(title,primary,serif,w-30);
  const variants=(hidden?[]:p.nameVariants).flatMap(v=>block(v,direct?14:12,serif,w-28,true).lines);
  const alt={lines:variants,size:direct?14:12,font:serif,italic:true};
  const dates=block(life,direct?13:12,sans,w-26);
  const label=block(relation,root?11:direct?12:11,sans,w-(graph.local?48:26));
  const split=degree.length>1&&label.lines.length===1;
  const parts=[name,alt,dates,label];
  const lineHeights=[primary+4,alt.size+2,dates.size+3,label.size+2];
  const gaps=[0,3,7,12];
  const total=count=>parts.slice(0,count).reduce((sum,b,i)=>sum+(b.lines.length?lineHeights[i]*b.lines.length+gaps[i]:0),0);
  const scale=Math.min(1,(h-20)/total(4));
  const centre=count=>Math.round((h-total(count)*scale)/2);
  let y=centre(4);
  const mid=w/2;
  const altHeight=total(2)-total(1);
  const dateLift=centre(3)-centre(4)+altHeight*scale/2;
  const text=parts.map(({lines,italic,font,size},i)=>{
    if(!lines.length)return '';
    y+=scale*gaps[i];
    let html='';
    if(i===3)html=`<path d="M${mid-13} ${y-6*scale}h26" stroke="${colors[2]}" stroke-opacity=".38" stroke-width="1"/>`;
    let degreeIndex=0;
    for(const line of lines){
      let body=esc(line);
      if(i===3&&degree.length>1){
        if(split)body=degree.map((t,j)=>`<tspan data-degree="${j}">${esc(t)}</tspan>`).join(' / ');
        else body=line.split(/(\/)/).map(t=>t==='/'?(degreeIndex++,'/'):`<tspan data-degree="${degreeIndex}">${esc(t)}</tspan>`).join('');
      }
      html+=`<text x="${mid}" y="${(y+scale*(lineHeights[i]+size*.72)/2).toFixed(2)}" fill="${colors[i===0?0:i===3?2:1]}" font-size="${(size*scale).toFixed(2)}" font-family='${font}' ${italic?'font-style="italic"':''} text-anchor="middle">${body}</text>`;
      y+=lineHeights[i]*scale;
    }
    return `<g class="${['ar-name','ar-alt','ar-date','ar-relation'][i]}">${html}</g>`;
  }).join('');
  const border=gold?'#b18b40':root?'#153b31':direct?'#789074':'#bcbcac';
  const fill=root?'#193f34':direct?'#e4ecd9':'#fffdf7';
  const accessible=[title,...(hidden?[]:p.nameVariants),life,relation,gold?'Заслуживает внимания':'',unknown?'Родство не подтверждено':''].filter(Boolean).join(' ');
  return `<g class="person-card ar-card ${root?'ar-root':direct?'ar-direct':'ar-side'}${gold?' noteworthy-person':''}${unknown?' unconfirmed-person':''}" role="button" aria-label="${esc(accessible)}" data-id="${esc(n.id)}" tabindex="0" transform="translate(${n.x} ${n.y})">
   <rect class="card-bg" width="${w}" height="${h}" rx="7" fill="${fill}" stroke="${border}" stroke-width="${gold?2:direct?1.55:1.15}"/>
   ${root?`<rect x="5" y="5" width="${w-10}" height="${h-10}" fill="none" stroke="#92ad96" stroke-width=".75" rx="3"/>`:''}
   <rect class="ar-outline" x="-4" y="-4" width="${w+8}" height="${h+8}" rx="10" stroke="#1b6658" stroke-width="2.6" fill="none" opacity="0"/>
   <g class="ar-lines" style="--lift3:${centre(3)-centre(4)}px;--date-lift:${dateLift}px;--skip-alt:${-altHeight*scale}px;--lift1:${centre(1)-centre(4)}px">${text}</g>
   ${gold?`<g class="ar-gold"><circle cx="${w-14}" cy="14" r="11" fill="transparent"/><circle class="noteworthy-mark" cx="${w-14}" cy="14" r="4.1" fill="${root?'#f0d790':'#af8436'}"/></g>`:''}
   ${unknown?'<circle class="unconfirmed-mark" cx="14" cy="14" r="4.1" fill="#b05d45"/>':''}
  </g>`;
}


function archiveBio(ctx){
  const {$,esc,shownName,shownLifespan,privateHidden,rawText,eventPhase}=ctx;
  const ui=$('details'),panel=$('ar-page');
  const icon=folioIcon;
  const heading=s=>s?s[0].toLocaleUpperCase('ru')+s.slice(1):'';
  let activeTab='chronicle',current,pathIndex=0,stepsList=[],history=[],offsets={};
  const sourceFields=s=>[
    ['Автор',s.author],['Публикация',s.publication],['Архивный шифр',s.reference],
    ['Дата источника',dateRu(s.date)],['Место',archivePlace(s.place)],['Хранилище',s.repository],
    ['Шифр хранения',s.callNumber],['Страница / запись',s.page],['Дата выписки',dateRu(s.citationDate)],
    ['Оценка в GEDCOM',s.quality],['GEDCOM',s.id]
  ];
  const bookText=(s,source='')=>`<figure class="ar-quote"><blockquote>${esc(s)}</blockquote>${source?`<figcaption>${esc(source)}</figcaption>`:''}</figure>`;
  function notes(list,label='Примечания'){
    if(!list?.length)return '';
    // A transcription gets a separate reading surface only if it identifies
    // itself. Do not infer the origin or authorship of free-form notes.
    const record=value=>/(?:^|\n)[^\n]{0,40}(?:расшифров(?:ка|ано|ал[аи]?)|транскрипция|выписка из)(?=[\s:.,]|$)/iu.test(value);
    return `<section class="ar-notes"><h4>${esc(label)}</h4>${list.map(s=>record(s)?
      `<div class="ar-transcript">${esc(s)}</div>`:bookText(s)).join('')}</section>`;
  }
  function citations(items,label='Источники'){
    if(!items?.length)return '';
    return `<details class="ar-citations">
      <summary>${icon('book',15)} ${esc(label)} <span>${items.length}</span>${icon('down',14)}</summary>
      ${items.map(s=>`<section class="ar-source">
        <h4>${esc(s.title)}</h4>
        ${s.missing?'<p>Описание источника отсутствует в файле.</p>':''}
        <dl>${sourceFields(s).filter(([,v])=>v).map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        ${s.texts.map(t=>bookText(t,s.title)).join('')}
        ${notes(s.notes,'Примечания к источнику')}
      </section>`).join('')}</details>`;
  }
  function eventName(e,f,p){
    const type=EVENT_LABELS[e.tag]||({_CIVIL:'Гражданский брак',_MARR:'Брак',_COHAB:'Совместное проживание'})[e.tag]||e.tag;
    const partners=f?.parents.filter(other=>other!==p.id&&!privateHidden(other)).map(shownName);
    return [type,e.type,partners?.join(', ')].filter(Boolean).join(' · ');
  }
  function time(e){return `<time>${esc(dateRu(e.date)||'Дата не указана')}</time>`;}
  function chronicle(p,families){
    const {hidePrivate,data}=ctx.state();
    const list=[];
    function append(e,f){
      if(hidePrivate&&e.private)return;
      list.push({e,label:eventName(e,f,p),index:list.length});
    }
    for(const e of p.events)append(e,null);
    for(const f of families)for(const e of f.events)append(e,f);
    list.sort((a,b)=>archiveDateKey(a.e.date)-archiveDateKey(b.e.date)||eventPhase(a.e)-eventPhase(b.e)||a.index-b.index);
    const stars=list.filter(item=>item.e.noteworthy);
    const teaser=stars.length?`<div class="ar-highlights">${stars.map(({e,label,index})=>`<button data-jump="${index}">
       <span>${time(e)} ${esc(label)}</span> ${icon('down',15)}
       ${e.value||e.notes.length?`<span class="ar-excerpt">${esc(e.value||e.notes[0])}</span>`:''}
    </button>`).join('')}</div>`:'';
    const timeline=archiveGroups(list).map(({items,place,label})=>{
      const multiple=items.length>1;
      const record=({e,index})=>`<div id="ar-event-${index}" class="ar-event${e.noteworthy?' ar-notable':''}">
        ${multiple?time(e):`<div class="ar-row">${time(e)}<h4>${esc(label)}</h4></div>`}
        ${!multiple&&place?`<p class="ar-place">${esc(place)}</p>`:''}
        ${e.value?`<div class="ar-verbatim">${esc(e.value)}</div>`:''}
        ${notes(e.notes,'Примечания к событию')}
        ${citations(e.sources)}
      </div>`;
      return `<section class="ar-entry${multiple?' ar-repeated':''}${items[0].e.noteworthy?' ar-gilt':''}">${multiple?`<h4>${esc(label)}</h4><p class="ar-place">${esc(place)}</p>`:''}${items.map(record).join('')}</section>`;
    }).join('');
    const warnings=data.warnings.length&&!hidePrivate?`<details class="ar-raw"><summary>Замечания к файлу · ${data.warnings.length}</summary><pre>${esc(data.warnings.join('\n'))}</pre></details>`:'';
    const familyRecords=families.filter(f=>f.notes.length||f.sources.length).map((f,i)=>{
      const other=f.parents.filter(id=>id!==p.id&&!privateHidden(id)).map(shownName);
      return `<section class="ar-archive" id="ar-archive-${i}"><h3>${esc(['Семья',...other].join(' · '))}</h3>
        ${notes(f.notes,'Примечания к семье')}${citations(f.sources,'Источники о семье')}</section>`;
    }).join('');
    const extra=p.nameRecords.slice(1).filter(n=>!p.nameVariants.includes(n.text));
    const variants=extra.length?`<details class="ar-raw"><summary>Варианты имени · ${extra.length}</summary>${extra.map(n=>`<p>${esc(n.label)} · <i>${esc(n.text)}</i></p>`).join('')}</details>`:'';
    return `${teaser}${timeline?`<div class="ar-timeline">${timeline}</div>`:''}
      ${notes(p.notes,'Примечания к человеку')}
      ${citations(p.sources,'Источники о человеке')}
      ${familyRecords}${variants}${warnings}
      <details class="ar-raw"><summary>Исходная запись GEDCOM</summary><pre>${esc(rawText(hidePrivate?archivePublicRecord(p.raw):p.raw))}</pre></details>`;
  }
  function relative(id,label='',role=''){
    if(privateHidden(id))return '';
    const p=ctx.state().data.people.get(id);
    return `<button class="ar-relative ${role}" data-go="${esc(id)}" ${id===current?'disabled':''}>
      <span>${label?`<small>${esc(heading(label))}</small>`:''}
       <strong>${esc(shownName(id))}</strong>${shownLifespan(p)?`<time>${esc(shownLifespan(p))}</time>`:''}
      </span>${id===current?'':icon('right',15)}</button>`;
  }
  function family(p,families){
    const {data}=ctx.state();
    const section=(title,body)=>body?`<section class="ar-relatives"><h3>${title}</h3>${body}</section>`:'';
    const group=(links,up)=>{
      const people=new Map();
      for(const l of links){
        const id=up?l.parent:l.child;
        if(!people.has(id))people.set(id,new Set());
        const kin=directName(1,data.people.get(id).sex,up);
        people.get(id).add([kin,!l.biological?'приёмная связь':'',l.uncertain?'спорная связь':''].filter(Boolean).join(' · '));
      }
      return [...people].map(([id,titles])=>relative(id,[...titles].join(' / '))).join('');
    };
    const siblings=new Map();
    for(const link of p.parents)if(!privateHidden(link.parent)&&link.biological&&!link.uncertain){
      for(const kid of data.people.get(link.parent).children){
        if(kid.child===p.id||!kid.biological||kid.uncertain)continue;
        if(!siblings.has(kid.child))siblings.set(kid.child,new Set());
        siblings.get(kid.child).add(link.parent);
      }
    }
    const siblingRows=[...siblings].map(([id,common])=>{
      const person=data.people.get(id);
      const label=person.sex==='F'?'Сестра':person.sex==='M'?'Брат':'Брат / сестра';
      return relative(id,label+(common.size===1?' по общему родителю':''));
    }).join('');
    let associations='';
    for(const a of p.associations)if(!privateHidden(a.id)){
      associations+=relative(a.id,associationLabel(a.relation,data.people.get(a.id).sex))
        +notes(a.notes,'Примечания к связи')+citations(a.sources,'Источники связи');
    }
    for(const other of data.people.values())if(!privateHidden(other.id)){
      for(const a of other.associations)if(a.id===p.id){
        const label=isGodparentRelation(a.relation)?(other.sex==='F'?'Крестница':other.sex==='M'?'Крестник':'Крестник / крестница'):
          'Обратная связь · '+associationLabel(a.relation,p.sex);
        associations+=relative(other.id,label)+notes(a.notes,'Примечания к связи')+citations(a.sources,'Источники связи');
      }
    }
    const documents=families.filter(f=>f.notes.length||f.sources.length).map((f,i)=>{
      const others=f.parents.filter(id=>id!==p.id&&!privateHidden(id)).map(shownName);
      const what=[f.notes.length?'Примечания':'',f.sources.length?'Источники':''].filter(Boolean).join(' · ');
      return `<button class="ar-relative" data-document="${i}"><span><small>${esc(what)}</small>
        <strong>${esc(others.join(', ')||'Семья')}</strong></span>${icon('book',16)}</button>`;
    }).join('');
    return section('Родители',group(p.parents,true))
      +section('Супруги и партнёры',p.spouses.map(id=>relative(id,spouseLabel(data,p.id,id))).join(''))
      +section('Дети',group(p.children,false))
      +section('Братья и сёстры',siblingRows)
      +section('Другие связи',associations)
      +section('Документы семьи',documents)||'<p class="ar-empty">Нет записанных связей</p>';
  }
  function pathView(){
    const {focus}=ctx.state();
    if(!stepsList.length)return '<p class="ar-empty">Связь не установлена</p>';
    const controls=stepsList.length>1?`<div class="ar-routes" role="group" aria-label="Варианты пути">${stepsList.map((r,j)=>
      `<button data-path="${j}" aria-pressed="${j===pathIndex}">${esc(r.label)}${stepsList.filter(a=>a.label===r.label).length>1?' · '+(j+1):''}</button>`).join('')}</div>`:'';
    const route=stepsList[pathIndex];
    return controls+`<div class="ar-chain">${relative(focus,'Главный человек','ar-start')}${route.steps.map(s=>relative(s.id,s.label)).join('')}</div>`;
  }
  function select(name,restore=false){
    const reader=$('ar-reader');
    if(!restore)offsets[activeTab]=reader.scrollTop;
    activeTab=name;
    for(const button of panel.querySelectorAll('[data-tab]')){
      const selected=button.dataset.tab===name;
      button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
      $('ar-'+button.dataset.tab).hidden=!selected;
    }
    reader.scrollTop=offsets[name]||0;
    ctx.highlight(name==='path'?current:null,name==='path'?pathIndex:null);
  }
  function draw(id,follow=false,back=null,bookmark=null){
    if(!follow)history=[];
    else if(!back&&current!==id)history.push({id:current,tab:activeTab,y:$('ar-reader')?.scrollTop||0,pathIndex});
    current=id;
    if(bookmark)history=bookmark.history;
    const {data,relations,hidePrivate}=ctx.state();
    const p=data.people.get(id);
    if(!p||privateHidden(id)){panel.replaceChildren();ui.classList.add('ar-private');return;}
    ui.classList.remove('ar-private');
    const families=data.families.filter(f=>f.parents.includes(id)&&(!hidePrivate||!f.private));
    stepsList=ctx.paths(id);
    pathIndex=Math.min(back?.pathIndex||0,Math.max(0,stepsList.length-1));
    activeTab=back?.tab||'chronicle';offsets={[activeTab]:back?.y||0};
    const labels=relations.labels.get(id)?.split(' / ')||[];
    const preview=ctx.marked(id);
    const life=shownLifespan(p);
    const special=[
      p.noteworthy||preview.length?`<span class="ar-status">Заслуживает внимания</span>`:'',
      p.unconfirmedRelationship?'<span class="ar-status ar-uncertain">Родство не подтверждено</span>':'',
      p.parents.some(l=>l.uncertain||!l.biological)?'<span class="ar-status ar-uncertain">Есть приёмная или спорная связь</span>':''
    ].join('');
    const tabs=[['chronicle','Хроника'],['family','Семья'],['path','Путь родства']];
    panel.innerHTML=`<div class="ar-heading">
       ${history.length?`<button class="ar-back" aria-label="Назад" data-back>${icon('back',17)} Назад</button>`:''}
       <h2>${esc(shownName(id))}</h2>
       ${p.nameVariants.map(n=>`<em>${esc(n)}</em>`).join('')}
       ${life?`<div class="ar-life">${esc(life)}</div>`:''}
       <div class="ar-kin">${labels.map((s,i)=>`<button data-degree="${i}" data-kin>${esc(s)}</button>`).join('<span> / </span>')}</div>
       ${special?`<div class="ar-statuses">${special}</div>`:''}
      </div>
      <div class="ar-tabs" role="tablist">${tabs.map(([key,title])=>`<button role="tab" id="ar-tab-${key}" data-tab="${key}" aria-controls="ar-${key}">${title}</button>`).join('')}</div>
      <div id="ar-reader" tabindex="0">
        ${[chronicle(p,families),family(p,families),pathView()].map((html,i)=>`<div id="ar-${tabs[i][0]}" role="tabpanel" aria-labelledby="ar-tab-${tabs[i][0]}">${html}</div>`).join('')}
      </div>`;
    ui.scrollTop=0;
    if(bookmark){
      offsets=bookmark.offsets;
      panel.querySelectorAll('details').forEach((el,i)=>{el.open=bookmark.sections[i]||false;});
      panel.querySelector('.ar-heading').scrollTop=bookmark.header;
    }
    select(activeTab,true);
  }
  function jump(id,back){
    if(ctx.state().data.people.has(id)&&!privateHidden(id)){
      const {graph,semantic}=ctx.state();
      if(graph.local&&!graph.has(id)){
        semantic.controller.cancel();
        graph.find(id);semantic.controller.redraw();
      }
      navigation={back};
      ctx.showDetails(id);
      navigation=null;
    }
  }
  let navigation=null;
  panel.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const {tab,go,path,jump:entry,kin,back,document:record}=button.dataset;
    if(tab)select(tab);
    else if(entry!=null||record!=null){
      if(record!=null)select('chronicle');
      const item=record==null?$('ar-event-'+entry):$('ar-archive-'+record);
      $('ar-reader').scrollTop+=item.getBoundingClientRect().top-$('ar-reader').getBoundingClientRect().top-15;
    }else if(go)jump(go);
    else if(back!=null){const prev=history.pop();if(prev)jump(prev.id,prev);}
    else if(path!=null||kin!=null){
      const index=path!=null?Number(path):ctx.degreeIndex(current,button.dataset.degree);
      pathIndex=index??0;
      $('ar-path').innerHTML=pathView();offsets.path=0;
      select('path',true);
    }
  };
  panel.onkeydown=e=>{
    if(!e.target.matches('[data-tab]')||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const tabs=[...panel.querySelectorAll('[data-tab]')];
    const next=e.key==='Home'?0:e.key==='End'?2:(tabs.indexOf(e.target)+(e.key==='ArrowRight'?1:2))%3;
    tabs[next].focus();select(tabs[next].dataset.tab);
  };
  panel.onpointerover=e=>{
    const button=e.target.closest('[data-kin],[data-path]');
    if(button)ctx.highlight(current,button.dataset.path!=null?Number(button.dataset.path):ctx.degreeGroup(current,button.dataset.degree));
  };
  const reset=()=>ctx.highlight(activeTab==='path'?current:null,activeTab==='path'?pathIndex:null);
  panel.onpointerout=e=>{if(e.target.closest('[data-kin],[data-path]'))reset();};
  function bookmark(){
    if(ui.hidden||!$('ar-reader'))return null;
    const {focus,hidePrivate,data}=ctx.state();
    return {id:current,focus,hidePrivate,data,tab:activeTab,pathIndex,history,
      offsets:{...offsets,[activeTab]:$('ar-reader').scrollTop},
      header:panel.querySelector('.ar-heading').scrollTop,
      sections:[...panel.querySelectorAll('details')].map(el=>el.open)};
  }
  return {draw:(id,position)=>draw(id,!!navigation,navigation?.back||position,position),bookmark,reset};
}


export function archiveDesign(ctx){
  const {$,esc,state,privateHidden,shownName,shownLifespan}=ctx;
  const scene=$('scene'),port=$('viewport'),details=$('details'),toggle=$('design-toggle');
  const icon=folioIcon;
  const q=selector=>document.querySelector(selector);
  let enabled=false,layer,cache=new Map(),routeCache=new Map(),markedCache=new Map();
  let active=null,knownGraph=null,selected=null,menu=null,hover=null,previousSize,oldSidebarScroll=0,classicScroll=0;
  let panActive=false;
  const measurement=document.createElement('canvas').getContext('2d');
  const ns='http://www.w3.org/2000/svg';
  const movers=[],originals=new Map();
  const measurePort=()=>({width:port.clientWidth,height:port.clientHeight});
  let readingPosition=null;
  function move(el,parent){
    const mark=document.createComment('archive');
    el.before(mark);movers.push({el,mark});parent.append(el);
  }
  function swap(el,html){
    originals.set(el,el.innerHTML);
    el.innerHTML=html;
  }
  function block(parent,html){
    parent.insertAdjacentHTML('beforeend',html);
    return parent.lastElementChild;
  }
  function menuButton(id,text,shape,bottom=false){
    return `<button class="ar-button" id="ar-${id}-button" aria-label="${text}" aria-expanded="false" aria-controls="ar-${id}">${icon(shape)}<span>${text}</span>${icon(bottom?'up':'down',14)}</button><div class="ar-popup" id="ar-${id}" hidden></div>`;
  }
  const header=block(q('.topbar'),`<div id="ar-header" hidden>
    <div id="ar-file-name">${icon('tree',20)}<span></span></div>
    <div id="ar-lookup"></div>
    <div class="ar-actions">
      <div class="ar-menu">${menuButton('view','Вид','view')}</div>
      <div class="ar-menu">${menuButton('file','Файл','file')}</div>
    </div>
  </div>`);
  const dock=block(q('.workspace'),`<div id="ar-dock" hidden>
    <div class="ar-menu">${menuButton('legend','Обозначения','legend',true)}</div>
    <div id="ar-stats"></div>
  </div>`);
  const panel=block(details,'<div id="ar-page" hidden></div>');
  const hint=block(document.body,'<div id="ar-tooltip" role="tooltip" hidden></div>');
  const shade=block(details,'<div id="ar-footer" hidden></div>');
  const bio=archiveBio(ctx);
  function closeMenu(){
    if(!menu)return;
    $('ar-'+menu).hidden=true;
    $('ar-'+menu+'-button').setAttribute('aria-expanded','false');
    menu=null;
  }
  function closeResults(){$('search-results').hidden=true;}
  for(const name of ['file','view','legend']){
    $('ar-'+name+'-button').onclick=()=>{
      const open=menu!==name;
      closeMenu();closeResults();
      if(open){
        menu=name;
        $('ar-'+name).hidden=false;
        $('ar-'+name+'-button').setAttribute('aria-expanded','true');
      }
    };
  }
  $('ar-view').onclick=e=>{
    const button=e.target.closest('.filter-option')?.querySelector('button');
    if(button&&!button.disabled&&!e.target.closest('button'))button.click();
    if(e.target.closest('#collapse-all'))closeMenu();
  };
  $('ar-file').onclick=e=>{if(e.target.closest('button'))closeMenu();};
  function outside(e){
    if(!e.target.closest('.ar-menu'))closeMenu();
    if(!e.target.closest('#ar-lookup'))closeResults();
  }
  function escapeMenu(e){
    if(e.key!=='Escape')return;
    if(menu){const name=menu;closeMenu();$('ar-'+name+'-button').focus();}
    else if(!$('search-results').hidden){closeResults();$('search').focus();}
    else return;
    e.stopPropagation();
  }
  function searchKey(e){
    const results=$('search-results');
    if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
    const match=[...results.querySelectorAll('button')];
    if(!match.length||results.hidden)return;
    e.preventDefault();
    let i=match.indexOf(e.target);
    if(i===0&&e.key==='ArrowUp')$('search').focus();
    else match[i<0?0:(i+(e.key==='ArrowUp'?-1:1))%match.length].focus();
  }
  $('ar-lookup').addEventListener('keydown',searchKey);
  $('ar-lookup').addEventListener('focusin',e=>{closeMenu();if(e.target===$('search')&&e.target.value.trim())$('search').oninput();});
  $('ar-lookup').addEventListener('click',e=>{if(e.target===$('search')&&e.target.value.trim())$('search').oninput();});
  function mount(){
    oldSidebarScroll=q('.sidebar').scrollTop;
    classicScroll=details.scrollTop;
    header.hidden=dock.hidden=panel.hidden=shade.hidden=false;
    move(q('.search-wrap'),$('ar-lookup'));move($('search-results'),$('ar-lookup'));
    move(q('.filter-box'),$('ar-view'));
    move(q('.source-box'),$('ar-file'));move($('upload'),$('ar-file'));move($('export'),$('ar-file'));
    move(q('.legend'),$('ar-legend'));
    move($('focus-person'),$('ar-header'));$('ar-header').insertBefore($('focus-person'),q('.ar-actions'));
    move($('visible-count'),$('ar-stats'));move(q('.stats'),$('ar-stats'));
    move($('family-actions'),shade);move($('select-person'),shade);
    swap(q('.brand-mark'),folioMark);
    swap(q('.search-wrap span'),icon('search',19));
    swap($('upload'),icon('upload')+'Загрузить GEDCOM');
    swap($('export'),icon('download')+'Сохранить древо в SVG');
    for(const [id,key] of [['zoom-in','plus'],['zoom-out','minus'],['fit','fit'],['center','center'],['close-details','close']]){
      swap($(id),icon(key,id==='close-details'?20:18));
    }
    $('focus-person').title='Сведения о главном человеке';
    $('focus-person').setAttribute('aria-label','Сведения о главном человеке');
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',escapeMenu,true);
    document.addEventListener('focusin',outside,true);
  }
  function unmount(){
    closeMenu();
    document.removeEventListener('pointerdown',outside,true);
    document.removeEventListener('keydown',escapeMenu,true);
    document.removeEventListener('focusin',outside,true);
    for(const {el,mark} of movers)mark.replaceWith(el);
    movers.length=0;
    for(const [el,html] of originals)el.innerHTML=html;
    originals.clear();
    header.hidden=dock.hidden=panel.hidden=shade.hidden=hint.hidden=true;
    panel.replaceChildren();
    $('focus-person').removeAttribute('title');
    $('focus-person').removeAttribute('aria-label');
    details.classList.remove('ar-left','ar-private');
    q('.sidebar').scrollTop=oldSidebarScroll;
    details.scrollTop=classicScroll;
    clearHighlight();scene.removeAttribute('data-zoom');
    scene.removeAttribute('data-side-zoom');
    scene.style.removeProperty('--ar-weight');
    scene.style.removeProperty('--ar-thread');
    scene.style.removeProperty('--ar-bold');
    scene.style.removeProperty('--ar-dash');
    scene.style.removeProperty('--ar-gap');
    document.body.classList.remove('ar-reading','ar-left');
    port.style.removeProperty('--ar-k');
  }

  function index(){
    const {graph,data,hidePrivate,filename}=state();
    knownGraph=graph;
    layer=new Map();
    for(const f of data.families)for(const id of f.parents){
      if(hidePrivate&&f.private)continue;
      if(!layer.has(id))layer.set(id,[]);
      layer.get(id).push(f);
    }
    cache.clear();routeCache.clear();markedCache.clear();
    if(enabled){
      q('#ar-file-name span').textContent=filename;
      $('ar-file-name').title=filename;
    }
  }
  ctx.marked=id=>{
    if(!markedCache.has(id)){
      const {data,hidePrivate}=state();
      const p=data.people.get(id);
      const list=[...p.events,...(layer.get(id)||[]).flatMap(f=>f.events)]
        .filter(e=>e.noteworthy&&(!hidePrivate||!e.private)).sort((a,b)=>archiveDateKey(a.date)-archiveDateKey(b.date));
      markedCache.set(id,list);
    }
    return markedCache.get(id);
  };
  ctx.paths=id=>{
    const {data,focus,sets,relations}=state();
    if(!routeCache.has(id))routeCache.set(id,archivePaths(data,sets,relations,focus,id,key=>!privateHidden(key)));
    return routeCache.get(id);
  };
  ctx.degreeGroup=(id,i)=>{
    const part=state().relations.labels.get(id)?.split(' / ')[i];
    return ctx.paths(id).some(p=>p.label===part)?part:null;
  };
  ctx.degreeIndex=(id,i)=>{
    const part=state().relations.labels.get(id)?.split(' / ')[i];
    const found=ctx.paths(id).findIndex(p=>p.label===part);
    return found<0?null:found;
  };
  function card(n){
    if(knownGraph!==state().graph)index();
    // Geometry belongs to the outer group. Only the typography is cached.
    if(!cache.has(n))cache.set(n,archiveCard(n,ctx,measurement));
    return cache.get(n).replace(/transform="translate\([^"]*\)"/,`transform="translate(${n.x} ${n.y})"`);
  }
  function repaintCards(){
    const {graph}=state();
    for(const root of scene.querySelectorAll('.person-card')){
      const n=graph.nodes.get(root.dataset.id);
      if(!n)continue;
      const tmp=document.createElementNS(ns,'g');
      tmp.innerHTML=enabled?card(n):ctx.classicCard(n);
      const content=tmp.firstElementChild;
      if(graph.local&&!enabled)content.querySelector(':scope > title')?.remove();
      const badges=[...root.querySelectorAll(':scope > .person-badge')];
      root.setAttribute('class',content.getAttribute('class'));
      root.setAttribute('aria-label',content.getAttribute('aria-label'));
      root.replaceChildren(...content.childNodes,...badges);
    }
  }
  // Existing routes are annotated with their own real family/association
  // and child. This avoids illuminating every sibling of a person in a path.
  function trackEdges(records){
    scene.querySelectorAll('.relationship-line').forEach((el,i)=>{
      const {owner,endPerson}=records[i];
      el._connection={owner,endPerson};
    });
  }
  function clearHighlight(){
    active=null;
    scene.classList.remove('ar-tracing');
    for(const el of scene.querySelectorAll('.ar-trace'))el.classList.remove('ar-trace');
  }
  function paintTrace(el){
    if(!active)return;
    const {owner,endPerson}=el._connection||{};
    const people=active.edges.get(owner);
    const on=el.dataset.id?active.ids.has(el.dataset.id):people&&(!endPerson||people.has(endPerson));
    el.classList.toggle('ar-trace',!!on);
  }
  function highlight(id,number=null){
    if(!enabled)return;
    if(!id){if(active)clearHighlight();return;}
    if(active?.id===id&&active.number===number)return;
    const {data,focus}=state();
    const routes=ctx.paths(id);
    if(!routes.length||id===focus){clearHighlight();return;}
    const ids=new Set([focus]),edges=new Map();
    const connect=(owner,a,b)=>{
      if(!edges.has(owner))edges.set(owner,new Set());
      edges.get(owner).add(a);edges.get(owner).add(b);
    };
    const subset=typeof number==='string'?routes.filter(p=>p.label===number):
      routes[number]?[routes[number]]:routes;
    for(const path of subset){
      let a=focus;
      for(const {id:b} of path.steps){
        ids.add(b);
        const first=data.people.get(a),second=data.people.get(b);
        for(const link of [...first.parents,...first.children]){
          if(link.child===b||link.parent===b){
            connect('family:'+link.family,a,b);connect(link.family,a,b);
          }
        }
        if(first.spouses.includes(b))for(const family of layer.get(a)||[])if(family.parents.includes(b)){
          connect('family:'+family.id,a,b);connect(family.id,a,b);
        }
        for(const [p,other] of [[first,b],[second,a]])for(const entry of p.associations)if(entry.id===other){
          connect('association:'+associationKey(p.id,entry,data),a,b);
          connect('association-'+p.id+'|'+other+'|'+associationLabel(entry.relation,data.people.get(other).sex),a,b);
        }
        a=b;
      }
    }
    active={id,number,ids,edges};
    scene.classList.add('ar-tracing');
    for(const el of scene.querySelectorAll('.person-card,.relationship-line'))paintTrace(el);
  }
  ctx.highlight=highlight;
  function paintSelection(){
    const open=enabled&&!details.hidden;
    const {opened}=state();
    selected=open?opened:null;
    document.body.classList.toggle('ar-reading',open);
    for(const el of scene.querySelectorAll('.person-card'))el.classList.toggle('ar-open',el.dataset.id===selected);
    if(!open){clearHighlight();if(panActive){panActive=false;ctx.cancelPan();}}
  }
  const observer=new MutationObserver(records=>{
    if(!enabled)return;
    for(const r of records){
      if(r.target===details){paintSelection();continue;}
      for(const el of r.addedNodes)if(el.nodeType===1){
        if(el.matches('.person-card')){
          el.classList.toggle('ar-open',el.dataset.id===selected);paintTrace(el);
        }else if(active&&el.matches('.relationship-line'))paintTrace(el);
      }
    }
  });
  function listen(){
    observer.observe(details,{attributes:true,attributeFilter:['hidden']});
    observer.observe(scene,{childList:true,subtree:true});
  }
  function resetHover(){
    hover=null;hint.hidden=true;
    if(active){if(details.hidden)clearHighlight();else bio.reset();}
  }
  function preview(e,target){
    if(!enabled||e.pointerType==='touch'||e.buttons)return;
    const el=target?.closest('.person-card');
    if(!el)return resetHover();
    const id=el.dataset.id,{graph,data,camera,relations}=state(),n=graph.nodes.get(id);
    if(!n||privateHidden(id))return resetHover();
    const dot=!!target.closest('.ar-gold'),degree=target.closest('[data-degree]')?.dataset.degree;
    const small=camera.k*(n.direct?18:15)<13;
    if(!hover||hover.el!==el||hover.dot!==dot||hover.small!==small||hover.degree!==degree){
      hover={el,dot,small,degree};
      highlight(id,degree==null?null:ctx.degreeGroup(id,degree));
      const p=data.people.get(id);
      const entries=dot?ctx.marked(id):[];
      const title=`<strong>${esc(shownName(id))}</strong>`;
      if(dot){
        hint.innerHTML=title+(entries.length?entries.slice(0,3).map(item=>`<div class="ar-teaser">
          <b>${esc([dateRu(item.date),item.type||EVENT_LABELS[item.tag]||item.tag].filter(Boolean).join(' · '))}</b>
          <p>${esc(item.value||item.notes[0]||archivePlace(item.place))}</p></div>`).join('')+(entries.length>3?`<small>Ещё ${entries.length-3}</small>`:''):'<small>Заслуживает внимания</small>');
      }else if(small){
        hint.innerHTML=title+`<small>${esc(shownLifespan(p))}</small>${esc(relations.labels.get(id))}`
          +(graph.local?`<small>Скрытых связей · ${graph.hidden(id).length}</small>`:'');
      }
      hint.hidden=!dot&&!small;
      if(!hint.hidden){
        hover.w=hint.offsetWidth;hover.h=hint.offsetHeight;
        hover.area=canvasArea();hover.origin=port.getBoundingClientRect();
      }
    }
    if(!hint.hidden){
      const {area,origin,w,h}=hover;
      const x=origin.left+area.x,y=origin.top;
      const place=(point,size,lo,hi)=>{
        const proposed=point+18+size>hi?point-18-size:point+18;
        return Math.max(lo,Math.min(hi-size,proposed));
      };
      hint.style.left=place(e.clientX,w,x+9,x+area.width-9)+'px';
      hint.style.top=place(e.clientY,h,h+18<area.height?y+9:9,
        h+18<area.height?y+area.height-9:innerHeight-9)+'px';
    }
  }
  port.addEventListener('pointermove',e=>{if(enabled)preview(e,e.target);});
  port.addEventListener('pointerleave',()=>{if(enabled)resetHover();});
  port.addEventListener('pointerdown',()=>{if(enabled){resetHover();panActive=false;}});
  port.addEventListener('wheel',()=>{
    if(!enabled)return;
    if(panActive){panActive=false;ctx.cancelPan();}
    if(hover)resetHover();
  },{passive:true});


  // Changes of detail are purely visual and never feed into the layout.
  function zoom(k){
    const tier=s=>s<4.4?'map':s<9.3?'name':s<11.6?'dates':s<13?'alt':'all';
    const main=tier(k*18),side=tier(k*15);
    if(scene.dataset.zoom!==main)scene.dataset.zoom=main;
    if(scene.dataset.sideZoom!==side)scene.dataset.sideZoom=side;
    const weight=k<.075?.72:k<.15?.78:k<.29?.87:k<.52?.98:k<.8?1.12:1.45;
    if(scene.style.getPropertyValue('--ar-weight')!==String(weight)){
      scene.style.setProperty('--ar-weight',weight);
      scene.style.setProperty('--ar-thread',Math.max(.61,weight*.8));
      scene.style.setProperty('--ar-bold',Math.max(1.35,weight*1.72));
      scene.style.setProperty('--ar-dash',weight<.85?'3 2.8':weight<1.4?'5 4':'7 5');
      scene.style.setProperty('--ar-gap',weight<.85?'1.2 2':'2 4');
    }
  }
  // The pane floats over the canvas. Only explicit navigation and the
  // minimum pan needed to read a card use the unobstructed rectangle.
  function canvasArea(){
    const portRect=port.getBoundingClientRect();
    let x=0,width=portRect.width,height=portRect.height;
    if(enabled&&!details.hidden){
      const pane=details.getBoundingClientRect();
      if(pane.width>=portRect.width-1)height=pane.top-portRect.top;
      else if(details.classList.contains('ar-left')){
        x=pane.right-portRect.left;
        width-=x;
      }else width=pane.left-portRect.left;
      const controls=q('.zoom-controls').getBoundingClientRect();
      if(controls.height)height=Math.min(height,controls.top-portRect.top);
    }
    return {x,width,height};
  }
  function keepVisible(id,pan){
    const {graph,camera}=state(),n=graph.nodes.get(id)||(graph.local&&graph.has(id)?graph.all.get(id):null);
    const r=port.getBoundingClientRect();
    const mobile=matchMedia('(max-width: 760px) and (min-height: 531px)').matches;
    const x=n?camera.x+(graph.local&&n.goal!=null?n.goal-n.w/2:n.x)*camera.k:0;
    const y=n?camera.y+n.y*camera.k:0;
    const w=n?n.w*camera.k:0,h=n?n.h*camera.k:0;
    const occupied=details.getBoundingClientRect();
    const left=!!n&&!mobile&&x+w>r.width-occupied.width-28&&x+w/2>r.width/2;
    details.classList.toggle('ar-left',left);
    document.body.classList.toggle('ar-left',left);
    if(!pan||!n)return;
    const area=canvasArea();
    const l=area.x+16,right=area.x+area.width-16,top=12,bottom=area.height-12;
    const offset=(v,s,lo,hi)=>s>hi-lo?(hi+lo-s)/2-v:Math.min(hi-s,Math.max(lo,v))-v;
    const dx=offset(x,w,l,right),dy=offset(y,h,top,bottom);
    if(Math.abs(dx)+Math.abs(dy)>.5){panActive=true;ctx.pan(dx,dy,()=>{panActive=false;});}
  }
  function open(id,pan=true,position=null){
    resetHover();closeMenu();closeResults();
    bio.draw(id,position);paintSelection();keepVisible(id,pan);
  }
  function refresh(){
    if(!enabled){readingPosition=null;return;}
    if(knownGraph!==state().graph)index();
    resetHover();clearHighlight();
    if(!details.hidden&&state().opened)open(state().opened,false);
    else paintSelection();
  }
  function toggleDesign(){
    const before=measurePort(),{opened}=state();
    ctx.clearHint();
    if(panActive){panActive=false;ctx.cancelPan();}
    if(enabled)resetHover();
    enabled=!enabled;
    toggle.setAttribute('aria-checked',String(enabled));
    if(enabled){
      previousSize=before;
      mount();document.body.classList.add('archive-design');
      index();
    }else{
      readingPosition=bio.bookmark();
      observer.disconnect();
      document.body.classList.remove('archive-design');
      unmount();
    }
    repaintCards();
    const after=measurePort();
    ctx.resize(before,after);
    if(enabled){
      listen();
      const same=readingPosition&&readingPosition.id===opened&&readingPosition.data===state().data&&
        readingPosition.focus===state().focus&&readingPosition.hidePrivate===state().hidePrivate;
      if(!details.hidden&&opened)open(opened,false,same?readingPosition:null);
      else paintSelection();
      readingPosition=null;
    }else{
      knownGraph=null;selected=null;layer=null;
      cache.clear();routeCache.clear();markedCache.clear();
    }
  }
  toggle.onclick=toggleDesign;
  return {
    get enabled(){return enabled;},
    open,card,trackEdges,refresh,zoom,canvasArea,
    reframe(dx,dy){
      resetHover();
      previousSize.width+=dx;previousSize.height+=dy;
      if(!details.hidden&&selected)keepVisible(selected,true);
    },
    savedCamera(camera){
      if(!enabled)return camera;
      const size=measurePort();
      return {...camera,x:camera.x+(previousSize.width-size.width)/2,y:camera.y+(previousSize.height-size.height)/2};
    },
    exportScene(getMarkup){
      if(!enabled)return getMarkup();
      // The exported SVG has its own style and always includes the full text.
      const copy=document.createElementNS(ns,'g');
      copy.innerHTML=getMarkup();
      for(const el of copy.querySelectorAll('.ar-outline,.person-badge'))el.remove();
      for(const el of copy.querySelectorAll('.ar-open,.ar-trace'))el.classList.remove('ar-open','ar-trace');
      return copy.innerHTML;
    }
  };
}

