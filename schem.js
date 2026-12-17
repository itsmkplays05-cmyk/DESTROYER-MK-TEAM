'use strict';
// Schematic loader: .schem (Sponge v1/v2/v3), .litematic, .schematic (old MCEdit), .nbt (vanilla structure).
// Result: {w,h,l,pal:[stateString],idx:Uint16Array (index = (y*l+z)*w+x, 0 = air), counts:[n per palette entry]}
const nbt=require('./nbt');
const AIR=/^(minecraft:)?(air|cave_air|void_air)(\[|$)/;
function finish(w,h,l,palRaw,raw,name){
  const map=new Map(),pal=['minecraft:air'],n=w*h*l,idx=new Uint16Array(n);
  for(let i=0;i<n;i++){const o=raw[i];if(o===0&&palRaw[0]===undefined){continue}
    let m=map.get(o);if(m===undefined){const s=palRaw[o];if(!s||AIR.test(s))m=0;else{m=pal.length;pal.push(s)}map.set(o,m)}idx[i]=m}
  const counts=new Array(pal.length).fill(0);for(let i=0;i<n;i++)counts[idx[i]]++;
  return{name,w,h,l,pal,idx,counts,blocks:n-counts[0]}}
const st=(Name,Pr)=>{const k=Pr?Object.keys(Pr).sort():[];return Name+(k.length?'['+k.map(x=>x+'='+Pr[x]).join(',')+']':'')};
function sponge(r,name){const v3=r.Blocks&&r.Blocks.Palette,P=v3?r.Blocks.Palette:r.Palette,D=v3?r.Blocks.Data:r.BlockData;
  if(!P||!D)throw new Error('Sponge schematic without block data');
  const w=r.Width,h=r.Height,l=r.Length,n=w*h*l,raw=new Uint16Array(n),pal=[];for(const k in P)pal[P[k]]=k;
  let p=0,i=0;while(i<n&&p<D.length){let v=0,s=0,b;do{b=D[p++];v|=(b&127)<<s;s+=7}while(b&128&&p<D.length);raw[i++]=v}
  if(pal[0]===undefined)pal[0]='minecraft:air';return finish(w,h,l,pal,raw,name)}
const COL=['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue','brown','green','red','black'];
const WOOD=['oak','spruce','birch','jungle','acacia','dark_oak'];
const OLD={grass:'grass_block',brick_block:'bricks',stonebrick:'stone_bricks',hardened_clay:'terracotta',noteblock:'note_block',snow_layer:'snow',snow:'snow_block',grass_path:'dirt_path',reeds:'sugar_cane',waterlily:'lily_pad',web:'cobweb',tallgrass:'grass',deadbush:'dead_bush',yellow_flower:'dandelion',red_flower:'poppy',lit_pumpkin:'jack_o_lantern',fence:'oak_fence',wooden_door:'oak_door',trapdoor:'oak_trapdoor',standing_sign:'oak_sign',wall_sign:'oak_wall_sign',wooden_slab:'oak_slab',double_wooden_slab:'oak_slab',fence_gate:'oak_fence_gate',wooden_button:'oak_button',wooden_pressure_plate:'oak_pressure_plate',quartz_block:'quartz_block',stone_slab:'stone_slab',double_stone_slab:'stone',stone_brick_stairs:'stone_brick_stairs',brick_stairs:'brick_stairs',nether_brick_fence:'nether_brick_fence',lit_furnace:'furnace',unlit_redstone_torch:'redstone_torch',lit_redstone_lamp:'redstone_lamp',melon_block:'melon',flowing_water:'air',water:'air',flowing_lava:'air',lava:'air'};
function legacy(r,name){let md;try{md=require('minecraft-data')('1.12.2')}catch{throw new Error('Old .schematic needs the minecraft-data package (npm install)')}
  const w=r.Width,h=r.Height,l=r.Length,n=w*h*l,B=r.Blocks,Dt=r.Data,A=r.AddBlocks,raw=new Uint16Array(n),pal=[],map=new Map();
  for(let i=0;i<n;i++){let id=B[i]&255;if(A){const a=A[i>>1];id|=((i&1)?(a>>4)&15:a&15)<<8}const m=Dt?Dt[i]&15:0,key=id*16+(id===35||id===95||id===159||id===160||id===171||id===251||id===252||id===5||id===17||id===162?m:0);
    let o=map.get(key);if(o===undefined){let s='minecraft:air';const b=md.blocks[id];if(id&&b){let nm=b.name;
      if(id===35)nm=COL[m]+'_wool';else if(id===95)nm=COL[m]+'_stained_glass';else if(id===160)nm=COL[m]+'_stained_glass_pane';else if(id===159)nm=COL[m]+'_terracotta';else if(id===171)nm=COL[m]+'_carpet';else if(id===251)nm=COL[m]+'_concrete';else if(id===252)nm=COL[m]+'_concrete_powder';
      else if(id===5)nm=(WOOD[m]||'oak')+'_planks';else if(id===17)nm=(WOOD[m&3]||'oak')+'_log';else if(id===162)nm=(WOOD[4+(m&1)]||'acacia')+'_log';else nm=OLD[nm]||nm;s='minecraft:'+nm}
      o=pal.length;pal.push(s);map.set(key,o)}raw[i]=o}
  return finish(w,h,l,pal,raw,name)}
function litematic(r,name){const regs=Object.values(r.Regions||{});if(!regs.length)throw new Error('Empty litematic');
  const info=regs.map(g=>{const sx=g.Size.x,sy=g.Size.y,sz=g.Size.z;return{g,ax:Math.abs(sx),ay:Math.abs(sy),az:Math.abs(sz),x0:sx<0?g.Position.x+sx+1:g.Position.x,y0:sy<0?g.Position.y+sy+1:g.Position.y,z0:sz<0?g.Position.z+sz+1:g.Position.z}});
  const mx=Math.min(...info.map(a=>a.x0)),my=Math.min(...info.map(a=>a.y0)),mz=Math.min(...info.map(a=>a.z0)),
    w=Math.max(...info.map(a=>a.x0+a.ax))-mx,h=Math.max(...info.map(a=>a.y0+a.ay))-my,l=Math.max(...info.map(a=>a.z0+a.az))-mz;
  const pal=['minecraft:air'],pm=new Map(),raw=new Uint16Array(w*h*l);
  for(const a of info){const P=(a.g.BlockStatePalette||[]).map(e=>st(e.Name,e.Properties)),bits=Math.max(2,Math.ceil(Math.log2(Math.max(1,P.length)))),S=a.g.BlockStates,mask=(1<<bits)-1,n=a.ax*a.ay*a.az;if(!S)continue;
    const loc=P.map(s=>{if(AIR.test(s))return 0;let m=pm.get(s);if(m===undefined){m=pal.length;pal.push(s);pm.set(s,m)}return m});
    for(let i=0;i<n;i++){const sb=i*bits,w32=sb>>5,off=sb&31;let v=S[w32]>>>off;if(off+bits>32)v|=(S[w32+1]||0)<<(32-off);v&=mask;const o=loc[v];if(!o)continue;
      const x=i%a.ax,z=((i/a.ax)|0)%a.az,y=(i/(a.ax*a.az))|0;raw[((y+a.y0-my)*l+(z+a.z0-mz))*w+(x+a.x0-mx)]=o}}
  const counts=new Array(pal.length).fill(0);for(let i=0;i<raw.length;i++)counts[raw[i]]++;
  return{name,w,h,l,pal,idx:raw,counts,blocks:raw.length-counts[0]}}
function structure(r,name){const[w,h,l]=r.size,P=r.palette.map(e=>st(e.Name,e.Properties)),raw=new Uint16Array(w*h*l);
  for(const b of r.blocks){const[x,y,z]=b.pos;raw[(y*l+z)*w+x]=b.state}return finish(w,h,l,P,raw,name)}
function load(buf,name){let r=nbt.parse(buf);
  if(r.Regions)return litematic(r,name);
  if(r.Schematic)r=r.Schematic;
  if(r.Palette||(r.Blocks&&r.Blocks.Palette))return sponge(r,name);
  if(r.palette&&r.blocks&&r.size)return structure(r,name);
  if(r.Blocks&&r.Width!=null)return legacy(r,name);
  throw new Error('Unknown schematic format (supported: .schem, .litematic, .schematic, .nbt)')}
// ---- block state -> placeable item ----
function parseState(s){const i=s.indexOf('[');const name=(i<0?s:s.slice(0,i)).replace(/^minecraft:/,'');const props={};if(i>=0)for(const kv of s.slice(i+1,-1).split(',')){const e=kv.indexOf('=');if(e>0)props[kv.slice(0,e)]=kv.slice(e+1)}return{name,props}}
const SKIP=new Set(['air','cave_air','void_air','water','lava','bubble_column','fire','soul_fire','nether_portal','end_portal','end_gateway','moving_piston','piston_head','structure_void','frosted_ice']);
const REN={wall_torch:'torch',soul_wall_torch:'soul_torch',redstone_wall_torch:'redstone_torch',redstone_wire:'redstone',tripwire:'string',kelp_plant:'kelp',tall_seagrass:'seagrass',bamboo_sapling:'bamboo',carrots:'carrot',potatoes:'potato',beetroots:'beetroot_seeds',wheat:'wheat_seeds',melon_stem:'melon_seeds',pumpkin_stem:'pumpkin_seeds',attached_melon_stem:'melon_seeds',attached_pumpkin_stem:'pumpkin_seeds',cocoa:'cocoa_beans',sweet_berry_bush:'sweet_berries',lava_cauldron:'cauldron',water_cauldron:'cauldron',powder_snow_cauldron:'cauldron',big_dripleaf_stem:'big_dripleaf',cave_vines:'glow_berries',cave_vines_plant:'glow_berries',weeping_vines_plant:'weeping_vines',twisting_vines_plant:'twisting_vines',tripwire_hook:'tripwire_hook'};
const FRAG=/torch|redstone_wire|repeater|comparator|rail|sign|banner|button|lever|pressure_plate|carpet|door|trapdoor|flower|sapling|tripwire|ladder|vine|_head|_skull|lantern|candle|_bed|cake|flower_pot|fern|grass|rose|tulip|orchid|bush|mushroom|coral_fan|frogspawn|moss_carpet|item_frame|painting|scaffolding_x/;
function toItem(s){const{name,props}=parseState(s);if(SKIP.has(name))return{skip:true};
  if(props.half==='upper'&&/door|tall_|large_fern|rose_bush|peony|lilac|sunflower/.test(name))return{upper:true,fragile:true,name,props};
  if(/_bed$/.test(name)&&props.part==='head')return{upper:true,fragile:true,name,props};
  let item=REN[name]||name.replace(/^(.*)_wall_(sign|hanging_sign|banner|head|skull)$/,'$1_$2');if(/^potted_/.test(item))item='flower_pot';
  let n=1;if(props.type==='double'&&/_slab$/.test(name))n=2;if(props.candles)n=+props.candles||1;if(props.pickles)n=+props.pickles||1;if(props.eggs)n=+props.eggs||1;
  return{name,props,item,n,fragile:FRAG.test(name),plain:!Object.keys(props).length}}
module.exports={load,parseState,toItem};
