'use strict';
// Swarm engine: 5 bots build schematics, flatten land, grind materials and rescue each other.
const fs=require('fs'),path=require('path');
const{Vec3}=require('vec3');
const schem=require('./schem');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const N=5,STOP=new Error('STOP');

module.exports=function(H){
const SDIR=path.join(H.DDIR,'schematics'),SFILE=path.join(H.DDIR,'swarm.json');
try{fs.mkdirSync(SDIR,{recursive:true})}catch{}
const DEF={mode:'auto',op:true,fightPlayers:true,grindDist:100,yOffset:0,chest:null,netherPortal:null,endPortal:null,origin:null,flatten:{w:100,l:100,up:12,down:6,fill:'dirt',deep:'stone',x:null,z:null,y:null}};
let SET=JSON.parse(JSON.stringify(DEF));
try{const j=JSON.parse(fs.readFileSync(SFILE,'utf8'));SET={...SET,...j,flatten:{...SET.flatten,...(j.flatten||{})}}}catch{}
const saveSet=()=>{try{fs.writeFileSync(SFILE,JSON.stringify(SET,null,1))}catch{}};
const LG=new H.BotLogger(null,{memoryLines:400});
const S={schem:null,run:null,prompt:null};
const W=Array.from({length:N},()=>({jobs:[],jobRunning:false,intr:0,moving:false,job:'',lastPos:null,lastMove:Date.now(),safePos:null,helpAt:0,selfFix:0,dead:null,hurtAt:0,scaf:null}));
const ids=()=>H.cfgs().map(c=>c.id);
const R=i=>H.R(ids()[i]||'bot'+(i+1));
const bot=i=>{const r=R(i);return r&&r.bot&&r.bot.entity&&r.status==='online'?r.bot:null};
const ready=i=>{const r=R(i);return !!(bot(i)&&r.movingOk)};
const online=()=>{const a=[];for(let i=0;i<N;i++)if(ready(i))a.push(i);return a};
const nm=i=>'Player '+(i+1);
const alive=()=>S.run&&!S.run.stop;
const stopped=()=>!S.run||S.run.stop;
function say(i,msg,lvl){const t=(i==null?'[Swarm] ':'['+nm(i)+'] ')+msg;LG.log(lvl||'info',t);if(i!=null){try{H.log(ids()[i],msg,lvl||'info')}catch{}}}
const pf=H.pf;
const dimOf=b=>String((b.game&&b.game.dimension)||'overworld').replace('minecraft:','').replace(/^the_/,'');
const gmOf=b=>b.game&&b.game.gameMode;
const cnt=(b,name)=>b.inventory.items().filter(x=>x.name===name).reduce((a,x)=>a+x.count,0);
const isFluid=bl=>bl&&(bl.name==='water'||bl.name==='lava');
const solid=bl=>bl&&bl.boundingBox==='block'&&!isFluid(bl);
const mkV=(x,y,z)=>new Vec3(x,y,z);
const near2=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const ItemC=b=>b._ItemC||(b._ItemC=require('prismarine-item')(b.registry));
function chk(){if(stopped())throw STOP}
async function pause(){while(S.run&&S.run.paused&&!S.run.stop)await sleep(300)}
// ------------------------------------------------------------ prompts (panel pop-up: skip / stop / retry)
function ask(msg,options){return new Promise(res=>{say(null,'❓ '+msg+'  ['+options.join(' / ')+']','err');S.prompt={msg,options,res}})}
function answer(c){const p=S.prompt;if(!p)return false;S.prompt=null;p.res(c);return true}
// ------------------------------------------------------------ jobs: a bot pauses its own work, helps, then continues
function interrupt(i){W[i].intr++;const b=bot(i);try{b&&b.pathfinder&&b.pathfinder.setGoal(null)}catch{}}
function enqueue(i,label,fn,urgent){const w=W[i];w.jobs.push({label,fn});if(urgent)interrupt(i)}
async function runJobs(i){const w=W[i];if(w.jobRunning)return;w.jobRunning=true;
  try{while(w.jobs.length){const j=w.jobs.shift(),old=w.job;w.job=j.label;try{await j.fn()}catch(e){if(e!==STOP)say(i,'job failed: '+e.message,'warn')}w.job=old;w.intr++}}finally{w.jobRunning=false}}
setInterval(()=>{for(let i=0;i<N;i++)if(W[i].jobs.length&&!W[i].jobRunning&&bot(i))runJobs(i).catch(()=>{})},500);
// ------------------------------------------------------------ movement
function scaffIds(b){const o=[];for(const n of['dirt','cobblestone','netherrack','stone']){const it=b.registry.itemsByName[n];if(it&&cnt(b,n)>0)o.push(it.id)}return o}
async function goTo(i,p,range=2,timeout=30000,o={}){
  const b=bot(i);if(!b)return false;const w=W[i],my=w.intr,tgt=mkV(p.x+0.5,p.y,p.z+0.5),dist=()=>b.entity.position.distanceTo(tgt);
  if(dist()<=range+0.8)return true;
  if(o.fly!==false&&gmOf(b)==='creative'&&dist()>4){if(await fly(i,p.x+0.5,p.y+(o.hover||0),p.z+0.5)&&dist()<=range+1.5)return true}
  if(!pf||!H.ensurePF(ids()[i]))return false;
  const mv=b.pathfinder.movements;mv.canDig=!!o.dig;mv.allow1by1towers=!!o.tower;mv.scafoldingBlocks=o.tower?scaffIds(b):[];mv.allowSprinting=true;mv.allowParkour=true;
  const goal=new pf.goals.GoalNear(p.x,p.y,p.z,Math.max(1,range)),t0=Date.now();let retry=0;w.moving=true;b.pathfinder.setGoal(goal);
  try{while(Date.now()-t0<timeout){await sleep(200);if(!bot(i))return false;if(S.run&&S.run.active&&S.run.stop&&!o.free)return false;if(w.intr!==my&&!o.noIntr)return false;
      if(dist()<=range+0.8)return true;
      if(!b.pathfinder.isMoving()&&Date.now()-t0>1500){if(dist()<=range+1.6)return true;if(++retry>2)return false;b.pathfinder.setGoal(goal)}}
    return false}finally{w.moving=false;try{b.pathfinder.setGoal(null)}catch{}}}
async function fly(i,x,y,z){const b=bot(i);if(!b||gmOf(b)!=='creative')return false;
  try{b.creative.startFlying();await Promise.race([b.creative.flyTo(mkV(x,y,z)),sleep(9000).then(()=>{throw new Error('fly timeout')})]);return true}catch{return false}}
async function reach(i,p,o={}){ // be within block reach of p (hover above in creative)
  const b=bot(i);if(!b)return false;const c=mkV(p.x+0.5,p.y+0.5,p.z+0.5),eye=()=>b.entity.position.offset(0,1.62,0);
  if(eye().distanceTo(c)<(o.max||4.2))return true;
  if(gmOf(b)==='creative'){if(await fly(i,p.x+0.5,p.y+2,p.z+0.5)&&eye().distanceTo(c)<4.6)return true}
  return await goTo(i,p,o.range||3,20000,{dig:o.dig,tower:o.tower,fly:false})}
async function cmd(i,text){const b=bot(i),w=W[i];if(!b)return;const gap=420-(Date.now()-(w.lastCmd||0));if(gap>0)await sleep(gap);w.lastCmd=Date.now();b.chat(text)}
async function setGM(i,mode){const b=bot(i);if(!b)return false;await cmd(i,'/gamemode '+mode);for(let k=0;k<20;k++){await sleep(150);if(gmOf(b)===mode)return true}return false}
// ------------------------------------------------------------ items / blocks
async function creativeHold(i,name){const b=bot(i);if(!b)return false;if(b.heldItem&&b.heldItem.name===name)return true;
  const it=b.registry.itemsByName[name];if(!it)return false;
  try{await b.creative.setInventorySlot(36,new(ItemC(b))(it.id,64));b.setQuickBarSlot(0);for(let k=0;k<20;k++){if(b.heldItem&&b.heldItem.name===name)return true;await sleep(50)}}catch{}
  return !!(b.heldItem&&b.heldItem.name===name)}
let chestLock=Promise.resolve();
const withChest=fn=>{const p=chestLock.then(fn,fn);chestLock=p.catch(()=>{});return p};
const chestPos=()=>SET.chest&&Number.isFinite(+SET.chest.x)?mkV(+SET.chest.x,+SET.chest.y,+SET.chest.z):null;
async function openChest(i){const c=chestPos(),b=bot(i);if(!c||!b)return null;if(!await goTo(i,c,3,25000,{dig:true}))return null;const bl=b.blockAt(c);if(!bl||!/chest|barrel/.test(bl.name))return null;try{return await b.openContainer(bl)}catch{return null}}
const fromChest=(i,name,n)=>chestPos()?withChest(async()=>{const ch=await openChest(i);if(!ch)return 0;let got=0;try{for(const it of ch.containerItems().filter(x=>x.name===name)){if(got>=n)break;const t=Math.min(n-got,it.count);await ch.withdraw(it.type,null,t);got+=t}}catch{}try{ch.close()}catch{}return got}):Promise.resolve(0);
const KEEP=/sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|shield|bow|crossbow|arrow|bread|beef|pork|chicken|mutton|cooked|apple|carrot|potato|steak|fish|salmon|cod|golden_apple|crafting_table|furnace/;
const depositAll=(i,keep)=>chestPos()?withChest(async()=>{const b=bot(i),ch=await openChest(i);if(!ch||!b)return false;try{for(const it of b.inventory.items()){if(KEEP.test(it.name)||(keep&&keep.has(it.name)))continue;await ch.deposit(it.type,null,it.count)}}catch{}try{ch.close()}catch{}return true}):Promise.resolve(false);
async function getItem(i,item){const b=bot(i);if(!b)return false;
  if(gmOf(b)==='creative')return creativeHold(i,item);
  let it=b.inventory.items().find(x=>x.name===item);
  if(!it){await fromChest(i,item,128);it=b.inventory.items().find(x=>x.name===item)}
  if(!it){const c=online().find(j=>j!==i&&bot(j)&&gmOf(bot(j))==='creative');if(c!=null){await supply(c,i,item,64);it=b.inventory.items().find(x=>x.name===item)}}
  if(!it)return false;try{await b.equip(it,'hand');return true}catch{return false}}
// a creative bot conjures items and hands them over to a survival bot
async function supply(c,to,item,n){const cb=bot(c),tb=bot(to);if(!cb||!tb)return;
  return new Promise(res=>{enqueue(c,'Giving '+item+' to '+nm(to),async()=>{try{say(c,'items '+item+' x'+n+' → '+nm(to));if(!await creativeHold(c,item))return;
    await goTo(c,tb.entity.position,2,20000);await cb.lookAt(tb.entity.position.offset(0,1.2,0));const h=cb.heldItem;if(h)await cb.toss(h.type,null,n);
    for(let k=0;k<12;k++){await sleep(400);const pk=Object.values(tb.entities).find(e=>(e.name==='item'||e.displayName==='Item')&&e.position.distanceTo(tb.entity.position)<8);if(!pk)break;await goTo(to,pk.position,0,4000,{free:true,noIntr:true})}}finally{res()}},true)})}
function nearbyItems(b,p,r){return Object.values(b.entities).filter(e=>e&&(e.name==='item'||e.displayName==='Item'||(e.type==='object'&&e.objectType==='Item'))&&e.position&&e.position.distanceTo(p)<r)}
async function collect(i,p,r=8,ms=8000){const b=bot(i);if(!b)return;const t0=Date.now();
  while(Date.now()-t0<ms){const it=nearbyItems(b,p,r)[0];if(!it)break;await goTo(i,it.position.floored(),0,5000,{free:true,noIntr:true,dig:false});await sleep(150);if(it.isValid===false)continue}}
async function digBlock(i,bl){const b=bot(i);if(!b||!bl||bl.name==='air')return false;
  try{if(gmOf(b)!=='creative'){const mv=b.pathfinder&&b.pathfinder.movements;const tool=mv&&mv.bestHarvestTool?mv.bestHarvestTool(bl):null;if(tool)await b.equip(tool,'hand')}
    await b.dig(bl,true);return true}catch{return false}}
function sameState(bl,t){if(!bl||bl.name!==t.name)return false;if(t.plain)return true;let pr={};try{pr=bl.getProperties?bl.getProperties():{}}catch{}
  for(const k in t.props)if(pr[k]!==undefined&&String(pr[k])!==String(t.props[k]))return false;return true}
const stateText=t=>t.name+(Object.keys(t.props).length?'['+Object.keys(t.props).map(k=>k+'='+t.props[k]).join(',')+']':'');
const FACES=[[0,-1,0],[0,0,1],[0,0,-1],[1,0,0],[-1,0,0],[0,1,0]];
async function placePhysical(i,t){const b=bot(i);if(!b)return'gone';const pos=mkV(t.x,t.y,t.z);
  for(const f of FACES){const rb=b.blockAt(pos.offset(f[0],f[1],f[2]));if(!solid(rb))continue;
    if(!await getItem(i,t.item))return'noitem';
    b._own=true;try{await b.placeBlock(rb,mkV(-f[0],-f[1],-f[2]))}catch{}finally{b._own=false}
    await sleep(40);const nb=b.blockAt(pos);if(nb&&nb.name===t.name)return'ok'}
  return'noref'}
async function doPlace(i,t){const b=bot(i);if(!b)return false;const pos=mkV(t.x,t.y,t.z);let cur=b.blockAt(pos);
  if(sameState(cur,t))return true;
  if(t.upper&&!SET.op)return true;
  if(!await reach(i,pos,{tower:true}))return false;chk();
  cur=b.blockAt(pos);if(sameState(cur,t))return true;
  if(cur&&cur.name!=='air'&&!isFluid(cur)&&cur.name!==t.name){await digBlock(i,cur)}
  const bpos=b.entity.position.floored();if(bpos.x===t.x&&bpos.z===t.z&&(bpos.y===t.y||bpos.y+1===t.y)){await fly(i,t.x+0.5,t.y+2.5,t.z+0.5)}
  const useCmd=SET.op&&(t.upper||t.forceCmd);let r='noref';
  if(!useCmd&&t.item){for(let k=0;k<2&&r!=='ok'&&r!=='noitem'&&r!=='gone';k++){r=await placePhysical(i,t);if(r!=='ok')await sleep(120)}}
  if(r==='ok'){const nb=b.blockAt(pos);if(!sameState(nb,t)&&SET.op&&!t.plain){await cmd(i,'/setblock '+t.x+' '+t.y+' '+t.z+' minecraft:'+stateText(t)+' replace');await sleep(120);S.run&&(S.run.fixed=(S.run.fixed||0)+1)}return true}
  if(r==='noitem'){S.run&&(S.run.missing[t.item]=(S.run.missing[t.item]||0)+1);return false}
  if(SET.op&&(r==='noref'||useCmd)){await cmd(i,'/setblock '+t.x+' '+t.y+' '+t.z+' minecraft:'+stateText(t)+' replace');await sleep(150);const nb=b.blockAt(pos);return !!(nb&&nb.name===t.name)||t.upper===true}
  return false}
// ------------------------------------------------------------ crafting / smelting / gathering (survival)
const SMELT={stone:'cobblestone',glass:'sand',brick:'clay_ball',nether_brick:'netherrack',smooth_stone:'stone',cracked_stone_bricks:'stone_bricks',smooth_sandstone:'sandstone',smooth_red_sandstone:'red_sandstone',smooth_quartz:'quartz_block',terracotta:'clay',charcoal:'oak_log',iron_ingot:'raw_iron',gold_ingot:'raw_gold',copper_ingot:'raw_copper',deepslate:'cobbled_deepslate',cracked_nether_bricks:'nether_bricks',smooth_basalt:'basalt',green_dye:'cactus',dried_kelp:'kelp',popped_chorus_fruit:'chorus_fruit'};
const NETHER=/netherrack|nether_|soul_|glowstone|quartz|magma|basalt|blackstone|crimson|warped|shroomlight|ancient_debris|weeping|twisting|bone_block|blaze|ghast/,END=/end_stone|purpur|chorus|end_rod|end_brick/;
function sources(b,name){const it=b.registry.itemsByName[name];if(!it)return[];return b.registry.blocksArray.filter(x=>x.drops&&x.drops.includes(it.id))}
const memoDim={};
function dimOfItem(b,name,d=0){if(memoDim[name])return memoDim[name];let r='overworld';
  if(END.test(name))r='end';else if(NETHER.test(name))r='nether';
  else if(SMELT[name])r=dimOfItem(b,SMELT[name],d+1);
  else if(!sources(b,name).length&&d<4){const it=b.registry.itemsByName[name],rc=it&&b.registry.recipes[it.id];if(rc&&rc[0]){const g=ingr(rc[0]);for(const k of g.keys()){const nme=(b.registry.items[k]||{}).name;if(!nme)continue;const x=dimOfItem(b,nme,d+1);if(x==='end'){r='end';break}if(x==='nether')r='nether'}}}
  return memoDim[name]=r}
function ingr(rc){const m=new Map(),add=id=>{if(id==null||id<0)return;m.set(id,(m.get(id)||0)+1)};if(rc.ingredients)rc.ingredients.forEach(x=>add(Array.isArray(x)?x[0]:x));else if(rc.inShape)rc.inShape.forEach(r=>r.forEach(x=>add(Array.isArray(x)?x[0]:x)));return m}
function needsTable(rc){if(rc.ingredients)return rc.ingredients.length>4;return !!(rc.inShape&&(rc.inShape.length>2||rc.inShape.some(r=>r.length>2)))}
async function placeNear(i,item){const b=bot(i);if(!b)return null;const f=b.entity.position.floored();
  for(const d of[[1,0],[-1,0],[0,1],[0,-1],[2,0],[0,2]]){const g=b.blockAt(f.offset(d[0],-1,d[1])),a=b.blockAt(f.offset(d[0],0,d[1]));if(solid(g)&&a&&a.name==='air'){const it=b.inventory.items().find(x=>x.name===item);if(!it)return null;
      try{await b.equip(it,'hand');b._own=true;await b.placeBlock(g,mkV(0,1,0));b._own=false;await sleep(200);return b.blockAt(f.offset(d[0],0,d[1]))}catch{b._own=false}}}
  return null}
async function ensureStation(i,name,depth){const b=bot(i);if(!b)return null;let bl=b.findBlock({matching:b.registry.blocksByName[name].id,maxDistance:24});
  if(!bl){if(!await acquire(i,name,1,depth+1))return null;bl=await placeNear(i,name);if(!bl)return null}
  await goTo(i,bl.position,3,15000);return bl}
async function craftTo(i,name,count,depth){const b=bot(i),reg=b.registry,it=reg.itemsByName[name],recs=reg.recipes[it.id]||[];if(!recs.length)return false;
  for(const rc of recs.slice(0,8)){const per=(rc.result&&rc.result.count)||1,times=Math.ceil(Math.max(1,count-cnt(b,name))/per);let ok=true;
    for(const[id,q]of ingr(rc)){const nme=(reg.items[id]||{}).name;if(!nme){ok=false;break}if(!await acquire(i,nme,q*times,depth+1)){ok=false;break}}
    if(!ok)continue;let tbl=null;if(needsTable(rc)){tbl=await ensureStation(i,'crafting_table',depth);if(!tbl)continue}
    try{const r=b.recipesFor(it.id,null,1,tbl);if(!r.length)continue;await b.craft(r[0],times,tbl);if(cnt(b,name)>=count)return true}catch{}}
  return cnt(b,name)>=count}
async function smeltTo(i,out,inp,count,depth){const b=bot(i),reg=b.registry;if(!await acquire(i,inp,count,depth+1))return false;
  const fb=await ensureStation(i,'furnace',depth);if(!fb)return false;
  const FU=[['coal',8],['charcoal',8],['oak_log',1.5],['spruce_log',1.5],['birch_log',1.5],['oak_planks',1.5]];let fuel=FU.find(f=>cnt(b,f[0])>0);
  if(!fuel){if(!await acquire(i,'oak_log',Math.ceil(count/1.5)+1,depth+1))return false;fuel=['oak_log',1.5]}
  let f;try{f=await b.openFurnace(fb)}catch{return false}
  try{const target=cnt(b,out)+count;let left=count,t0=Date.now();
    while(left>0&&cnt(b,out)<target&&Date.now()-t0<count*12000+60000){chk();const batch=Math.min(64,left),fi=b.inventory.items().find(x=>x.name===fuel[0]),ii=b.inventory.items().find(x=>x.name===inp);if(!ii)break;
      if(fi)await f.putFuel(fi.type,null,Math.min(fi.count,Math.ceil(batch/fuel[1])));await f.putInput(ii.type,null,Math.min(batch,ii.count));
      const tb=Date.now();while(Date.now()-tb<batch*11000+20000){await sleep(2500);chk();if(f.outputItem())await f.takeOutput();if(!f.inputItem())break}
      if(f.outputItem())await f.takeOutput();left=target-cnt(b,out)}
    return cnt(b,out)>=target}finally{try{f.close()}catch{}}}
async function gatherRaw(i,name,target,ctx){const b=bot(i),ids2=sources(b,name).map(x=>x.id);if(!ids2.length)return false;let fails=0;const bad=new Set(),w=W[i];
  while(cnt(b,name)<target){chk();await pause();await runJobs(i);if(!bot(i))return false;w.job='Collecting '+name+' ('+cnt(b,name)+'/'+target+')';
    if(b.inventory.emptySlotCount()<2)await dumpJunk(i,ctx);
    const me=b.entity.position,list=b.findBlocks({matching:ids2,maxDistance:48,count:32}).filter(p=>!bad.has(p.toString())).sort((a,c)=>a.distanceTo(me)-c.distanceTo(me));
    if(!list.length){if(++fails>10)return false;const a=Math.random()*6.28;await goTo(i,me.offset(Math.cos(a)*30,0,Math.sin(a)*30).floored(),4,20000);continue}
    const p=list[0],bl=b.blockAt(p);if(!bl){bad.add(p.toString());continue}
    let lava=false;for(const f of FACES){const nb=b.blockAt(p.offset(f[0],f[1],f[2]));if(nb&&nb.name==='lava'){lava=true;break}}if(lava){bad.add(p.toString());continue}
    if(!await goTo(i,p,3,20000,{dig:true})){bad.add(p.toString());if(++fails>25)return false;continue}
    const ok=await digBlock(i,b.blockAt(p));if(!ok)bad.add(p.toString());await sleep(80);await collect(i,p,6,3000)}
  return true}
async function dumpJunk(i,ctx){const b=bot(i);if(!b)return;const keep=ctx&&ctx.keep||new Set();
  if(chestPos()){await depositAll(i,keep);return}
  for(const it of b.inventory.items()){if(KEEP.test(it.name)||keep.has(it.name))continue;try{await b.tossStack(it)}catch{}await sleep(60)}}
async function acquire(i,name,count,depth=0,ctx){const b=bot(i);if(!b||depth>5)return false;chk();
  if(cnt(b,name)>=count)return true;await fromChest(i,name,count-cnt(b,name));if(cnt(b,name)>=count)return true;
  if(!b.registry.itemsByName[name])return false;
  if(SMELT[name])return smeltTo(i,name,SMELT[name],count-cnt(b,name),depth);
  if(sources(b,name).length&&await gatherRaw(i,name,count,ctx))return true;
  return craftTo(i,name,count,depth)}
// ------------------------------------------------------------ dimensions (nether / end)
async function enterPortal(i,dim,p){const b=bot(i);if(!b)return false;const before=dimOf(b);
  await goTo(i,p,0,60000,{dig:true,fly:false});
  for(let k=0;k<40;k++){await sleep(500);if(!bot(i))return false;if(dimOf(bot(i))!==before)return true;if(k===10||k===22){try{await goTo(i,p,0,6000,{dig:false,fly:false,free:true})}catch{}}}
  return dimOf(bot(i))===dim}
async function allGoDim(dim){const on=online();if(!on.length)return false;
  for(;;){if(on.every(i=>bot(i)&&dimOf(bot(i))===dim))return true;
    const lead=bot(on[0]);const cur=dimOf(lead);let pname=(dim==='end'||cur==='end')?'end_portal':'nether_portal',pos=null;
    const set=pname==='end_portal'?SET.endPortal:SET.netherPortal;
    if(set&&Number.isFinite(+set.x)&&(cur==='overworld'))pos=mkV(+set.x,+set.y,+set.z);
    if(!pos){const bid=lead.registry.blocksByName[pname];const f=bid&&lead.findBlock({matching:bid.id,maxDistance:128});if(f)pos=f.position}
    if(!pos){const msg=dim==='end'?'End locked / End portal नहीं मिला. Skip करें या पूरा काम बंद?':(dim==='nether'?'Nether portal नहीं मिला (panel में coords डालो). Skip करें या बंद करें?':'वापसी का portal नहीं मिला. Skip या Stop?');
      const c=await ask(msg,['skip','retry','stop']);if(c==='stop')throw STOP;if(c==='skip')return false;continue}
    say(null,'Sab bots '+pname+' se '+dim+' ja rahe hain','info');
    const res=await Promise.all(on.map(i=>enterPortal(i,dim,pos).catch(()=>false)));
    if(res.every(Boolean))return true;
    const c=await ask(dim==='end'?'End locked hai (portal se andar nahi ja paye). Skip ya Stop?':dim+' me sab bots nahi pahunch paye. Skip / Retry / Stop?',['skip','retry','stop']);if(c==='stop')throw STOP;if(c==='skip')return false}}
// travel together: first bot leads, the others follow and help
async function groupGo(target,range=6){const on=online();if(!on.length)return;const lead=on[0];let done=false;
  const lp=goTo(lead,target,range,150000,{dig:false,free:true}).then(ok=>ok||goTo(lead,target,range,60000,{dig:true,tower:true,free:true})).finally(()=>done=true);
  const fol=on.slice(1).map(async i=>{while(!done&&alive()){const L=bot(lead);if(!L||!bot(i))break;W[i].job='Following '+nm(lead);await goTo(i,L.entity.position.floored(),4,10000,{free:true});await sleep(300)}});
  await Promise.all([lp,...fol]);await Promise.all(on.map(i=>goTo(i,target,range+2,40000,{dig:true,free:true})))}
async function grindPhase(needs,ctx){ // needs: Array(N) of Map(item->count)
  const on=online(),b0=bot(on[0]);if(!b0)return;const skip=new Set();
  for(const dim of['overworld','nether','end']){
    const hasDim=on.some(i=>[...needs[i].keys()].some(it=>!skip.has(it)&&dimOfItem(bot(i)||b0,it)===dim&&cnt(bot(i)||b0,it)<needs[i].get(it)));if(!hasDim)continue;
    say(null,'Grinding ('+dim+'): '+on.map(i=>nm(i)).join(', ')+' saath me','info');
    if(!await allGoDim(dim)){for(const i of on)for(const it of needs[i].keys())if(dimOfItem(b0,it)===dim)skip.add(it);continue}
    const lead=bot(on[0]),me=lead.entity.position,a=Math.random()*6.28,d=dim==='overworld'?(+SET.grindDist||100):60;
    const tgt=me.offset(Math.cos(a)*d,0,Math.sin(a)*d).floored();say(null,'Spawn se ~'+d+' block door ja rahe hain: '+tgt.x+', '+tgt.z,'info');
    await groupGo(tgt,6);
    await Promise.all(on.map(async i=>{for(const[it,q]of needs[i]){if(skip.has(it)||dimOfItem(bot(i)||b0,it)!==dim)continue;chk();
        const ok=await acquire(i,it,q,0,{keep:new Set(needs[i].keys())}).catch(e=>{if(e===STOP)throw e;return false});
        if(!ok){say(i,it+' nahi mil/ban paya','warn');(S.run.unobt=S.run.unobt||{})[it]=1}}}))}
  await allGoDim('overworld');
  if(S.run&&S.run.home)await groupGo(S.run.home,6)}
// ------------------------------------------------------------ build
const metaCache=new WeakMap();
function metaOf(sc){let m=metaCache.get(sc);if(!m){m=sc.pal.map((s,k)=>k===0?null:schem.toItem(s));metaCache.set(sc,m)}return m}
function stripes(sc,n){const w=sc.w,l=sc.l,h=sc.h,col=new Float64Array(w);let tot=0;for(let y=0;y<h;y++)for(let z=0;z<l;z++)for(let x=0;x<w;x++)if(sc.idx[(y*l+z)*w+x]){col[x]++;tot++}
  const of=new Int8Array(w);let c=0;for(let x=0;x<w;x++){of[x]=Math.min(n-1,Math.floor(c/Math.max(1,tot)*n));c+=col[x]}return of}
function layerStage(run,y,phase){const sc=run.sc,w=sc.w,l=sc.l,M=metaOf(sc),q=Array.from({length:run.n},()=>({t:[],h:0}));
  for(let x=0;x<w;x++){const st=run.stripeOf[x];for(let k=0;k<l;k++){const z=(x&1)?l-1-k:k,p=sc.idx[(y*l+z)*w+x];if(!p)continue;const m=M[p];if(!m||m.skip||(m.item==null&&!m.upper))continue;
      if(!!m.fragile!==!!phase)continue;q[st].t.push({x:run.o.x+x,y:run.o.y+y,z:run.o.z+z,name:m.name,props:m.props,item:m.item,plain:m.plain,upper:!!m.upper})}}
  return q}
function claim(run,i){const mine=run.slot[i];if(mine==null)return steal(run,i);const q=run.q[mine];if(q&&q.h<q.t.length)return q.t[q.h++];return steal(run,i)}
function steal(run,i){let best=null,bl=0;run.q.forEach((q,s)=>{const left=q.t.length-q.h;if(left>bl&&(left>0)){best=q;bl=left}});if(!best)return null;const t=best.t[best.t.length-1];
  if(!t)return null;const b=bot(i);if(b&&gmOf(b)!=='creative'&&t.item&&cnt(b,t.item)<1)return null;best.t.pop();return t}
async function buildWorker(i){const run=S.run;const w=W[i];
  while(alive()){await pause();await runJobs(i);if(!bot(i)){await sleep(1000);continue}
    if(run.stage>=run.maxStage)break;
    const t=claim(run,i);
    if(!t){if(run.inflight===0&&!run.adv){run.adv=true;try{advance(run)}finally{run.adv=false}}else await sleep(120);
      if(Date.now()-run.lastProg>90000&&run.inflight===0){const left=run.q.reduce((a,q)=>a+q.t.length-q.h,0);if(left){say(null,'Kuch blocks nahi ban sake (items nahi/koi bot offline) - skip','warn');run.q.forEach(q=>{run.failed.push(...q.t.slice(q.h));q.h=q.t.length})}run.lastProg=Date.now()}
      continue}
    run.inflight++;w.job='Building layer '+(Math.floor(run.stage/2)+1)+'/'+run.sc.h;
    const my=w.intr;
    try{const ok=await doPlace(i,t);if(ok){run.done++;run.lastProg=Date.now()}else if(!bot(i)||w.intr!==my){run.q[run.slot[i]||0].t.push(t)}else{t.tries=(t.tries||0)+1;if(t.tries>=2)run.failed.push(t);else run.q[run.slot[i]||0].t.push(t)}}
    catch(e){if(e===STOP)throw e;run.failed.push(t)}finally{run.inflight--}}}
function advance(run){run.stage++;if(run.stage>=run.maxStage)return;const y=Math.floor(run.stage/2),ph=run.stage%2;
  let nq=layerStage(run,y,ph);
  run.q=nq;run.lastProg=Date.now();if(ph===0)say(null,'Layer '+(y+1)+'/'+run.sc.h+' ('+run.done+'/'+run.total+' blocks)','info');
  if(!nq.some(q=>q.t.length))advance(run)}
async function runBuild(o){
  const sc=S.schem;if(!sc)throw new Error('Pehle schematic upload/select karo');
  const on=await prepareBots(o.mode||SET.mode);if(!on.length)throw new Error('Koi bot ready nahi (online + movement on)');
  const b0=bot(on[0]),sp=b0.entity.position.floored();
  const org=o.origin&&Number.isFinite(+o.origin.x)?{x:+o.origin.x,y:+o.origin.y,z:+o.origin.z}:{x:sp.x,y:sp.y+(+SET.yOffset||0),z:sp.z};
  const run=S.run;Object.assign(run,{sc,o:org,n:on.length,stripeOf:stripes(sc,on.length),slot:{},q:[],stage:-1,maxStage:sc.h*2,done:0,total:sc.blocks,failed:[],missing:{},inflight:0,lastProg:Date.now(),home:sp});
  on.forEach((i,k)=>run.slot[i]=k);
  say(null,'Build shuru: '+sc.name+' ('+sc.w+'x'+sc.h+'x'+sc.l+', '+sc.blocks+' blocks) at '+org.x+' '+org.y+' '+org.z+' | bots: '+on.map(nm).join(', '),'ok');
  // survival provisioning
  const sv=on.filter(i=>gmOf(bot(i))!=='creative');
  if(sv.length){const M=metaOf(sc),needs=Array.from({length:N},()=>new Map());
    for(let y=0;y<sc.h;y++)for(let z=0;z<sc.l;z++)for(let x=0;x<sc.w;x++){const p=sc.idx[(y*sc.l+z)*sc.w+x];if(!p)continue;const m=M[p];if(!m||!m.item)continue;const i=on[run.stripeOf[x]];if(!sv.includes(i))continue;needs[i].set(m.item,(needs[i].get(m.item)||0)+m.n)}
    const short=Array.from({length:N},()=>new Map());let any=false;
    for(const i of sv){const b=bot(i);for(const[it,q]of needs[i]){const have=cnt(b,it);if(have<q){const cb=online().find(j=>bot(j)&&gmOf(bot(j))==='creative');if(cb==null){short[i].set(it,q);any=true}}}}
    if(any){run.phase='grind';say(null,'Survival: kam material - pehle grind karenge','warn');await grindPhase(short,{});
      if(run.unobt&&Object.keys(run.unobt).length){const c=await ask('Ye items nahi mile/ban paye: '+Object.keys(run.unobt).join(', ')+'. Skip karke bana den ya Stop?',['skip','stop']);if(c==='stop')throw STOP}}}
  run.phase='build';advance(run);
  await Promise.all(on.map(i=>buildWorker(i).catch(e=>{if(e!==STOP)say(i,'worker error: '+e.message,'err');else throw e})));chk();
  // retry blocks that had no support / failed
  if(run.failed.length){const fl=run.failed.splice(0).sort((a,b)=>a.y-b.y);say(null,'Retry: '+fl.length+' blocks','warn');let k=0;
    await Promise.all(on.map(async(i,ix)=>{for(let j=ix;j<fl.length;j+=on.length){chk();await runJobs(i);const t=fl[j];t.forceCmd=true;if(await doPlace(i,t).catch(()=>false))run.done++;else run.failed.push(t)}}))}
  await cleanupScaffold(on);
  const miss=Object.keys(run.missing);
  say(null,'✅ Build complete: '+run.done+'/'+run.total+' blocks'+(run.failed.length?', '+run.failed.length+' fail (support/items nahi)':'')+(miss.length?' | missing items: '+miss.join(', '):'')+(run.fixed?' | '+run.fixed+' block states fixed':''),run.failed.length?'warn':'ok')}
async function cleanupScaffold(on){const run=S.run;let n=0;
  await Promise.all(on.map(async i=>{const w=W[i];if(!w.scaf||!w.scaf.size)return;const b=bot(i);if(!b)return;const list=[...w.scaf];w.scaf=new Set();
    for(const k of list.sort((a,c)=>(+c.split(',')[1])-(+a.split(',')[1]))){const[x,y,z]=k.split(',').map(Number);const bl=b.blockAt(mkV(x,y,z));if(!bl||bl.name==='air')continue;
      const rx=x-run.o.x,ry=y-run.o.y,rz=z-run.o.z;if(rx>=0&&ry>=0&&rz>=0&&rx<run.sc.w&&ry<run.sc.h&&rz<run.sc.l&&run.sc.idx[(ry*run.sc.l+rz)*run.sc.w+rx])continue;
      if(await reach(i,mkV(x,y,z))&&await digBlock(i,bl))n++}}));
  if(n)say(null,'Scaffold saaf kiya: '+n+' blocks','info')}
// ------------------------------------------------------------ flatten
async function runFlatten(o){
  const on=await prepareBots(o.mode||SET.mode);if(!on.length)throw new Error('Koi bot ready nahi');
  const F={...SET.flatten,...o},b0=bot(on[0]),sp=b0.entity.position.floored(),w=+F.w||100,l=+F.l||100;
  const x0=Number.isFinite(+F.x)&&F.x!==null&&F.x!==''?+F.x:sp.x-Math.floor(w/2),z0=Number.isFinite(+F.z)&&F.z!==null&&F.z!==''?+F.z:sp.z-Math.floor(l/2),Y=Number.isFinite(+F.y)&&F.y!==null&&F.y!==''?+F.y:sp.y-1;
  const up=Math.max(1,+F.up||12),down=Math.max(1,+F.down||6),fill=String(F.fill||'dirt'),deep=String(F.deep||'stone');
  const run=S.run;Object.assign(run,{n:on.length,total:w*l,done:0,failed:[],missing:{},phase:'flatten',home:sp});
  say(null,'Plain shuru: '+w+'x'+l+' at '+x0+','+z0+' ground y='+Y+' (upar '+up+' saaf, neeche '+down+' bharna)','ok');
  const cols=[];for(let k=0;k<w;k++){const x=x0+k;for(let j=0;j<l;j++)cols.push([x,(k&1)?z0+l-1-j:z0+j])}
  const per=Math.ceil(cols.length/on.length);let nextIdx=0;
  const col=async(i,x,z)=>{const b=bot(i);if(!b)return false;
    if(!b.blockAt(mkV(x,Y,z))){if(!await goTo(i,mkV(x,Y+1,z),6,25000,{dig:true,tower:true}))return false;await sleep(250)}
    for(let y=Y+up;y>Y;y--){chk();const bl=b.blockAt(mkV(x,y,z));if(!bl||bl.name==='air'||isFluid(bl))continue;if(!await reach(i,mkV(x,y,z),{dig:true}))continue;await digBlock(i,b.blockAt(mkV(x,y,z)))}
    let low=Y;for(let y=Y;y>Y-down;y--){const bl=b.blockAt(mkV(x,y,z));if(bl&&(bl.name==='air'||isFluid(bl)))low=y;else if(bl)break}
    for(let y=low;y<=Y;y++){chk();const bl=b.blockAt(mkV(x,y,z));if(bl&&bl.name!=='air'&&!isFluid(bl))continue;
      const item=(Y-y)<3?fill:deep;if(!await reach(i,mkV(x,y,z),{dig:true}))continue;
      let ok=false;if(await getItem(i,item)||await getItem(i,'cobblestone')||await getItem(i,'dirt')){const refs=FACES.map(f=>b.blockAt(mkV(x+f[0],y+f[1],z+f[2]))).filter(solid);
        for(const rb of refs.slice(0,2)){const f=rb.position.minus(mkV(x,y,z));b._own=true;try{await b.placeBlock(rb,mkV(-f.x,-f.y,-f.z));ok=true}catch{}b._own=false;if(ok)break}}
      if(!ok&&SET.op){await cmd(i,'/setblock '+x+' '+y+' '+z+' minecraft:'+item+' replace')}}
    return true};
  await Promise.all(on.map(async i=>{const w2=W[i];while(alive()){await pause();await runJobs(i);if(nextIdx>=cols.length)break;const take=Math.min(1,cols.length-nextIdx),c=cols[nextIdx];nextIdx+=take;w2.job='Flattening '+c[0]+','+c[1];
      let ok=false;try{ok=await col(i,c[0],c[1])}catch(e){if(e===STOP)throw e}if(ok)run.done++;else run.failed.push(c);}}));
  chk();say(null,'✅ Plain complete: '+run.done+'/'+run.total+' columns'+(run.failed.length?' ('+run.failed.length+' skip)':''),run.failed.length?'warn':'ok')}
// ------------------------------------------------------------ grind only
async function runGrind(o){
  const on=await prepareBots(o.mode||SET.mode);if(!on.length)throw new Error('Koi bot ready nahi');const run=S.run;Object.assign(run,{n:on.length,total:0,done:0,failed:[],missing:{},phase:'grind',home:bot(on[0]).entity.position.floored()});
  let want=new Map();
  if(o.fromSchematic&&S.schem){const sc=S.schem,M=metaOf(sc);sc.counts.forEach((c,k)=>{const m=M[k];if(m&&m.item)want.set(m.item,(want.get(m.item)||0)+c*m.n)})}
  for(const part of String(o.items||'').split(/[,\n]+/)){const[a,c]=part.trim().split(/[:\s]+/);if(a)want.set(a.replace(/^minecraft:/,''),(+c||64))}
  if(!want.size)throw new Error('Items likho (oak_log:64, stone:128) ya schematic select karo');
  const needs=Array.from({length:N},()=>new Map());let k=0;const sv=on.filter(i=>gmOf(bot(i))!=='creative');if(!sv.length){say(null,'Sab bots creative me hain - grind ki zarurat nahi (creative se items milte hain)','warn');return}
  for(const[it,q]of want){const share=Math.ceil(q/sv.length);for(const i of sv)needs[i].set(it,share);k++}
  run.total=k;await grindPhase(needs,{});
  say(null,'✅ Grind complete'+(run.unobt?' | nahi mile: '+Object.keys(run.unobt).join(', '):''),'ok')}
// ------------------------------------------------------------ modes
async function prepareBots(mode){
  const on=online();if(!on.length)return[];const spec=on.filter(i=>gmOf(bot(i))==='spectator');
  if(mode==='auto'&&spec.length){const c=await ask(spec.map(nm).join(', ')+' spectator me hain. Kaise banayein?',['creative','survival','stop']);if(c==='stop')throw STOP;mode=c}
  const out=[];
  for(const i of on){const b=bot(i);if(!b)continue;let g=gmOf(b);
    if((mode==='creative'||mode==='survival')&&g!==mode){const ok=await setGM(i,mode);if(ok)say(i,'gamemode → '+mode,'ok');else say(i,'gamemode '+mode+' nahi badla (OP chahiye)','warn');g=gmOf(b)}
    if(g==='spectator'){say(i,'Spectator me hai aur gamemode nahi badal paya (OP chahiye) - is run me shamil nahi','err');continue}out.push(i)}
  return out}
async function start(type,o){
  if(S.run&&!S.run.stop&&S.run.status==='running')throw new Error('Pehle se ek kaam chal raha hai (Stop dabao)');
  const run=S.run={type,stop:false,paused:false,status:'running',active:true,phase:'prepare',done:0,total:0,failed:[],missing:{},t0:Date.now(),n:0};
  for(let i=0;i<N;i++){const r=R(i);if(r){r.roamPause=true;r.roaming=true}}
  const fn={build:runBuild,flatten:runFlatten,grind:runGrind}[type];
  (async()=>{try{await fn(o||{});run.status='done'}catch(e){run.status=e===STOP?'stopped':'error';if(e!==STOP){say(null,'❌ '+e.message,'err')}else say(null,'Kaam band kiya','warn')}
    finally{run.stop=true;run.active=false;if(S.prompt)answer('stop');for(let i=0;i<N;i++){const r=R(i);if(r){r.roaming=false;r.roamPause=false}const b=bot(i);if(b){try{b.pathfinder&&b.pathfinder.setGoal(null);b.clearControlStates()}catch{}}}W.forEach(w=>w.job='')}})();
  return true}
function stop(){if(S.run){S.run.stop=true;S.run.status='stopped'}if(S.prompt)answer('stop');for(let i=0;i<N;i++)interrupt(i)}
// ------------------------------------------------------------ teamwork: stuck / attacked / dead
const isSwarm=e=>e&&e.username&&[...Array(N).keys()].some(i=>{const b=bot(i);return b&&b.username===e.username});
function enclosed(b){const f=b.entity.position.floored();let c=0;for(const d of[[1,0],[-1,0],[0,1],[0,-1]]){if(solid(b.blockAt(f.offset(d[0],0,d[1])))&&solid(b.blockAt(f.offset(d[0],1,d[1]))))c++}return c>=4}
async function freeBot(h,v){const hb=bot(h);let n=0;
  for(let k=0;k<14&&bot(v)&&enclosed(bot(v));k++){const vb=bot(v),f=vb.entity.position.floored(),tg=[];
    for(let dy=0;dy<=2;dy++)for(const d of[[1,0],[-1,0],[0,1],[0,-1]])tg.push(f.offset(d[0],dy,d[1]));tg.push(f.offset(0,2,0));
    for(const p of tg){const bl=hb.blockAt(p);if(!solid(bl))continue;if(!await reach(h,p,{dig:true}))continue;if(await digBlock(h,hb.blockAt(p)))n++;if(!enclosed(bot(v)||vb))break}
    await sleep(300)}
  return n}
function callHelp(i,reason){const w=W[i],now=Date.now();if(now-w.helpAt<25000)return;w.helpAt=now;const b=bot(i);if(!b)return;
  say(i,'🆘 phans gaya hai ('+reason+') - baki bots ko bula raha hai','err');
  const me=b.entity.position,hs=online().filter(j=>j!==i).sort((a,c)=>bot(a).entity.position.distanceTo(me)-bot(c).entity.position.distanceTo(me));
  if(!hs.length)say(i,'koi aur bot online nahi hai','warn');
  for(const h of hs){say(h,'→ '+nm(i)+' ko bachane ja raha hai','info');
    enqueue(h,'Rescuing '+nm(i),async()=>{const t0=Date.now();const vb=bot(i);if(!vb)return;
      const p=vb.entity.position.floored();if(!await goTo(h,p,3,40000,{dig:true,tower:true,noIntr:true,free:true,hover:4}))say(h,nm(i)+' tak pahunch nahi paya','warn');
      if(!bot(i))return;if(!enclosed(bot(i))){say(h,nm(i)+' pehle hi nikal chuka hai','info');return}
      const n=await freeBot(h,i);say(h,nm(i)+' ke aas-paas '+n+' blocks tode','info');
      if(bot(i)&&!enclosed(bot(i))){say(i,'✅ bacha liya gaya ('+nm(h)+' ne)','ok');W[i].helpAt=0}},true)}
  // the stuck bot also digs itself out
  enqueue(i,'Digging out',async()=>{const b2=bot(i);if(!b2)return;if(gmOf(b2)==='creative'){b2.creative.startFlying();await fly(i,b2.entity.position.x,b2.entity.position.y+6,b2.entity.position.z)}
    else{const home=W[i].safePos||(S.run&&S.run.home)||b2.entity.position;await goTo(i,home,4,25000,{dig:true,tower:true,noIntr:true,free:true})}},true)}
function onHurt(i){const b=bot(i),w=W[i];if(!b||Date.now()-w.hurtAt<8000)return;
  const me=b.entity.position;let a=null,ad=7;for(const e of Object.values(b.entities)){if(e===b.entity||!e.position||isSwarm(e))continue;
    const hostile=e.type==='hostile'||(e.name&&H.HOSTILE.has(e.name));const pl=e.type==='player'&&SET.fightPlayers;if(!hostile&&!pl)continue;const d=e.position.distanceTo(me);if(d<ad){ad=d;a=e}}
  if(!a)return;w.hurtAt=Date.now();const an=a.username||a.name;say(i,'⚔️ par hamla: '+an+' ('+Math.round(b.health)+' HP) - team ko bula raha hai','warn');
  const fight=async(x)=>{const h=Date.now();for(const sw of['netherite_sword','diamond_sword','iron_sword','stone_sword','wooden_sword']){const it=x.inventory.items().find(q=>q.name===sw);if(it){try{await x.equip(it,'hand')}catch{}break}}
    while(Date.now()-h<25000&&a&&a.isValid!==false&&bot(i)){const bx=x;if(!a.position||a.position.distanceTo(bx.entity.position)>30)break;
      if(a.position.distanceTo(bx.entity.position)>3.2){if(pf&&H.ensurePF(x._swid)){try{bx.pathfinder.setGoal(new pf.goals.GoalNear(a.position.x,a.position.y,a.position.z,2),true)}catch{}}}
      else{try{await bx.lookAt(a.position.offset(0,(a.height||1.6)*.8,0),true);bx.attack(a)}catch{}}await sleep(450)}try{x.pathfinder.setGoal(null)}catch{}};
  for(const j of online())enqueue(j,'Defending '+nm(i),async()=>{if(j!==i)say(j,'→ '+nm(i)+' ki madad ('+an+' se ladne)','info');const x=bot(j);if(!x)return;if(j!==i)await goTo(j,b.entity.position.floored(),3,15000,{noIntr:true,free:true});await fight(x)},true)}
function onDeath(i){const b=bot(i)||R(i).bot;const w=W[i];const dp=b&&b.entity?b.entity.position.clone():null;const dim=b?dimOf(b):'overworld';
  say(i,'💀 mar gaya'+(dp?' ('+dp.x.toFixed(0)+', '+dp.y.toFixed(0)+', '+dp.z.toFixed(0)+')':''),'err');if(!dp)return;
  const hs=online().filter(j=>j!==i&&bot(j)&&dimOf(bot(j))===dim).sort((a,c)=>bot(a).entity.position.distanceTo(dp)-bot(c).entity.position.distanceTo(dp));
  if(!hs.length){say(i,'saaman lene wala koi bot paas nahi','warn');return}const h=hs[0];
  say(h,'→ '+nm(i)+' ka saaman lene ja raha hai (kaam thodi der rokega)','info');
  enqueue(h,'Recovering '+nm(i)+' items',async()=>{await sleep(2500);const hb=bot(h);if(!hb)return;const before=new Map();hb.inventory.items().forEach(x=>before.set(x.name,(before.get(x.name)||0)+x.count));
    await goTo(h,dp.floored(),2,60000,{dig:true,noIntr:true,free:true});await collect(h,dp,12,12000);
    const give=[];for(const[n,c]of(()=>{const m=new Map();hb.inventory.items().forEach(x=>m.set(x.name,(m.get(x.name)||0)+x.count));return m})()){const d=c-(before.get(n)||0);if(d>0)give.push([n,d])}
    say(h,give.length?'saaman mila: '+give.map(g=>g[0]+' x'+g[1]).join(', '):'koi saaman nahi mila (despawn ho gaya?)','info');
    if(!give.length)return;
    for(let k=0;k<20&&!bot(i);k++)await sleep(1000);const vb=bot(i);if(!vb)return;
    await goTo(h,vb.entity.position.floored(),2,40000,{noIntr:true,free:true});await hb.lookAt(vb.entity.position.offset(0,1.2,0));
    for(const[n,c]of give){let left=c;for(const it of hb.inventory.items().filter(x=>x.name===n)){if(left<=0)break;const t=Math.min(left,it.count);try{await hb.toss(it.type,null,t);left-=t}catch{}await sleep(120)}}
    say(h,'✅ '+nm(i)+' ko saaman de diya','ok');
    enqueue(i,'Picking items',async()=>{await collect(i,bot(i).entity.position,10,9000)},false)},true)}
// main safety loop
setInterval(()=>{for(const i of online()){const b=bot(i),w=W[i],now=Date.now();if(!b||!b.entity)continue;const p=b.entity.position;
  if(!w.lastPos||p.distanceTo(w.lastPos)>0.4){w.lastPos=p.clone();w.lastMove=now;w.stuck=0}
  let en=false;try{en=enclosed(b)}catch{}
  if(!en&&!w.moving)w.safePos=p.floored();
  if(!en)w.encSince=0;else if(!w.encSince)w.encSince=now;
  if(en&&now-w.encSince>5000&&gmOf(b)!=='spectator'&&!w.jobRunning&&now-w.helpAt>25000){say(i,'chaaro taraf blocks - phans gaya','warn');callHelp(i,'blocks se ghira')}
  else if(w.moving&&now-w.lastMove>9000&&now-w.helpAt>25000){w.lastMove=now;if(++w.stuck>=2)callHelp(i,'raasta nahi mil raha')}}},1000);
// ------------------------------------------------------------ hooks / API
function hook(id,bot2){const i=ids().indexOf(id);if(i<0||i>=N)return;bot2._swid=id;
  bot2.on('death',()=>{try{onDeath(i)}catch{}});bot2.on('entityHurt',e=>{if(e===bot2.entity)try{onHurt(i)}catch{}});
  bot2.once('spawn',()=>{try{say(i,'ready ('+(gmOf(bot2)||'?')+')','ok')}catch{}});
  const orig=bot2.placeBlock.bind(bot2);bot2.placeBlock=async(ref,face,...a)=>{const r=await orig(ref,face,...a);try{if(S.run&&!S.run.stop&&!bot2._own){const q=ref.position.plus(face);(W[i].scaf=W[i].scaf||new Set()).add(q.x+','+q.y+','+q.z)}}catch{}return r}}
function schemInfo(){const sc=S.schem;if(!sc)return null;const M=metaOf(sc),mat={};sc.counts.forEach((c,k)=>{const m=M[k];if(m&&m.item)mat[m.item]=(mat[m.item]||0)+c*m.n});
  return{name:sc.name,w:sc.w,h:sc.h,l:sc.l,blocks:sc.blocks,materials:Object.entries(mat).sort((a,b)=>b[1]-a[1]).slice(0,60)}}
function list(){try{return fs.readdirSync(SDIR).filter(f=>/\.(schem|schematic|litematic|nbt)$/i.test(f))}catch{return[]}}
function loadFile(name){const f=path.join(SDIR,path.basename(name));S.schem=schem.load(fs.readFileSync(f),path.basename(name));SET.lastSchem=path.basename(name);saveSet();say(null,'Schematic loaded: '+S.schem.name+' '+S.schem.w+'x'+S.schem.h+'x'+S.schem.l+' ('+S.schem.blocks+' blocks)','ok');return schemInfo()}
if(SET.lastSchem)try{loadFile(SET.lastSchem)}catch{}
function state(after){const all=LG.getLines(),last=all.length?all[all.length-1].n:0,rs=after>last;const run=S.run;
  return{set:SET,schem:schemInfo(),files:list(),prompt:S.prompt&&{msg:S.prompt.msg,options:S.prompt.options},
    run:run&&{type:run.type,status:run.status,phase:run.phase,done:run.done,total:run.total,failed:run.failed.length,paused:run.paused,layer:run.stage!=null?Math.min(run.sc?run.sc.h:0,Math.floor(Math.max(0,run.stage)/2)+1):0,layers:run.sc?run.sc.h:0,secs:Math.round((Date.now()-run.t0)/1000),missing:run.missing},
    bots:[...Array(N).keys()].map(i=>{const r=R(i),b=bot(i);return{i,name:nm(i),user:(H.cfgs()[i]||{}).username||'',status:r?r.status:'off',ready:ready(i),job:W[i].job||'',gm:b?gmOf(b):'',hp:b?Math.round(b.health):null,food:b?b.food:null,pos:b?b.entity.position.floored().toString().replace(/[()]/g,''):'',dim:b?dimOf(b):''}}),
    logs:{lines:(rs?all:all.filter(x=>x.n>after)).slice(-300),last,reset:rs||after===0}}}
const readRaw=(q,max=200e6)=>new Promise((res,rej)=>{const a=[];let n=0;q.on('data',d=>{n+=d.length;if(n>max){rej(new Error('File too big'));q.destroy()}else a.push(d)});q.on('end',()=>res(Buffer.concat(a)));q.on('error',rej)});
async function handle(u,q,s,json,body){if(!u.startsWith('/api/swarm/'))return false;const qs=new URLSearchParams(q.url.split('?')[1]||''),act=u.slice(11);
  try{
  if(act==='state'){json(state(+qs.get('after')||0),200,{'Cache-Control':'no-store'});return true}
  if(act==='upload'&&q.method==='POST'){const nme=path.basename(qs.get('name')||'upload.schem').replace(/[^\w.\- ]/g,'_');if(!/\.(schem|schematic|litematic|nbt)$/i.test(nme))return json({error:'Supported: .schem .litematic .schematic .nbt'},400),true;
    const buf=await readRaw(q);fs.writeFileSync(path.join(SDIR,nme),buf);json({ok:1,info:loadFile(nme)});return true}
  const b=await body(q);
  if(act==='select'){json({ok:1,info:loadFile(b.name)});return true}
  if(act==='settings'){for(const k of['mode','op','fightPlayers','grindDist','yOffset','chest','netherPortal','endPortal'])if(k in b)SET[k]=b[k];if(b.flatten)SET.flatten={...SET.flatten,...b.flatten};saveSet();json({ok:1});return true}
  if(act==='build'||act==='flatten'||act==='grind'){if(b.settings){for(const k in b.settings)SET[k]=b.settings[k];saveSet()}await start(act,b);json({ok:1});return true}
  if(act==='stop'){stop();json({ok:1});return true}
  if(act==='pause'){if(S.run)S.run.paused=!!b.value;json({ok:1});return true}
  if(act==='answer'){json({ok:answer(String(b.choice||'stop'))});return true}
  if(act==='bot'){const i=+b.i;if(!(i>=0&&i<N))return json({error:'bad bot'},400),true;const bt=bot(i);
    if(b.action==='gm'){if(!bt)return json({error:'bot offline'},400),true;setGM(i,String(b.mode)).then(ok=>say(i,ok?'gamemode '+b.mode:'gamemode nahi badla (OP chahiye)',ok?'ok':'warn'));json({ok:1});return true}
    if(b.action==='goto'){enqueue(i,'Going to '+b.x+' '+b.y+' '+b.z,()=>goTo(i,mkV(+b.x,+b.y,+b.z),1,120000,{dig:true,tower:true,free:true}),true);json({ok:1});return true}
    if(b.action==='come'){const t=+b.target;enqueue(i,'Coming to '+nm(t),async()=>{const tb=bot(t);if(tb)await goTo(i,tb.entity.position.floored(),2,120000,{dig:true,free:true})},true);json({ok:1});return true}
    if(b.action==='regroup'){const on=online();for(const j of on.slice(1))enqueue(j,'Regroup',async()=>{const tb=bot(on[0]);if(tb)await goTo(j,tb.entity.position.floored(),3,120000,{dig:true,free:true})},true);json({ok:1});return true}
    if(b.action==='give'){const t=+b.target;if(bot(i)&&gmOf(bot(i))==='creative')supply(i,t,String(b.item),+b.count||64);json({ok:1});return true}
    if(b.action==='stopjob'){W[i].jobs=[];interrupt(i);json({ok:1});return true}
    if(b.action==='respawn'){try{bt&&bt.respawn()}catch{}json({ok:1});return true}
    if(b.action==='help'){callHelp(i,'panel se bulaya');json({ok:1});return true}}
  json({error:'bad'},400);return true}catch(e){json({error:e.message},500);return true}}
return{hook,handle,say,state,stop};
};
