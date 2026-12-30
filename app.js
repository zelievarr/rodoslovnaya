import {savedGedcom,readView,saveView} from './storage.js?v=04a44ecce2d9';
import {parseGedcom,lifespan,relatives,relationships,privacyVisible} from './genealogy.js?v=atlas-1';
import {fullLayout} from './full.js?v=descent-1';
import {localLayout} from './local.js?v=descent-1';
import {treeScene} from './scene.js?v=descent-1';
import {cameraController,bindCanvas} from './camera.js?v=atlas-1';
import {archiveUI} from './archive.js?v=atlas-1';
import {demo} from './demo.js?v=fe30088a95e8';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const port=$('viewport'),scene=$('scene');
const safe=new URLSearchParams(location.search).has('safe');
const settings=safe?null:readView();
let mode=settings?.mode==='full'?'full':'interactive';
let hidePrivate=!!settings?.hidePrivate,showGodparents=!!settings?.showGodparents;
let data,focus,sets,relations,eligible,opened,filename,fileKey,sourceText;
let graph,renderer,graphs={},views={},savedBranches;
let trial=false,alternate={},referenceViews={},referenceBranches;
let animation,finishRedraw,saveTimer,toastTimer,ready=false;

const measure=document.createElement('canvas').getContext('2d');
function wrap(text,width,font){measure.font=font;const lines=[];let line='';for(const word of String(text).split(/\s+/)){if(measure.measureText(word).width>width){if(line){lines.push(line);line='';}let part='';for(const c of word){if(measure.measureText(part+c).width>width){lines.push(part);part='';}part+=c;}line=part;}else if(measure.measureText(line+(line?' ':'')+word).width>width){lines.push(line);line=word;}else line+=(line?' ':'')+word;}if(line)lines.push(line);return lines;}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5500);}
const privateHidden=id=>hidePrivate&&data.people.get(id)?.private;
const shownName=id=>privateHidden(id)?'Личные данные скрыты':data.people.get(id)?.name||'Имя не указано';
const shownLifespan=p=>privateHidden(p.id)?'':lifespan(p);
const eventPhase=e=>({BIRT:0,CHR:1,BAPM:1,MARR:50,_MARR:50,_CIVIL:50,_COHAB:50,_PRS:50,DIV:70,DEAT:90,BURI:100}[e.tag]??40);
function rawText(n,level=0){return `${level} ${n.id?n.id+' ':''}${n.tag} ${n.value}\n`+n.children.map(c=>rawText(c,level+1)).join('');}
// Use a unique match for the GEDCOM submitter when available. Keep the
// existing first-record fallback and give saved focus precedence on reload.
function defaultPerson(data,text){
 const name=text.match(/^0\s+@\S+@\s+SUBM\s*[\r\n]+1\s+NAME\s+([^\r\n]+)/m)?.[1];
 if(name){
  const key=s=>s.toLocaleLowerCase('ru').replaceAll('/','').trim().split(/\s+/).sort().join(' ');
  const submitter=key(name);
  const matches=[...data.people.values()].filter(p=>!p.private&&key(p.baseName)===submitter);
  if(matches.length===1)return matches[0].id;
 }
 return data.people.keys().next().value;
}
function measureCard(n){
  const p=data.people.get(n.id),hidden=privateHidden(n.id);
  n.privacyHidden=hidden;
  const count=(text,size,family='Arial',margin=34)=>wrap(text,n.w-margin,`${size}px ${family}`).length;
  const names=count(shownName(n.id),n.direct?17:14,'Georgia');
  const variants=hidden?0:p.nameVariants.reduce((sum,text)=>sum+count(text,n.direct?12:11),0);
  const dates=count(shownLifespan(p),n.direct?12:11);
  const label=hidden?'ЛИЧНАЯ ЗАПИСЬ':n.id===focus?'ВЫБРАННЫЙ ЧЕЛОВЕК':relations.labels.get(n.id);
  const lines=count(label,n.id===focus?9:11,'Arial',28);
  n.h=Math.max(n.h,52+names*(n.direct?22:19)+(variants?4+variants*15:0)+dates*16+lines*14);
}

const camera=cameraController(paint);
const archive=archiveUI({
  $,esc,shownName,shownLifespan,privateHidden,rawText,eventPhase,showDetails,
  state:()=>({data,focus,sets,relations,graph,hidePrivate,opened,camera:camera.view,filename}),
  pan(dx,dy,done){
    const {x,y,k}=camera.view;
    camera.visit({x:x+dx,y:y+dy,k},270,done);
  },
  cancelPan:camera.cancel
});

// File identities belong to imports, not filenames. A second file with
// the same name or repeating GEDCOM numbers never inherits the first tree.
function remember(){
  if(!ready)return;
  clearTimeout(saveTimer);
  views[mode]=camera.view;
  let branches=graphs.interactive?.snapshot()??savedBranches;
  if(trial&&graphs.interactive){
    branches=alternate.interactive?.snapshot()??referenceBranches??{...branches,positions:null};
  }
  // The comparison switch lasts for this page only. Never restore trial
  // coordinates into the normal layout on a later visit.
  const savedViews=trial?{...referenceViews}:views;
  if(trial)for(const key of Object.keys(graphs)){
    if(!views[key])continue;
    const anchor=viewAnchor(graphs[key],views[key]);
    savedViews[key]=alternate[key]?atAnchor(alternate[key],anchor):anchor;
  }
  saveView({mode,focus,hidePrivate,showGodparents,fileKey,filename,views:savedViews,branches});
}
function queueSave(){
  clearTimeout(saveTimer);
  if(ready)saveTimer=setTimeout(remember,190);
}
window.addEventListener('pagehide',remember);
document.addEventListener('visibilitychange',()=>{if(document.hidden)remember();});

function load(text,name,key,initial=false){
  const parsed=parseGedcom(text,{hidePrivate});
  const sample=key==='demo';
  const restore=initial&&settings&&(settings.fileKey?settings.fileKey===key:!sample&&settings.filename===name);
  ready=false;
  clearTimeout(saveTimer);
  camera.cancel();
  cancelAnimationFrame(animation);
  closeDetails();clearSearch();
  data=parsed;filename=name;sourceText=text;fileKey=key;
  focus=restore&&data.people.has(settings.focus)?settings.focus:sample?'@I13@':defaultPerson(data,text);
  views=restore&&settings.fileKey?{...settings.views}:{};
  savedBranches=restore&&settings.fileKey?settings.branches:null;
  $('filename').textContent=name;
  $('source-description').textContent=sample?'Вымышленные данные':`${data.people.size} людей · ${data.families.length} семей · на вашем устройстве`;
  calculate();
  ready=initial&&!safe;
  if(ready)remember();
  if(data.warnings.length)toast(`Файл открыт. Замечаний к данным — ${data.warnings.length}. Они доступны в сведениях о человеке.`);
}
function calculate(){
  sets=relatives(data,focus);
  relations=relationships(data,focus,sets);
  eligible=hidePrivate?privacyVisible(data,data.people.keys(),focus):new Set(data.people.keys());
  graphs={};alternate={};referenceViews={};referenceBranches=null;
  render();
}

// Preserve the screen point of the nearest actual card, even when the
// details panel reduces the available canvas or the view is between rows.
function viewAnchor(from,view){
  if(view.id)return view;
  const r=archive.canvasArea(),{x,y,k}=view;
  let best=Infinity,anchor;
  for(const n of from.nodes.values()){
    const sx=x+(n.x+n.w/2)*k,sy=y+(n.y+n.h/2)*k;
    const visible=sx+n.w*k/2>=r.x&&sx-n.w*k/2<=r.x+r.width&&sy+n.h*k/2>=0&&sy-n.h*k/2<=r.height;
    const d=(sx-r.x-r.width/2)**2+(sy-r.height/2)**2+(visible?0:1e12);
    if(d<best){best=d;anchor={...view,id:n.id,sx,sy};}
  }
  return anchor||view;
}
function atAnchor(to,view){
  const n=to.nodes.get(view.id);
  if(!n)return {x:view.x,y:view.y,k:view.k};
  return {x:view.sx-(n.x+n.w/2)*view.k,y:view.sy-(n.y+n.h/2)*view.k,k:view.k};
}
function render(compare=false){
  const local=mode==='interactive';
  if(!graphs[mode]){
    const options={hidePrivate,showGodparents,measureCard,shownName,privateHidden,trial};
    const layout=local?localLayout:fullLayout;
    graphs[mode]=layout(data,eligible,sets,options);
    if(local&&savedBranches){
      graphs[mode].restore(trial?{...savedBranches,positions:null}:savedBranches,true);
      savedBranches=null;
    }
  }
  graph=graphs[mode];
  if(opened&&(!eligible.has(opened)||privateHidden(opened)||(local&&!graph.has(opened))))closeDetails();
  for(const input of document.querySelectorAll('input[name=mode]'))input.checked=input.value===mode;
  $('godparents-option').hidden=!local;
  $('godparents-toggle').setAttribute('aria-checked',String(showGodparents));
  $('privacy-toggle').setAttribute('aria-checked',String(hidePrivate));
  $('layout-toggle').setAttribute('aria-checked',String(trial));
  $('collapse-all').hidden=!local;
  $('count-direct').textContent=[...sets.direct].filter(id=>eligible.has(id)).length;
  const name=shownName(focus),life=shownLifespan(data.people.get(focus));
  $('focus-person').innerHTML=`<span class="avatar">${esc(name[0])}</span><span><strong>${esc(name)}</strong><small>${esc(life||(privateHidden(focus)?'Запись скрыта':'Даты не указаны'))}</small></span>`;
  renderer=treeScene(scene,graph,archive.card,esc,trial);
  const view=views[mode]?.id?atAnchor(graph,views[mode]):views[mode];
  if(view&&['x','y','k'].every(key=>Number.isFinite(view[key]))&&view.k>=.002&&view.k<=3)camera.set(view);
  else fit();
  archive.refresh();
  updateActions();
  if(compare&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    scene.animate?.([{opacity:.62},{opacity:1}],{duration:140,easing:'ease-out'});
  }
}
function paint(view){
  if(!renderer)return;
  scene.setAttribute('transform',`translate(${view.x} ${view.y}) scale(${view.k})`);
  const percent=Number((view.k*100).toFixed(view.k<.01?1:0))+'%';
  if($('zoom-value').textContent!==percent)$('zoom-value').textContent=percent;
  archive.zoom(view.k);
  renderer.draw(view,port.clientWidth,port.clientHeight);
  queueSave();
}
function zoom(factor){
  const r=archive.canvasArea();
  archive.resetHover();
  camera.input(factor,r.x+r.width/2,r.height/2);
}
function fit(){
  const r=archive.canvasArea(),b=graph.bounds;
  const k=Math.max(.002,Math.min(1.1,(r.width-44)/b.w,(r.height-90)/b.h));
  camera.set({k,x:r.x+r.width/2-(b.x+b.w/2)*k,y:(r.height-46)/2-(b.y+b.h/2)*k});
}
function centred(n,k){
  const r=archive.canvasArea();
  return {x:r.x+r.width/2-(n.x+n.w/2)*k,y:r.height/2-(n.y+n.h/2)*k,k};
}
function updateActions(){
  const count=`Показано ${graph.nodes.size} из ${eligible.size}`;
  if($('visible-count').textContent!==count)$('visible-count').textContent=count;
  $('collapse-all').disabled=!graph.local||!graph.changed();
  if(!opened)return;
  if(graph.local&&!graph.has(opened)){closeDetails();return;}
  const show=graph.local&&graph.nodes.has(opened);
  $('less-family').hidden=!show||!graph.expanded(opened);
  $('more-family').hidden=!show||!graph.canExpand(opened);
  $('family-actions').hidden=$('less-family').hidden&&$('more-family').hidden;
}
function drawBranches(){
  renderer.draw(camera.view,port.clientWidth,port.clientHeight);
  updateActions();
}
function settle(){
  cancelAnimationFrame(animation);
  if(graph.local&&graph.busy()){
    graph.finish();
    (finishRedraw||drawBranches)();
  }
  finishRedraw=null;
}
// Only explicit branch operations schedule layout work.
function changeBranches(change,pinId){
  if(!graph.local)return;
  camera.cancel();
  archive.resetHover();
  settle();
  delete alternate.interactive;
  referenceBranches=null;
  // Keep the clicked point on screen while the last gap closes. Let the
  // layout recover exact original coordinates, even if the pin had moved.
  const pin=trial&&graph.nodes.get(pinId);
  let px=pin?.cx,py=pin?.y;
  const redraw=()=>{
    if(pin&&pin.ready&&(pin.cx!==px||pin.y!==py)){
      const {x,y,k}=camera.view;
      camera.set({x:x+(px-pin.cx)*k,y:y+(py-pin.y)*k,k});
      px=pin.cx;py=pin.y;
      updateActions();
    }else drawBranches();
  };
  finishRedraw=redraw;
  change();
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)graph.finish();
  redraw();
  const step=now=>{
    const busy=graph.tick(now);
    redraw();
    if(busy)animation=requestAnimationFrame(step);
    else{finishRedraw=null;queueSave();}
  };
  if(graph.busy())animation=requestAnimationFrame(step);
  queueSave();
}
function familyAction(action,id){
  changeBranches(()=>action==='more'?graph.next(id):graph.collapse(id),action==='less'?id:null);
}
function clearSearch(){
  $('search').value='';
  $('search-results').replaceChildren();
  $('search-results').hidden=true;
}
function closeDetails(){
  opened=null;
  $('details').hidden=true;
  $('ar-page').replaceChildren();
  document.body.classList.remove('ar-left','ar-reading');
}
function locate(id){
  if(!eligible.has(id)||privateHidden(id))return;
  settle();
  if(graph.local&&!graph.has(id)){
    delete alternate.interactive;
    referenceBranches=null;
    graph.find(id);graph.finish();
    drawBranches();queueSave();
  }
  return graph.nodes.get(id);
}
function navigateTo(id){
  const node=locate(id);
  if(!node)return;
  clearSearch();
  camera.visit(centred(node,1.35),560);
}
function showDetails(id){
  if(privateHidden(id)){toast('Личные данные скрыты');return;}
  if(!locate(id))return;
  opened=id;
  $('details').hidden=false;
  $('select-person').disabled=focus===id;
  $('select-person').textContent=focus===id?'Главный человек':'Выбрать главным человеком';
  updateActions();
  archive.open(id);
}
function setFocus(id){
  if(!id||privateHidden(id)||focus===id)return;
  settle();
  closeDetails();clearSearch();
  focus=id;
  views={};savedBranches=null;
  calculate();remember();
}
function activate(target){
  const card=target.closest('[data-id]');
  if(!card)return;
  const action=target.closest('[data-family]')?.dataset.family;
  if(graph.local&&action)familyAction(action,card.dataset.id);
  else showDetails(card.dataset.id);
}

$('layout-toggle').onclick=()=>{
  settle();camera.cancel();archive.resetHover();
  views[mode]=camera.view;
  if(!trial){
    referenceViews={...views};
    referenceBranches=savedBranches;
  }
  for(const key of Object.keys(graphs)){
    if(views[key])views[key]=viewAnchor(graphs[key],views[key]);
  }
  if(graphs.interactive&&!alternate.interactive){
    savedBranches=trial&&referenceBranches?referenceBranches:{...graphs.interactive.snapshot(),positions:null};
  }
  [graphs,alternate]=[alternate,graphs];
  trial=!trial;
  render(true);remember();
};
for(const input of document.querySelectorAll('input[name=mode]'))input.onchange=()=>{
  if(!input.checked||input.value===mode)return;
  settle();camera.cancel();
  views[mode]=camera.view;
  mode=input.value;
  render();remember();
};
$('privacy-toggle').onclick=()=>{
  settle();camera.cancel();
  const filtered=parseGedcom(sourceText,{hidePrivate:!hidePrivate});
  views[mode]=camera.view;
  savedBranches=graphs.interactive?.snapshot()??savedBranches;
  if(trial&&savedBranches)savedBranches={...savedBranches,positions:null};
  hidePrivate=!hidePrivate;
  data=filtered;
  clearSearch();
  calculate();remember();
};
$('godparents-toggle').onclick=()=>{
  changeBranches(()=>{
    showGodparents=!showGodparents;
    $('godparents-toggle').setAttribute('aria-checked',String(showGodparents));
    graph.setGodparents(showGodparents);
  });
};
$('focus-person').onclick=()=>showDetails(focus);
$('close-details').onclick=closeDetails;
$('select-person').onclick=()=>setFocus(opened);
$('more-family').onclick=()=>familyAction('more',opened);
$('less-family').onclick=()=>familyAction('less',opened);
$('collapse-all').onclick=()=>familyAction('less',null);
$('zoom-in').onclick=()=>zoom(1.25);
$('zoom-out').onclick=()=>zoom(.8);
$('fit').onclick=fit;
$('center').onclick=()=>camera.set(centred(graph.nodes.get(focus),1));
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDetails();});
bindCanvas(port,camera,{activate,zoom,fit});

let previousViewport;
new ResizeObserver(([entry])=>{
  const {width,height}=entry.contentRect;
  if(previousViewport&&graph){
    const dx=(width-previousViewport.width)/2,dy=(height-previousViewport.height)/2;
    if(Math.abs(dx)+Math.abs(dy)>.25){
      const resized=v=>({...v,x:v.x+dx,y:v.y+dy,...(v.id?{sx:v.sx+dx,sy:v.sy+dy}:{})});
      for(const key in views)views[key]=resized(views[key]);
      camera.set(resized(camera.view));
      archive.reframe();
    }
  }
  previousViewport={width,height};
}).observe(port);

function decodeGedcom(bytes){
  if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes);
  if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes);
  const legacy=new TextDecoder('windows-1251');
  const head=legacy.decode(bytes.slice(0,5000));
  if(/1 CHAR (ANSEL|MACINTOSH)/i.test(head))throw new Error('Этот файл использует старую кодировку. Экспортируйте GEDCOM в UTF-8 и загрузите его снова, чтобы сохранить все буквы имён.');
  if(/1 CHAR (ANSI|WINDOWS-1251|CP1251)/i.test(head))return legacy.decode(bytes);
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{return legacy.decode(bytes);}
}
async function importFile(file){
  const button=$('upload'),old=button.innerHTML;
  if(!file||button.disabled)return;
  button.disabled=true;
  button.textContent='Читаем файл…';
  try{
    const text=decodeGedcom(new Uint8Array(await file.arrayBuffer()));
    const key=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    load(text,file.name,key);
    try{
      await savedGedcom('write',{text,name:file.name,key});
      ready=true;remember();
    }catch{
      toast('Древо открыто, но браузер не разрешил сохранить файл. После перезагрузки потребуется загрузить его снова.');
      return;
    }
    toast(`Открыто ${data.people.size} людей. Файл сохранён на устройстве.${data.warnings.length?' Есть замечания к данным.':''}`);
  }catch(error){
    $('import-error').textContent=error.message;
    $('import-dialog').showModal();
  }finally{
    button.disabled=false;button.innerHTML=old;$('file').value='';
  }
}
$('upload').onclick=()=>$('file').click();
$('dismiss-error').onclick=()=>$('import-dialog').close();
$('file').onchange=e=>importFile(e.target.files[0]);
let dragDepth=0;
document.addEventListener('dragenter',e=>{
  if(e.dataTransfer.types.includes('Files')){
    e.preventDefault();dragDepth++;$('drop-overlay').hidden=false;
  }
});
document.addEventListener('dragleave',()=>{
  if(--dragDepth<=0){dragDepth=0;$('drop-overlay').hidden=true;}
});
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{
  e.preventDefault();dragDepth=0;$('drop-overlay').hidden=true;importFile(e.dataTransfer.files[0]);
});

const results=$('search-results');
$('search').oninput=()=>{
  const q=$('search').value.trim().toLocaleLowerCase('ru');
  if(!q||!eligible){results.hidden=true;return;}
  const tokens=q.split(/\s+/);
  const matches=[...eligible].filter(id=>{
    if(privateHidden(id))return false;
    const text=data.people.get(id).names.join(' ').toLocaleLowerCase('ru');
    return tokens.every(t=>text.includes(t)||id.toLowerCase().includes(t));
  });
  const result=id=>{
    const p=data.people.get(id);
    const info=[shownLifespan(p),relations.labels.get(p.id)].filter(Boolean).join(' · ');
    return `<button data-person="${esc(id)}">${esc(p.name)}<small>${esc(info||id)}</small></button>`;
  };
  results.innerHTML=matches.length?matches.slice(0,100).map(result).join('')+
    (matches.length>100?'<p>Уточните имя, показаны первые 100 совпадений.</p>':''):'<p>Совпадений нет</p>';
  results.hidden=false;
};
results.onclick=e=>{
  const person=e.target.closest('[data-person]');
  if(person)navigateTo(person.dataset.person);
};
$('search').onkeydown=e=>{
  if(e.key==='Escape')results.hidden=true;
  if(e.key==='Enter'&&!results.hidden)results.querySelector('button')?.click();
};

function exportTree(){
  settle();
  const b=graph.bounds;
  const labels=[graph.local?'Интерактивное древо':'Полное древо',`${graph.nodes.size} из ${eligible.size}`,
    'крупные карточки — прямая линия',graph.local&&showGodparents&&'восприемники показаны',hidePrivate&&'личное скрыто'];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h+90)}" viewBox="${b.x} ${b.y-90} ${b.w} ${b.h+90}">
  <rect x="${b.x}" y="${b.y-90}" width="${b.w}" height="${b.h+90}" fill="#f4f3ec"/>
  <text x="${b.x+40}" y="${b.y-35}" font-size="27" font-family="Georgia" fill="#28483e">Родословная · ${esc(shownName(focus))}</text>
  <text x="${b.x+40}" y="${b.y-8}" font-size="14" font-family="Arial" fill="#718166">${labels.filter(Boolean).join(' · ')}</text>
  ${renderer.svg()}
</svg>`;
}
$('export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([exportTree()],{type:'image/svg+xml;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download='Родословная.svg';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
  toast('Векторное древо сохранено. Его можно масштабировать без потери качества.');
};

let stored;
try{if(!safe)stored=await savedGedcom();}catch{/* Storage may be unavailable in private windows. */}
if(stored?.text){
  try{load(stored.text,stored.name,stored.key||'legacy:'+stored.name,true);}
  catch(error){
    console.error(error);
    load(demo,'Пример семейного древа','demo');
    toast('Не удалось открыть сохранённое древо. Загрузите файл ещё раз.');
  }
}else load(demo,'Пример семейного древа','demo',true);
