/* Tranquilizer Visualizer — simulation, rendering and controls.
   A falling-sand style ecosystem that runs on any image, drawn as glowing cells.
   The heavy per-cell work runs in wasm/sim.c (compiled to WebAssembly, loaded from js/sim-wasm.js);
   the JavaScript versions here are the automatic fallback. */
(() => {
"use strict";

/* ───────────────────────── settings ───────────────────────── */
const DEFAULTS = {
  fadeSecs: 10, speed: 1, brush: 4,
  drip: 0.35, smear: 0.28, erode: 0.3, grow: 0.4, spread: 0.55, heat: 0.25, moss: 0.12, condense: 0.6, glitch: 0.08,
  heatFloor: false,
  imgScale: 0.96, dark: 0.1,
  detail: "normal", showMask: false, ripple: 0, dots: true, glow: 0.45, gap: 0.01, shade: 0.45, bloom: 0.75, grain: 0, soft: 0, ghost: 0.06,
};
const P = Object.assign({}, DEFAULTS);
try {
  const stored = JSON.parse(localStorage.getItem("pixeco-settings") || "{}");
  Object.assign(P, stored);
  if (stored._v !== 2){ for (const k of ["gap","soft","bloom","grain"]) P[k] = DEFAULTS[k]; }   // new look defaults
} catch (e) {}
P._v = 2;
if (![0.1,0.25,0.5,0.75,1,1.5,2,3,4].includes(P.speed)) P.speed = 1;
const saveSettings = () => { try { localStorage.setItem("pixeco-settings", JSON.stringify(P)); } catch (e) {} };

/* ───────────────────────── materials ───────────────────────── */
const EMPTY=0, SOLID=1, POWDER=2, WATER=3, GRASS=4, FIRE=5, SMOKE=6, STEAM=7, MOSS=8, EMBER=9, TAN=10, CHALK=11, WET=12,
      ASH=13, CHAR=14, SOIL=15, MUD=16, SANDSTONE=17, SAND=18, GLASS=19, PGAS=20, DYE=21, DYEL=22,
      LAVA=23, SNOW=24, SNOWP=25, ICE=26, FLOWER=27, OIL=28, SULPHUR=29, FUME=30, ACID=31, METAL=32, RUST=33, PETROL=34, WACID=35, MUSHROOM=36, CORRUPT=37, PVAPOR=38, FEMBER=39, ROOT=40, VINE=41, SLIME=42;
const NT=48, SUPPORT = new Uint8Array(NT), FLAM = new Float32Array(NT), DRIP = new Float32Array(NT), LOOSE = new Uint8Array(NT);
for (const t of [SOLID,POWDER,GRASS,MOSS,EMBER,TAN,CHALK,WET,ASH,CHAR,SOIL,MUD,SANDSTONE,SAND,GLASS,DYE,DYEL,SNOW,SNOWP,ICE,SULPHUR,METAL,RUST]) SUPPORT[t] = 1;
FLAM[GRASS]=0.55; FLAM[MOSS]=0.4; FLAM[TAN]=0.32; FLAM[PGAS]=0.7; FLAM[FLOWER]=0.5; FLAM[OIL]=0.75; FLAM[SULPHUR]=0.35; FLAM[PETROL]=0.95; FLAM[PVAPOR]=1.0; FLAM[MUSHROOM]=0.45; FLAM[ROOT]=0.5; FLAM[VINE]=0.55;
DRIP[SOLID]=1; DRIP[CHALK]=2.2; DRIP[WET]=2.6; DRIP[TAN]=0.6; DRIP[GRASS]=0.5; DRIP[EMBER]=1.3;
DRIP[SOIL]=2.0; DRIP[SANDSTONE]=2.0; DRIP[DYE]=1.6; DRIP[SNOW]=1.0; DRIP[METAL]=0.15; DRIP[RUST]=3.5; DRIP[SULPHUR]=0.6;
for (let t=0;t<NT;t++) LOOSE[t] = POWDER;
// cells handled by updSolid / updMoss (slow-changing): visited on a staggered 1-in-4 schedule
const SLOW = new Uint8Array(NT), DOZE = new Uint8Array(NT);
// cells that need special drawing (fading gases, oil sheen, glass, glitch); everything else just shows its colour
const RSPECIAL = new Uint8Array(NT), GLOWT = new Uint8Array(NT);
for (const t of [SOLID,GRASS,MOSS,EMBER,TAN,CHALK,WET,SOIL,SANDSTONE,DYE,SNOW,ICE,SULPHUR,METAL,RUST]) SLOW[t]=1;
for (const t of [POWDER,SAND,SNOWP,SLIME]) DOZE[t]=1;
SLOW[ROOT]=1; SLOW[VINE]=1;
for (const t of [SMOKE,STEAM,PGAS,FUME,OIL,PVAPOR,GLASS,CORRUPT,FIRE,SLIME]) RSPECIAL[t]=1;
// how the step may skip a cell on three ticks out of four: 1 always (slow-changing), 2 while trapped (life 0), 3 while dozing (life 1)
const SKIPK=new Uint8Array(NT);
for (const t of [LAVA,ACID,MUSHROOM,FEMBER]) GLOWT[t]=1;
// air resistance: how much each falling material sways sideways in the breeze
const DRIFT = new Float32Array(NT);
DRIFT[SNOWP]=0.45; DRIFT[ASH]=0.4; DRIFT[FEMBER]=0.4; DRIFT[WATER]=0.14; DRIFT[WACID]=0.16; DRIFT[POWDER]=0.07; DRIFT[SAND]=0.05;   // loose material that has settled is checked less often
LOOSE[WET] = WATER; LOOSE[SANDSTONE] = SAND; LOOSE[DYE] = DYEL; LOOSE[SNOW] = SNOWP;

const pack = (r,g,b) => ((255<<24) | ((b&255)<<16) | ((g&255)<<8) | (r&255)) >>> 0;
const R = c => c & 255, G = c => (c>>>8) & 255, B = c => (c>>>16) & 255;
const scale = (c,f) => pack(Math.min(255,R(c)*f), Math.min(255,G(c)*f), Math.min(255,B(c)*f));
const mix = (a,b,t) => pack(R(a)+(R(b)-R(a))*t, G(a)+(G(b)-G(a))*t, B(a)+(B(b)-B(a))*t);

const WATERC = [pack(10,120,210), pack(25,140,225), pack(12,98,188), pack(45,158,232), pack(8,110,200)];
const STEAMC = [pack(222,240,236), pack(160,228,218), pack(92,206,194), pack(236,236,230), pack(200,236,228)];
const SMOKEC = [pack(150,150,152), pack(112,112,118), pack(186,186,180), pack(90,92,96)];
const MOSSC  = [pack(40,140,62), pack(64,166,64), pack(30,118,58), pack(108,150,46), pack(178,118,44), pack(204,140,58), pack(52,150,82)];
const ASHC   = [pack(150,150,148), pack(122,122,124), pack(178,176,172), pack(100,100,102)];
const LAVAC  = [pack(150,18,10), pack(186,28,12), pack(214,52,14), pack(120,14,10), pack(236,96,22), pack(170,22,12)];
const FLOWERC= [pack(196,156,255), pack(112,236,240), pack(255,214,40)];   // lilac, aqua, sunflower
const ACIDC  = [pack(120,255,40), pack(160,255,64), pack(84,222,30), pack(196,255,112)];
const FUMEC  = [pack(196,212,62), pack(156,192,52), pack(214,222,96), pack(176,200,70)];
const WACIDC = [pack(196,232,64), pack(170,222,52), pack(214,240,96)];   // sickly lime, easy to tell from water
const MUSHC  = [pack(236,226,196), pack(214,236,226), pack(170,240,226), pack(246,214,186)];
const SOILC  = pack(92,62,38);
const rotRGB = c => pack(G(c), B(c), R(c));
const RAINBOW = Array.from({length:48}, (_,n)=>{ const h=n/48*6, k=v=>Math.round(255*Math.max(0,Math.min(1,Math.abs(((h+v)%6)-3)-1))); return pack(k(0),k(4),k(2)); });
const ROOTC  = [pack(218,214,200), pack(200,196,184), pack(232,228,214)];
const VINEC  = [pack(58,150,70), pack(84,170,72), pack(46,128,60)];
const FIREC  = [pack(140,16,12), pack(214,28,20), pack(250,92,28), pack(255,160,64), pack(255,232,186)];

/* ───────────────────────── rng ───────────────────────── */
let seed = (Math.random()*4294967295) >>> 0 || 1;
// fast random numbers: a large pre-filled table read in sequence (cheaper than computing one per call)
const RTN = 1<<20, RT = new Float32Array(RTN); let rti = 0;
for (let k=0;k<RTN;k++){ seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; RT[k] = (seed >>> 0) / 4294967296; }
const rnd = () => RT[rti = (rti + 1) & (RTN-1)];
const pick = a => a[(rnd()*a.length)|0];
const jit = (c, amt) => { const f = 1 + (rnd()-0.5)*amt; return pack(Math.min(255,R(c)*f), Math.min(255,G(c)*f), Math.min(255,B(c)*f)); };
const DX = [-1,0,1,-1,1,-1,0,1], DY = [-1,-1,-1,0,0,1,1,1];

/* ───────────────────────── WebAssembly core ───────────────────────── */
// The per-cell simulation and pixel painting run in a small C module compiled to WebAssembly (wasm/sim.c).
// The grids live in its memory and JavaScript views them directly, so events, brushes and masking work on the same data.
// If WebAssembly is unavailable or blocked, everything runs on the JavaScript versions below instead.
let SIM=null, SIMbuf=null, HSv=null, PRv=null, SPKv=null;
async function bootWasm(){
  try {
    if (new URLSearchParams(location.search).has("js")) return false;   // ?js forces the JavaScript engine (for comparison)
    const src = window.SIM_WASM_B64 || (typeof SIM_WASM_B64_INLINE!=="undefined" ? SIM_WASM_B64_INLINE : "");
    if (!src || typeof WebAssembly!=="object") return false;
    const bin = Uint8Array.from(atob(src), c=>c.charCodeAt(0));
    const { instance } = await WebAssembly.instantiate(bin, { env: { pow: Math.pow } });
    const e = instance.exports; e.init();
    const buf = e.memory.buffer;
    // share the material tables and the random-number table
    new Uint8Array(buf, e.p_SUPPORT(), NT).set(SUPPORT); new Uint8Array(buf, e.p_LOOSE(), NT).set(LOOSE);
    new Uint8Array(buf, e.p_SLOW(), NT).set(SLOW);       new Uint8Array(buf, e.p_DOZE(), NT).set(DOZE);
    new Uint8Array(buf, e.p_RSPECIAL(), NT).set(RSPECIAL); new Uint8Array(buf, e.p_GLOWT(), NT).set(GLOWT);
    new Float32Array(buf, e.p_FLAM(), NT).set(FLAM);     new Float32Array(buf, e.p_DRIP(), NT).set(DRIP); new Float32Array(buf, e.p_DRIFT(), NT).set(DRIFT);
    const rt = new Float32Array(buf, e.p_RT(), RTN); for (let k=0;k<RTN;k++) rt[k]=RT[(k*7919+13)&(RTN-1)];   // same numbers, different order
    const wr = new Int8Array(buf, e.p_wind(), 2048); wr.set(windRow); windRow = wr;
    HSv = new Int32Array(buf, e.p_HS(), 8); PRv = new Float64Array(buf, e.p_PR(), 16); SPKv = new Float32Array(buf, e.p_SPK(), 6*4096);
    SIM = e; SIMbuf = buf;
    return true;
  } catch (err) { console.warn("WebAssembly core unavailable, using JavaScript:", err); SIM=null; return false; }
}
function simParams(){
  PRv[0]=P.drip; PRv[1]=P.moss; PRv[2]=P.grow; PRv[3]=P.spread; PRv[4]=P.heat; PRv[5]=P.erode; PRv[6]=P.condense;
  PRv[7]=wildfire; PRv[8]=mossBoost; PRv[9]=maskIdx.length>0 ? 1 : 0;
}
const pushHeat = () => { HSv[0]=hotCount; HSv[1]=heatY0; HSv[2]=heatY1; };
const pullHeat = () => { hotCount=HSv[0]; heatY0=HSv[1]; heatY1=HSv[2]; };

/* ───────────────────────── world ───────────────────────── */
let W=480, H=320, N=W*H;
let type, col, life, stamp, srcType, srcCol, out, imgData;
let tick=0, mark=1, floorY=0, reveal=0, revealedRows=0, running=true, holding=false;
let windRow = new Int8Array(2048), fumeCount=0, lastFumes=0, rippleEv=0, ripplePh=0, rippleBuf=null, rainDur=1, rainSeed=0, rainTicks=0, mossBoost=0, sparks=[], streaks=[], eruption=null, vents=[], wildfire=0;
let sourceImage=null, drawMode=false;

const small = document.createElement("canvas"), sctx = small.getContext("2d");
const bloomC = document.createElement("canvas"), bctx = bloomC.getContext("2d");
const glowC = document.createElement("canvas"), gctx = glowC.getContext("2d");
const glowB = document.createElement("canvas"), gbctx = glowB.getContext("2d");
let gData, gout;
const bloomH=document.createElement("canvas"), bhctx=bloomH.getContext("2d");
const glowH=document.createElement("canvas"), g2ctx=glowH.getContext("2d");
const glowQ=document.createElement("canvas"), g4ctx=glowQ.getContext("2d");
let heat, hotCount=0, heatY0=0, heatY1=4096, mask, mT, mC, mL, maskIdx=new Int32Array(0), maskDirty=false;

function alloc(w,h){
  W=w; H=h; N=W*H;
  if (SIM){
    if (N > SIM.maxn()) throw new Error("grid too large for the WebAssembly core");
    const b=SIMbuf, e=SIM;
    type=new Uint8Array(b,e.p_type(),N); col=new Uint32Array(b,e.p_col(),N); life=new Int16Array(b,e.p_life(),N);
    stamp=new Uint8Array(b,e.p_stamp(),N); heat=new Uint8Array(b,e.p_heat(),N);
    srcType=new Uint8Array(b,e.p_srcType(),N); srcCol=new Uint32Array(b,e.p_srcCol(),N);
    for (const a of [type,col,life,stamp,heat,srcType,srcCol]) a.fill(0);
  } else {
    type=new Uint8Array(N); col=new Uint32Array(N); life=new Int16Array(N); stamp=new Uint8Array(N); heat=new Uint8Array(N);
    srcType=new Uint8Array(N); srcCol=new Uint32Array(N);
  }
  hotCount=0;
  small.width=W; small.height=H; bloomC.width=W; bloomC.height=H;
  glowC.width=W; glowC.height=H; glowB.width=W; glowB.height=H;
  bloomH.width=Math.max(1,W>>1); bloomH.height=Math.max(1,H>>1); glowH.width=bloomH.width; glowH.height=bloomH.height;
  glowQ.width=Math.max(1,W>>2); glowQ.height=Math.max(1,H>>2);
  if (SIM){
    const b=SIMbuf, e=SIM;
    gData = new ImageData(new Uint8ClampedArray(b, e.p_gout(), N*4), W, H); gout = new Uint32Array(b, e.p_gout(), N);
    mask=new Uint8Array(b,e.p_mask(),N); mT=new Uint8Array(b,e.p_mT(),N); mC=new Uint32Array(b,e.p_mC(),N); mL=new Int16Array(b,e.p_mL(),N);
    for (const a of [gout,mask,mT,mC,mL]) a.fill(0);
    imgData = new ImageData(new Uint8ClampedArray(b, e.p_out(), N*4), W, H); out = new Uint32Array(b, e.p_out(), N);
  } else {
    gData = gctx.createImageData(W,H); gout = new Uint32Array(gData.data.buffer);
    mask=new Uint8Array(N); mT=new Uint8Array(N); mC=new Uint32Array(N); mL=new Int16Array(N);
    imgData = sctx.createImageData(W,H); out = new Uint32Array(imgData.data.buffer);
  }
  maskIdx=new Int32Array(0);
  const stg=document.getElementById("st-grid");
  stg.textContent = `${W}×${H}` + (SIM ? " WASM" : "") + (GLR ? "+GL" : "");
  stg.title = (SIM ? "Simulation: WebAssembly" : "Simulation: JavaScript") + " · " + (GLR ? "Drawing: WebGL2" : "Drawing: canvas");
}

function classify(r,g,b){
  const mx=Math.max(r,g,b), mn=Math.min(r,g,b), v=mx/255, s = mx ? (mx-mn)/mx : 0;
  if (v < P.dark) return EMPTY;
  if (s < 0.16) return v > 0.8 ? SNOWP : v > 0.5 ? METAL : SOLID;   // white → snow, light grey → metal, grey → rock
  let h; const d = mx-mn || 1;
  if (mx===r) h = ((g-b)/d + 6) % 6; else if (mx===g) h = (b-r)/d + 2; else h = (r-g)/d + 4;
  h *= 60;
  if (h>=75 && h<170) return v>0.18 ? GRASS : SOLID;              // greens
  if (h>=170 && h<265) return v>0.55 ? WATER : ICE;              // light blues → water, dark blues → ice
  if ((h>=290 || h<15) && s<0.55 && v>0.55) return SLIME;         // soft, pastel pinks → slime
  if (h>=290 && h<345) return PGAS;                               // magentas → flammable gas
  if (h>=265 && h<290) return DYE;                                // purples → dye
  if (h<15 || h>=345){                                            // reds
    if (s>0.45 && v>0.4) return v>0.78 ? EMBER : PETROL;          // bright red smoulders, deep red is petrol
    return v<0.5 ? SOIL : TAN;
  }
  // 15–75°: oranges, browns, tans, yellows
  if (v < 0.28) return OIL;                                       // very dark browns → oil
  if (v < 0.5) return SOIL;                                       // browns
  if (h<42 && s>0.6 && v>0.75) return EMBER;                      // vivid orange: hot
  if (h>=42 && s>0.5 && v>0.75) return SULPHUR;                   // bright yellow → sulphur
  if (h>=42 && s>0.3) return SANDSTONE;                           // ochre / dull yellow → sand
  return TAN;                                                     // tans, skin, beige, rust
}

/* Fit the picture into the grid, bottom-aligned and centred */
function layoutImage(){
  srcType.fill(0); srcCol.fill(0);
  if (!sourceImage) return;
  const iw = sourceImage.width, ih = sourceImage.height, asp = iw/ih;
  let th = Math.round(H*P.imgScale), tw = Math.round(th*asp);
  if (tw > W*0.96){ tw = Math.round(W*0.96); th = Math.round(tw/asp); }
  tw = Math.max(1,tw); th = Math.max(1,th);
  // step-down resample for quality
  let cur = sourceImage, cw = iw, ch = ih;
  while (cw/2 > tw*1.5 && ch/2 > th*1.5){
    const c = document.createElement("canvas"); cw = Math.round(cw/2); ch = Math.round(ch/2);
    c.width=cw; c.height=ch; const x=c.getContext("2d"); x.imageSmoothingQuality="high"; x.drawImage(cur,0,0,cw,ch); cur=c;
  }
  const c = document.createElement("canvas"); c.width=tw; c.height=th;
  const x = c.getContext("2d"); x.imageSmoothingQuality="high"; x.drawImage(cur,0,0,tw,th);
  const px = x.getImageData(0,0,tw,th).data;
  const x0 = (W-tw)>>1, y0 = H-th;
  for (let y=0;y<th;y++) for (let xx=0;xx<tw;xx++){
    const k=(y*tw+xx)*4, a=px[k+3]/255;
    const r=px[k]*a, g=px[k+1]*a, b=px[k+2]*a;
    const t = classify(r,g,b); if (!t) continue;
    const i=(y0+y)*W + x0+xx;
    srcType[i]=t; srcCol[i]=jit(pack(r,g,b), 0.1);
  }
}

function revealRowsTo(r){
  r = Math.min(H, r);
  for (let y=revealedRows; y<r; y++){
    const row=y*W;
    for (let x=0;x<W;x++){ const i=row+x; if (srcType[i] && !type[i]){ type[i]=srcType[i]; col[i]=srcCol[i]; life[i]=0; } }
  }
  if (r > revealedRows) revealedRows = r;
}

function restart(){
  type.fill(0); life.fill(0); stamp.fill(0); heat.fill(0); hotCount=0; heatY0=0; heatY1=4096; sparks=[]; streaks=[]; eruption=null; vents=[]; wildfire=0; rainTicks=0; mossBoost=0; tick=0;
  layoutImage();
  if (mask){ for (let i=0;i<N;i++) if (mask[i]){ mT[i]=srcType[i]; mC[i]=srcCol[i]; mL[i]=0; } maskDirty=true; }
  revealedRows=0;
  const mode = drawMode ? "instant" : document.getElementById("intro").value;
  if (mode==="instant"){ revealRowsTo(H); reveal=H; floorY=H; holding=false; }
  else { reveal=0; floorY=0; holding = (mode==="hold"); }
}

/* ───────────────────────── simulation ───────────────────────── */
function swap(i,j){
  let t=type[i]; type[i]=type[j]; type[j]=t;
  t=col[i]; col[i]=col[j]; col[j]=t;
  t=life[i]; life[i]=life[j]; life[j]=t;
  t=heat[i]; heat[i]=heat[j]; heat[j]=t;
  stamp[i]=mark; stamp[j]=mark;
}
function nbr(x,y,bottom){
  const r=(rnd()*8)|0, nx=x+DX[r], ny=y+DY[r];
  if (nx<0||nx>=W||ny<0||ny>=bottom) return -1;
  return ny*W+nx;
}
function setFire(i, l){ type[i]=FIRE; life[i]=l || (25+rnd()*55)|0; col[i]=fireCol(life[i]); stamp[i]=mark; }
const charCol = () => rnd()<0.25 ? jit(pack(160,42,18),0.4) : jit(pack(30,24,21),0.5);
const glassCol = c => jit(mix(pack(150,214,224), c, 0.18), 0.05);   // pale aqua, barely tinted by what it was
const lighten = c => scale(c, 1.3);
const rustCol = c => jit(mix(c, rnd()<0.5 ? pack(184,82,30) : pack(150,58,24), 0.75), 0.12);
const stoneCol = () => jit(pack(74,72,70),0.3);
const meltCol = () => jit(mix(pick(WATERC), pack(220,236,246), 0.25), 0.1);
const iceCol = () => jit(pack(186,226,242),0.12);
function ignite(i){
  const t=type[i];
  if (t===TAN){ type[i]=CHAR; life[i]=(60+rnd()*90)|0; col[i]=charCol(); stamp[i]=mark; return; }
  if (t===PGAS || t===PVAPOR){ flash(i); return; }
  if (t===OIL){ setFire(i,(45+rnd()*55)|0); return; }
  if (t===PETROL){ setFire(i,(14+rnd()*22)|0); col[i]=FIREC[4]; return; }
  if (t===SULPHUR){
    setFire(i,(18+rnd()*25)|0); col[i]=jit(pack(110,120,255),0.2);   // sulphur burns blue
    const y=(i/W)|0, x=i-y*W;
    for (let n=0;n<3;n++){ const nx=x+((rnd()*3)|0)-1, ny=y-1-((rnd()*2)|0); if (nx<0||nx>=W||ny<0) continue; const k=ny*W+nx; if (type[k]===EMPTY){ type[k]=FUME; col[k]=pick(FUMEC); life[k]=(260+rnd()*340)|0; stamp[k]=mark; } else if (type[k]===STEAM||type[k]===WATER){ type[k]=WACID; col[k]=jit(pick(WACIDC),0.1); life[k]=(400+rnd()*400)|0; stamp[k]=mark; } }
    return;
  }
  setFire(i);
}
function flash(i){
  setFire(i,(16+rnd()*22)|0); col[i]=FIREC[4];
  const y=(i/W)|0, x=i-y*W;
  for (let n=0;n<7;n++){
    const nx=x+((rnd()*5)|0)-2, ny=y+((rnd()*5)|0)-2;
    if (nx<0||nx>=W||ny<0||ny>=floorY) continue;
    const k=ny*W+nx, tk=type[k];
    if (tk===EMPTY||tk===SMOKE) setFire(k,(5+rnd()*12)|0);
    else if (tk===PVAPOR) ignite(k);
    else if (FLAM[tk] && tk!==PGAS && rnd()<0.3) ignite(k);
  }
}
function fireCol(l){
  const k = l>55?4 : l>38?3 : l>24?2 : l>12?1 : 0;
  return jit(FIREC[k], 0.18);
}
const gasAt = k => { const t=type[k]; return t===EMPTY || t===SMOKE || t===STEAM || t===FUME || t===PVAPOR || (t===PGAS && life[k]>0); };

const GRASS_TIP = pack(168,208,84);
const SR = 4;   // solids, grass and moss are updated on every 4th step (staggered); their rates are scaled to match
// roots and vines: hang down from moss on overhangs, wander, fork, drink water, burn
function updRoot(i,x,y,bottom,t){
  const up = y>0 ? type[i-W] : 1, ul = (y>0&&x>0) ? type[i-W-1] : 0, ur = (y>0&&x<W-1) ? type[i-W+1] : 0;
  const held = v => v===ROOT || v===VINE || SUPPORT[v];
  if (!held(up) && !held(ul) && !held(ur)){ type[i]=POWDER; life[i]=0; return; }   // cut loose: falls
  let L=life[i];
  if (L<=0) return;
  if (y+1<bottom && type[i+W]===WATER){ type[i+W]=EMPTY; life[i]=L=Math.min(80,L+6); }   // drinks
  if (rnd() > SR*0.05*(0.4+P.grow)) {
    if (rnd()<SR*0.03){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]===EMPTY && y>0 && held(type[i-W+d])) swap(i,i+d); }  // tip twitches
    return;
  }
  if (y+1>=bottom){ life[i]=0; return; }
  const r=rnd(), dx = r<0.22 ? -1 : r>0.78 ? 1 : 0, nx=x+dx;
  life[i]=0;
  if (nx<0||nx>=W) return;
  const k=i+W+dx;
  if (type[k]!==EMPTY){ if (t===VINE && L>2) curlVine(i,x,y); return; }
  type[k]=t; life[k]=L-1; stamp[k]=mark;
  col[k] = t===ROOT ? jit(pick(ROOTC),0.06) : jit(pick(VINEC),0.1);
  if (L>8 && rnd()<0.05){ const f=i+W-dx; if (f!==k && x-dx>=0 && x-dx<W && type[f]===EMPTY){ type[f]=t; life[f]=(L*0.6)|0; col[f]=col[k]; stamp[f]=mark; } }   // fork
  if (t===VINE && L-1===0) curlVine(k,nx,y+1);
}
function curlVine(i,x,y){   // a little hook at the end of a vine
  const d = rnd()<0.5?-1:1;
  if (x+2*d<0||x+2*d>=W||y<1) return;
  const a=i+d, b=i+2*d, c=i+2*d-W;
  if (type[a]===EMPTY){ type[a]=VINE; col[a]=jit(pick(VINEC),0.1); life[a]=0; stamp[a]=mark;
    if (type[b]===EMPTY){ type[b]=VINE; col[b]=jit(pick(VINEC),0.1); life[b]=0; stamp[b]=mark;
      if (type[c]===EMPTY){ type[c]=VINE; col[c]=jit(pick(VINEC),0.1); life[c]=0; stamp[c]=mark; } } }
}
function updGrass(i,x,y,bottom){
  const L=life[i];
  if (L>0 && y>0 && rnd() < SR*0.035*(0.4+P.grow)){    // only the tip of a stem keeps growing
    const r=rnd(), dx = r<0.12 ? -1 : r>0.88 ? 1 : 0, nx=x+dx;
    life[i]=0;
    if (nx>=0 && nx<W){
      const u=i-W+dx;
      if (type[u]===EMPTY){
        type[u]=GRASS; life[u]=L-1; col[u]=jit(mix(col[i], GRASS_TIP, 0.14),0.06); stamp[u]=mark;
        if (L-1===0 && y>1 && rnd()<0.04 && type[u-W]===EMPTY){ type[u-W]=FLOWER; col[u-W]=jit(pick(FLOWERC),0.08); life[u-W]=0; stamp[u-W]=mark; }
      }
    }
  }
  if (y+1<bottom && type[i+W]===EMPTY && rnd() < SR*P.drip*0.006){ type[i]=POWDER; swap(i,i+W); }   // only falls if cut loose
}
// is there a decent lump of solid ground under this cell (not a stray floating pixel)?
function solidBase(i){
  const y=(i/W)|0, x=i-y*W; let n=0;
  for (let dy=1; dy<=3; dy++){ const yy=y+dy; if (yy>=floorY) { n+=5; continue; }
    for (let dx=-2; dx<=2; dx++){ const xx=x+dx; if (xx<0||xx>=W) continue; const t=type[yy*W+xx]; if (SUPPORT[t] && t!==GRASS && t!==FLOWER) n++; } }
  return n >= 11;
}
function sproutStem(u, len){ type[u]=GRASS; col[u]=jit(pack(46,146,62),0.25); life[u]=len; stamp[u]=mark; }

function updSolid(i,x,y,bottom,t){
  if (t===GRASS){ updGrass(i,x,y,bottom); return; }
  if (t===ROOT||t===VINE){ updRoot(i,x,y,bottom,t); return; }
  if (y+1<bottom){
    const j=i+W, tj=type[j];
    if (tj===EMPTY){
      if (rnd() < SR*P.drip*DRIP[t]*0.012){ type[i]=LOOSE[t]; swap(i,j); return; }
    } else {
      // edges slump outward into piles
      const d = rnd()<0.5?-1:1, nx=x+d;
      if (nx>=0 && nx<W && type[j+d]===EMPTY && type[i+d]===EMPTY && rnd() < SR*P.drip*DRIP[t]*0.004){ type[i]=LOOSE[t]; swap(i,j+d); return; }
    }
  }
  if (t===TAN){
    { const j=nbr(x,y,bottom); if (j>=0){                                                                    // soaking
      if ((type[j]===WATER||type[j]===MUD) && life[i]<30000) life[i]+=8;
      else if (type[j]===TAN && life[j]>life[i]+2) life[i]+=2;                                              // wicks along the wood
    } }
    if (life[i]>50){
      if (y>0 && type[i-W]===EMPTY && rnd()<SR*0.006){ const u=i-W; type[u]=MUSHROOM; col[u]=jit(pick(MUSHC),0.06); life[u]=0; stamp[u]=mark; }
      if (rnd()<SR*0.000275){ type[i]=SOIL; col[i]=jit(mix(col[i], SOILC, 0.7),0.08); life[i]=0; return; }   // rotted through
    }
  }
  if ((t===SOIL||t===MUD) && y>0 && type[i-W]===EMPTY && rnd()<SR*0.00004){ const u=i-W; let wet=false; for (let k=0;k<8&&!wet;k++){ const nx=x+DX[k], ny=y+DY[k]; if (nx>=0&&nx<W&&ny>=0&&ny<bottom && (type[ny*W+nx]===WATER||type[ny*W+nx]===MUD)) wet=true; } if (wet){ type[u]=MUSHROOM; col[u]=jit(pick(MUSHC),0.06); life[u]=0; } }
  if (t===SOIL && y>0 && type[i-W]===EMPTY && rnd() < SR*0.000075*P.moss){ type[i]=MOSS; col[i]=mix(jit(pick(MOSSC),0.2), col[i], 0.2); life[i]=0; return; }
  if (t===RUST){
    if (life[i]>0) life[i]-=SR;                                                   // still wet: spreads quickly
    if (rnd() < SR*(life[i]>0 ? 0.05 : 0.004)){ const j=nbr(x,y,bottom); if (j>=0 && type[j]===METAL && !mask[j]){ type[j]=RUST; col[j]=rustCol(col[j]); life[j]=Math.max(0,life[i]-40); } }
  }
  if (t===SNOW && rnd()<SR*0.05){ const j=nbr(x,y,bottom); if (j>=0 && type[j]===WATER){ type[j]=ICE; col[j]=iceCol(); } }
  if (t===DYE && rnd()<SR*0.05){ const j=nbr(x,y,bottom); if (j>=0 && type[j]===WATER) col[j]=mix(col[j],col[i],0.35); }
  if (t===EMBER && P.heat>0 && y>0 && type[i-W]===EMPTY && rnd() < SR*P.heat*0.004) setFire(i-W, (15+rnd()*35)|0);
}

function updChar(i,x,y,bottom){
  const L=life[i]-1;
  if (L<=0){ // burnt-out wood: mostly goes up as smoke, some is left as ash
    const r=rnd();
    if (r<0.3){ type[i]=ASH; col[i]=jit(pick(ASHC),0.15); life[i]=0; }
    else if (r<0.85){ type[i]=SMOKE; col[i]=pick(SMOKEC); life[i]=(60+rnd()*90)|0; }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  if ((L&3)===0) col[i]=charCol();
  if (y>0 && type[i-W]===EMPTY && rnd() < 0.03+0.08*P.spread) setFire(i-W,(6+rnd()*16)|0);
  if (y+2<bottom && type[i+W]===EMPTY && rnd()<0.006) dropEmber(i+W);
  if (rnd()<0.3){ const j=nbr(x,y,bottom); if (j>=0){ const f=FLAM[type[j]]; if (f && rnd()<f*P.spread*1.1) ignite(j); } }
  if (y+1<bottom && gasAt(i+W) && rnd()<0.03) swap(i,i+W);
}
function updAsh(i,x,y,bottom){
  if (y+1>=bottom) return;
  const j=i+W;
  if (type[j]===FIRE && y>0 && type[i-W]===EMPTY && rnd()<0.3){ swap(i,i-W); return; } // lifted by heat
  if (gasAt(j)){ if (rnd()<0.6) swap(i, fallTarget(i,x,y,ASH)); return; }
  if (rnd()<0.5){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
function updMud(i,x,y,bottom){
  if (y>0 && type[i-W]===EMPTY && rnd()<0.00004){ const u=i-W; type[u]=MUSHROOM; col[u]=jit(pick(MUSHC),0.06); life[u]=0; }
  if (y>0 && type[i-W]===EMPTY && rnd() < 0.00045*P.moss){ type[i]=MOSS; col[i]=mix(jit(pick(MOSSC),0.2), col[i], 0.2); life[i]=0; return; }
  if (y+1>=bottom) return;
  const j=i+W;
  if ((gasAt(j)||type[j]===WATER) && rnd()<0.22){ swap(i,j); return; }
  if (rnd()<0.04){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
function updDye(i,x,y,bottom){
  if (rnd()<0.15){ const j=nbr(x,y,bottom); if (j>=0 && type[j]===WATER){ col[j]=mix(col[j],col[i],0.4); if (rnd()<0.08){ type[i]=WATER; col[i]=mix(pick(WATERC),col[i],0.6); return; } } }
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ if (rnd()<0.6) swap(i,j); return; }
    if (rnd()<0.35){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.08){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]===EMPTY) swap(i,i+d); }
}
function updPGas(i,x,y,bottom){
  let L=life[i];
  if (L===0){ // trapped in the picture until something opens it up
    if (rnd()<SR*0.006 && ((y>0&&type[i-W]===EMPTY) || (x>0&&type[i-1]===EMPTY) || (x<W-1&&type[i+1]===EMPTY) || (y+1<bottom&&type[i+W]===EMPTY)))
      life[i]=(400+rnd()*700)|0;
    return;
  }
  if (--L<=0){ type[i]=EMPTY; return; }
  life[i]=L;
  if (y>0 && rnd()<0.45){
    const dx=((rnd()*3)|0)-1, nx=x+dx;
    if (nx>=0&&nx<W){ const k=i-W+dx; if (type[k]===EMPTY){ swap(i,k); return; } }
  }
  if (rnd()<0.5){ const dx=rnd()<0.5?-1:1, nx=x+dx; if (nx>=0&&nx<W && type[i+dx]===EMPTY) swap(i,i+dx); }
}

function steamBlast(cx,cy,bottom){
  const r=4+((rnd()*2)|0);
  for (let dy=-r;dy<=r;dy++) for (let dx=-r;dx<=r;dx++){
    if (dx*dx+dy*dy>r*r) continue;
    const x=cx+dx, y=cy+dy; if (x<0||x>=W||y<0||y>=bottom) continue;
    const i=y*W+x; if (mask[i]) continue;
    const t=type[i];
    if (t===EMPTY||t===WATER||t===SNOW||t===SNOWP||t===ICE||t===SMOKE){ if (rnd()<0.85){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(90+rnd()*140)|0; } }
    else if ((SUPPORT[t] || t===LAVA) && t!==GLASS && rnd()<0.4){
      const sp=0.5+rnd()*0.6;
      sparks.push({ x, y, vx:dx*0.35*sp+(rnd()-0.5), vy:dy*0.3*sp-1.2-rnd()*1.8, l:300, debris:true, c: t===LAVA ? stoneCol() : col[i] });
      type[i]=EMPTY;
    }
  }
}
function updLava(i,x,y,bottom){
  if (rnd()<0.5){
    const j=nbr(x,y,bottom);
    if (j>=0){
      const tj=type[j];
      if (tj===WATER || (tj===WET && rnd()<0.3)){ type[i]=SOLID; col[i]=stoneCol(); addHeat(i,150); type[j]=STEAM; col[j]=pick(STEAMC); life[j]=(60+rnd()*90)|0; stamp[j]=mark; return; }
      if (tj===SNOW||tj===SNOWP||tj===ICE){
        if (rnd()<0.35){ const jy=(j/W)|0; type[i]=SOLID; col[i]=stoneCol(); steamBlast(j-jy*W, jy, bottom); return; }
        type[j]=WATER; col[j]=meltCol(); stamp[j]=mark; if (rnd()<0.3){ type[i]=SOLID; col[i]=stoneCol(); return; } }
      else if (FLAM[tj] && rnd()<0.3) ignite(j);
      else if ((tj===SAND||tj===SANDSTONE) && rnd()<0.03){ type[j]=GLASS; col[j]=glassCol(col[j]); }
      else if (SUPPORT[tj] && !mask[j] && heat[j]<170) addHeat(j, 12);
      else if (tj===MUD && rnd()<0.1){ type[j]=SOIL; col[j]=lighten(col[j]); }
    }
  }
  if (rnd()<0.03) col[i]=mix(col[i], pick(LAVAC), 0.35);
  if (y>0 && type[i-W]===EMPTY && rnd()<0.004){
    if (rnd()<0.6) setFire(i-W,(5+rnd()*12)|0); else { type[i-W]=SMOKE; col[i-W]=pick(SMOKEC); life[i-W]=(40+rnd()*60)|0; }
  }
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ if (rnd()<0.3) swap(i,j); return; }
    if (rnd()<0.2){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.3){ // thick and slow, but still pools rather than heaping
    const d=rnd()<0.5?-1:1, row=y*W; let best=-1;
    for (let s2=1;s2<=2;s2++){ const nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
function updOil(i,x,y,bottom){
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ if (rnd()<0.7) swap(i,j); return; }
    if (rnd()<0.5){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  const onWater = y+1<bottom && type[i+W]===WATER;
  if (rnd() < (onWater ? 1 : 0.55)){
    const d=rnd()<0.5?-1:1, row=y*W; let best=-1;
    for (let s2=1;s2<=(onWater?4:2);s2++){ const nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
function updSlime(i,x,y,bottom){   // thick and sticky: oozes, clings to walls and ceilings, hangs in strands
  life[i]=0;
  if (rnd()<0.3) return;
  const row=y*W;
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){
      const up = y>0 && type[i-W]===SLIME;
      const rate = (y>0 && SUPPORT[type[i-W]]) ? 0.04                                   // stuck to a ceiling
                 : ((x>0 && SUPPORT[type[i-1]]) || (x<W-1 && SUPPORT[type[i+1]])) ? 0.1  // creeping down a wall
                 : up ? 0.2                                                              // tip of a hanging strand
                 : ((x>0 && type[i-1]===SLIME) || (x<W-1 && type[i+1]===SLIME)) ? 0.4    // edge of a sagging sheet
                 : 0.7;                                                                  // a lone drop
      if (rnd()<rate){
        swap(i,j);
        if (up && rnd()>0.025){ let k=i, n=0; while (k>=W && type[k-W]===SLIME && n<30){ swap(k-W,k); k-=W; n++; } }   // drag the strand down; now and then a drop pinches off
      }
      return;
    }
    if (type[j]===WATER && rnd()<0.04){ swap(i,j); return; }   // slowly sinks through water
    const gl = x>0 && gasAt(i-1), gr = x<W-1 && gasAt(i+1);
    if (!gl && !gr && !(x>0 && gasAt(j-1)) && !(x<W-1 && gasAt(j+1))){ life[i]=1; return; }   // buried: nowhere to go, so it naps
    if (type[j]===SLIME){ let k=j+W, n=0; while (k<N && type[k]===SLIME && n<12){ k+=W; n++; } if (k<N && n<12 && (k/W|0)<bottom && gasAt(k)) return; }   // part of a hanging strand: hold together
    if (rnd()<0.6){ let d=rnd()<0.5?-1:1; if (!(x+d>=0&&x+d<W&&gasAt(j+d))) d=-d; const nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.45){   // slowly levels out
    let d=rnd()<0.5?-1:1; if (!(x+d>=0&&x+d<W&&gasAt(row+x+d))) d=-d;
    let best=-1;
    for (let s2=1;s2<=3;s2++){ const nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
function updPetrol(i,x,y,bottom){   // runnier than oil
  if (y>0 && type[i-W]===EMPTY && rnd()<0.004){ const u=i-W; type[u]=PVAPOR; col[u]=jit(pack(150,110,120),0.1); life[u]=(150+rnd()*200)|0; stamp[u]=mark; }
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ if (rnd()<0.9) swap(i,j); return; }
    if (rnd()<0.7){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.8){
    const d=rnd()<0.5?-1:1, row=y*W; let best=-1;
    for (let s2=1;s2<=3;s2++){ const nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
function updFume(i,x,y,bottom){
  fumeCount++;
  const L=life[i]-1;
  if (L<=0 || y<=1){   // fumes that drift high condense and fall back as acid rain
    if (y < H*0.55 && rnd()<0.6){ type[i]=WACID; col[i]=jit(pick(WACIDC),0.1); life[i]=(400+rnd()*400)|0; stamp[i]=mark; }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  if (rnd()<0.2){ // sulphur fumes dissolve into steam or rain and fall back as acid rain
    const j=nbr(x,y,bottom);
    if (j>=0 && (type[j]===STEAM || type[j]===WATER)){ type[j]=WACID; col[j]=jit(pick(WACIDC),0.1); life[j]=(400+rnd()*400)|0; stamp[j]=mark; type[i]=EMPTY; return; }
  }
  if (rnd()<0.02){ // slowly corrodes whatever it drifts against
    const j=nbr(x,y,bottom);
    if (j>=0 && !mask[j]){ const tj=type[j]; if ((SUPPORT[tj] && tj!==GLASS) || tj===FLOWER){ type[j]=EMPTY; life[i]=Math.max(1,L-90); } }
  }
  if (y>0 && rnd()<0.35){
    const dx=((rnd()*3)|0)-1, nx=x+dx;
    if (nx>=0&&nx<W){ const k=i-W+dx; if (type[k]===EMPTY){ swap(i,k); return; } }
  }
  if (rnd()<0.5){ const dx=rnd()<0.5?-1:1, nx=x+dx; if (nx>=0&&nx<W && type[i+dx]===EMPTY) swap(i,i+dx); }
}
function updAcid(i,x,y,bottom){
  if (rnd()<0.3){
    const j=nbr(x,y,bottom);
    if (j>=0){
      const tj=type[j];
      if (tj===WATER){ if (rnd()<0.04){ type[i]=WATER; col[i]=mix(col[j], ACIDC[2], 0.3); return; } }
      else if (tj!==EMPTY && tj!==ACID && tj!==FUME && tj!==SMOKE && tj!==STEAM && tj!==FIRE && !mask[j] && rnd()<0.5){
        if ((tj===METAL||tj===RUST) && rnd()<0.6){ type[j]=PGAS; col[j]=jit(pack(214,190,200),0.08); life[j]=(300+rnd()*500)|0; }  // fizzes off flammable gas
        else if (rnd()<0.12){ type[j]=FUME; col[j]=pick(FUMEC); life[j]=(60+rnd()*120)|0; } else type[j]=EMPTY;
        stamp[j]=mark;
        if (rnd()<0.16){ type[i]=EMPTY; return; }
      }
    }
  }
  if (rnd()<0.06) col[i]=jit(pick(ACIDC),0.12);
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ swap(i,j); return; }
    const d=rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
  }
  const d=rnd()<0.5?-1:1, row=y*W; let best=-1;
  for (let s2=1;s2<=3;s2++){ const nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
  if (best>=0) swap(i,best);
}
function updWAcid(i,x,y,bottom){   // acid rain: weak, pits rock and metal, kills plants, slowly turns back to water
  let L=life[i]-1;
  if (L<=0){ type[i]=WATER; col[i]=mix(col[i], pick(WATERC), 0.6); life[i]=0; return; }
  life[i]=L;
  if (rnd()<0.06){
    const j=nbr(x,y,bottom);
    if (j>=0 && !mask[j]){
      const tj=type[j];
      if (tj===MOSS||tj===GRASS||tj===FLOWER||tj===MUSHROOM){ type[j]=POWDER; col[j]=jit(mix(col[j], pack(96,78,44), 0.65),0.1); life[j]=0; if (rnd()<0.3){ type[i]=WATER; col[i]=pick(WATERC); return; } }
      else if (tj===SOLID||tj===CHALK||tj===SANDSTONE||tj===METAL||tj===RUST||tj===SULPHUR){
        if (rnd()<0.25){ type[j] = rnd()<0.5 ? EMPTY : POWDER; if (rnd()<0.35){ type[i]=WATER; col[i]=pick(WATERC); return; } }
      }
    }
  }
  if (y+1<bottom){
    const j=i+W;
    if (gasAt(j)){ if (rnd()<0.88) swap(i, fallTarget(i,x,y,WACID)); return; }
    const d=rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
  }
  if (rnd()<0.5){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(i+d)) swap(i,i+d); }
}
function dropEmber(k){ type[k]=FEMBER; col[k]=jit(rnd()<0.5?pack(255,150,50):pack(240,80,30),0.15); life[k]=(50+rnd()*90)|0; stamp[k]=mark; }
function updFEmber(i,x,y,bottom){
  const L=life[i]-1;
  if (L<=0){ if (rnd()<0.25){ type[i]=ASH; col[i]=jit(pick(ASHC),0.15); life[i]=0; } else type[i]=EMPTY; return; }
  life[i]=L;
  if (L<25) col[i]=mix(col[i], pack(90,24,14), 0.08);                 // cooling
  if (y+1>=bottom){ return; }
  const j=i+W, tj=type[j];
  if (gasAt(j)){ if (rnd()<0.8) swap(i, fallTarget(i,x,y,FEMBER)); return; }
  if (tj===WATER || tj===WACID){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(30+rnd()*40)|0; return; }
  if (FLAM[tj] && !mask[j] && rnd()<0.35){ ignite(j); type[i]=EMPTY; return; }   // lands and catches
  if (rnd()<0.5){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
function updMushroom(i,x,y,bottom){
  if (y+1<bottom && gasAt(i+W)) swap(i,i+W);
}
function updVapor(i,x,y,bottom){   // petrol vapour: heavy, hangs low over the pool, fades away
  const L=life[i]-1;
  if (L<=0){ type[i]=EMPTY; return; }
  life[i]=L;
  if (y>0 && rnd()<0.12){ const k=i-W; if (type[k]===EMPTY){ swap(i,k); return; } }
  if (y+1<bottom && rnd()<0.1 && type[i+W]===EMPTY){ swap(i,i+W); return; }
  if (rnd()<0.4){ const d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]===EMPTY) swap(i,i+d); }
}
function corruptCol(c){
  const r=rnd();
  if (r<0.35) return rotRGB(c);
  if (r<0.6) return pack(R(c)&0xE0, G(c)&0xE0, B(c)&0xE0);
  if (r<0.75) return pack(255-R(c), 255-G(c), 255-B(c));
  return jit(c,0.4);
}
const CORRUPT_INTO = [SOLID, POWDER, WATER, SAND, SMOKE, MOSS, CHALK];
function updCorrupt(i,x,y,bottom){   // datamosh: scrambles colours and materials around it and creeps outward
  let L=life[i]-1;
  if (L<=0){
    const t=pick(CORRUPT_INTO); type[i]=t; life[i]= t===SMOKE ? (60+rnd()*80)|0 : 0;
    return;
  }
  life[i]=L;
  if (rnd()<0.08){
    const j=nbr(x,y,bottom);
    if (j>=0 && !mask[j] && type[j]!==EMPTY && type[j]!==CORRUPT){
      const r=rnd();
      if (r<0.4){ const sx=x+((rnd()*13)|0)-6; if (sx>=0&&sx<W){ const k=y*W+sx; if (type[k] && !mask[k]){ const c=col[j]; col[j]=col[k]; col[k]=c; } } }  // smear colours sideways
      else if (r<0.7) col[j]=corruptCol(col[j]);
      else if (r<0.78 && SUPPORT[type[j]]) type[j]=pick(CORRUPT_INTO);
      else if (rnd()<0.35){ type[j]=CORRUPT; col[j]=corruptCol(col[j]); life[j]=(300+rnd()*700)|0; stamp[j]=mark; }
    }
  }
  if (rnd()<0.05) col[i]=corruptCol(col[i]);
}
function seedCorruption(i, n){
  const y=(i/W)|0, x=i-y*W;
  for (let k=0;k<n;k++){
    const nx=x+((rnd()*9)|0)-4, ny=y+((rnd()*5)|0)-2; if (nx<0||nx>=W||ny<0||ny>=floorY) continue;
    const j=ny*W+nx; if (type[j]===EMPTY || mask[j]) continue;
    type[j]=CORRUPT; col[j]=corruptCol(col[j]); life[j]=(300+rnd()*700)|0;
  }
}
function updFlower(i,x,y,bottom){
  if (y+1<bottom && gasAt(i+W)) swap(i,i+W);
}

function updPowder(i,x,y,bottom){
  life[i]=0;
  if (y+1>=bottom){ life[i]=1; return; }
  const j=i+W, tj=type[j];
  if (gasAt(j)){ swap(i, fallTarget(i,x,y,type[i])); return; }
  if ((tj===WATER && rnd()<0.5) || (tj===LAVA && rnd()<0.3)){ swap(i,j); return; }
  const d = rnd()<0.5?-1:1;
  let nx=x+d;
  if (nx>=0&&nx<W){ const k=j+d, tk=type[k]; if (gasAt(k)||tk===WATER||tk===LAVA){ swap(i,k); return; } }
  nx=x-d;
  if (nx>=0&&nx<W){ const k=j-d, tk=type[k]; if (gasAt(k)||tk===WATER||tk===LAVA){ swap(i,k); return; } }
  life[i]=1;   // settled
}

function updWater(i,x,y,bottom){
  if (rnd()<0.1){
    const j=nbr(x,y,bottom);
    if (j>=0){
      const tj=type[j];
      if (tj===FIRE){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(60+rnd()*90)|0; type[j]=EMPTY; stamp[i]=mark; return; }
      if (tj===EMBER){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(60+rnd()*90)|0; type[j]=SOLID; col[j]=scale(col[j],0.55); stamp[i]=mark; return; }
      // moss takes root where water sits against ground, most readily on soil and mud
      if (P.moss>0 && SUPPORT[tj] && tj!==MOSS && tj!==GLASS && tj!==METAL && tj!==ICE && tj!==SNOW && tj!==SNOWP && tj!==DYE && tj!==DYEL
          && rnd() < ((tj===SOIL||tj===MUD) ? 0.012 : 0.003) * P.moss){
        type[j]=MOSS; col[j]=mix(jit(pick(MOSSC),0.2), col[j], 0.2); life[j]=0; stamp[j]=mark;
      }
      if (heat[j]>30 && !mask[j]){ heat[j] = heat[j]>45 ? heat[j]-45 : 0; type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(70+rnd()*90)|0; stamp[i]=mark; return; }
      if (tj===LAVA){ type[j]=SOLID; col[j]=stoneCol(); type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(60+rnd()*90)|0; stamp[i]=mark; return; }
      if ((tj===SNOW||tj===SNOWP) && rnd()<0.3){ type[i]=ICE; col[i]=iceCol(); stamp[i]=mark; return; }
      if (tj===METAL && rnd()<0.6){ type[j]=RUST; col[j]=rustCol(col[j]); life[j]=300; }
      else if (tj===RUST && rnd()<0.04){ type[j]=POWDER; }
      else if (tj===SOIL && rnd()<0.3){ type[j]=MUD; col[j]=scale(col[j],0.68); if (rnd()<0.5){ type[i]=EMPTY; return; } }
      else if (tj===CHAR){ type[j]=ASH; col[j]=jit(pick(ASHC),0.15); type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(60+rnd()*90)|0; stamp[i]=mark; return; }
      else if (tj===DYE||tj===DYEL){ col[i]=mix(col[i],col[j],0.3); }
      else if (tj===GRASS && rnd()<P.grow*0.8){
        const gy = (j/W|0), gx = j - gy*W;
        // grow upward / sideways from that grass blade
        const up = j-W;
        if (gy>0 && type[up]===EMPTY){ type[up]=GRASS; col[up]=jit(col[j],0.14); life[up]=(2+rnd()*6)|0; stamp[up]=mark; if (rnd()<0.5){ type[i]=EMPTY; return; } }
        else if (gx>0 && type[j-1]===EMPTY && rnd()<0.3){ type[j-1]=GRASS; col[j-1]=jit(col[j],0.14); }
      }
      else if (DRIP[tj]>0 && tj!==GRASS && tj!==TAN && rnd()<P.erode*0.03){ type[j]=LOOSE[tj]; }   // wood rots instead
    }
  }
  if (y+1<bottom){
    const j=i+W, tj=type[j];
    if (gasAt(j)){ if (rnd()<0.88) swap(i, fallTarget(i,x,y,WATER)); return; }
    if ((tj===OIL||tj===PETROL) && rnd()<0.5){ swap(i,j); return; }
    const d = rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
    if (x-d>=0 && x-d<W && gasAt(j-d)){ swap(i,j-d); return; }
  }
  // sideways flow
  const d = rnd()<0.5?-1:1, row=y*W;
  for (let pass=0; pass<2; pass++){
    const dir = pass ? -d : d; let best=-1;
    for (let s=1;s<=3;s++){ const nx=x+dir*s; if (nx<0||nx>=W) break; const k=row+nx; if (gasAt(k)) best=k; else break; }
    if (best>=0){ swap(i,best); return; }
  }
}

function updFire(i,x,y,bottom){
  let L = life[i] - 1 - (rnd()<0.3?1:0);
  if (L<=0){
    if (rnd()<0.35){ type[i]=SMOKE; life[i]=(40+rnd()*90)|0; col[i]=pick(SMOKEC); }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L; col[i]=fireCol(L);
  if (y+2<bottom && rnd()<0.012 && type[i+W]===EMPTY){   // burning bits fall away as embers
    const a = y>0 ? type[i-W] : 0, l = x>0 ? type[i-1] : 0, r = x<W-1 ? type[i+1] : 0;
    if (FLAM[a]||FLAM[l]||FLAM[r]||a===CHAR||l===CHAR||r===CHAR) dropEmber(i+W);
  }
  if (rnd()<0.6){ const k=nbr(x,y,bottom); if (k>=0 && type[k]===PETROL && !mask[k]) ignite(k); }   // petrol catches almost instantly
  const j=nbr(x,y,bottom);
  if (j>=0){
    const tj=type[j], f=FLAM[tj];
    if (tj===SULPHUR && !mask[j] && rnd()<0.12){ const u=j-W; if (u>=0 && type[u]===EMPTY){ type[u]=FUME; col[u]=pick(FUMEC); life[u]=(300+rnd()*300)|0; } }   // heated sulphur gives off fumes
    if (f>0 && rnd() < f*P.spread*((tj===PGAS||tj===PVAPOR) ? 1.6 : tj===SULPHUR ? 1.3 : tj===PETROL ? 2.5 : (wildfire>0 ? 1.3 : 0.7))) ignite(j);
    else if ((tj===SAND||tj===SANDSTONE) && rnd()<0.012){ type[j]=GLASS; col[j]=glassCol(col[j]); }
    else if (tj===MUD && rnd()<0.08){ type[j]=SOIL; col[j]=lighten(col[j]); }
    else if ((tj===SNOW||tj===SNOWP||tj===ICE) && rnd()<0.35){ type[j]=WATER; col[j]=meltCol(); stamp[j]=mark; }
    else if (tj===WATER){ type[j]=STEAM; col[j]=pick(STEAMC); life[j]=(60+rnd()*90)|0; type[i]=EMPTY; return; }
  }
  if (y>0 && rnd()<0.6){
    const dx=((rnd()*3)|0)-1, nx=x+dx;
    if (nx>=0&&nx<W){ const k=i-W+dx, tk=type[k]; if (tk===EMPTY||tk===SMOKE||tk===STEAM) swap(i,k); }
  }
}

function updGas(i,x,y,bottom,isSteam){
  let L=life[i]-1;
  const topBand = isSteam && y < H*0.14 && rnd() < 0.015;
  if (L<=0 || y===0 || topBand){
    if (isSteam && rnd() < P.condense){ type[i]=WATER; col[i]=pick(WATERC); life[i]=0; stamp[i]=mark; }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  const r=rnd();
  if (r<0.72){
    const dx=((rnd()*3)|0)-1, nx=x+dx;
    if (nx>=0&&nx<W){ const k=i-W+dx; if (type[k]===EMPTY){ swap(i,k); return; } }
  }
  const dx = rnd()<0.5?-1:1, nx=x+dx;
  if (nx>=0&&nx<W && type[i+dx]===EMPTY) swap(i,i+dx);
}

// moss creeps along real surfaces only (not over other moss or grass stems), so it stays a crust
const ground = t => SUPPORT[t] && t!==MOSS && t!==GRASS;
function mossSupported(j, x, y, bottom){
  if (y+1<bottom && ground(type[j+W])) return true;
  if (y>0 && ground(type[j-W])) return true;
  if (x>0 && ground(type[j-1])) return true;
  if (x<W-1 && ground(type[j+1])) return true;
  return false;
}
function mossCount(j,x,y,bottom){
  let n=0;
  for (let k=0;k<8;k++){ const nx=x+DX[k], ny=y+DY[k]; if (nx<0||nx>=W||ny<0||ny>=bottom) continue; if (type[ny*W+nx]===MOSS) n++; }
  return n;
}
function updMoss(i,x,y,bottom){
  const age = life[i] < 30000 ? (life[i]+=SR) : life[i];
  if (age>120 && y>1 && type[i-W]===EMPTY && rnd() < SR*0.0016*(0.3+P.grow)){
    const u=i-W, l=(x>0 && type[u-1]===GRASS), rr=(x<W-1 && type[u+1]===GRASS);
    if (!(l && rr) && solidBase(i)) sproutStem(u, (3 + (rnd()**1.4)*16)|0);
  }
  // moss on an overhang sends roots (and sometimes a vine) hanging down
  if (age>240 && y+2<bottom && type[i+W]===EMPTY && type[i+2*W]===EMPTY && rnd() < SR*0.0012*(0.3+P.grow)){
    const above = y>0 ? type[i-W] : 0;
    if (SUPPORT[above] && above!==MOSS && above!==GRASS){
      const vine = rnd()<0.22, k=i+W;
      type[k]= vine?VINE:ROOT; col[k]= vine ? jit(pick(VINEC),0.1) : jit(pick(ROOTC),0.06); life[k]=(10+rnd()*45)|0; stamp[k]=mark;
    }
  }
  // after moss has sat for a long while, the odd single-cell flower appears on top
  let u = -1;
  if (age > 1800 && y>2 && rnd() < SR*0.0003*(0.5+P.moss)){
    if (type[i-W]===EMPTY) u=i-W;
    else if (type[i-W]===GRASS && type[i-2*W]===EMPTY) u=i-2*W;   // bloom on top of grass the moss sprouted
  }
  if (u>=0){
    const ux=x, uy=(u/W)|0;
    let lonely = true;
    for (let dy=-2; dy<=0 && lonely; dy++) for (let dx=-2; dx<=2; dx++){
      const nx=ux+dx, ny=uy+dy; if (nx<0||nx>=W||ny<0) continue;
      if (type[ny*W+nx]===FLOWER){ lonely=false; break; }
    }
    if (lonely){ type[u]=FLOWER; col[u]=jit(pick(FLOWERC),0.08); life[u]=0; stamp[u]=mark; }
  }
  const rate = P.moss * (mossBoost>0 ? 5 : 1) * 0.025 * SR;
  if (rnd() > rate*4) return;
  let wet = 1;
  const feeds = t => t===WATER || t===MUD || t===ASH;
  if ((y+1<bottom && feeds(type[i+W])) || (y>0 && feeds(type[i-W])) || (x>0 && feeds(type[i-1])) || (x<W-1 && feeds(type[i+1]))) wet = 4;
  if (rnd() > 0.25*wet) return;
  if (y>0 && type[i-W]===EMPTY && rnd() < 0.12*P.grow){ if (solidBase(i)) sproutStem(i-W, (2+rnd()*8)|0); return; }
  const r=(rnd()*8)|0, nx=x+DX[r], ny=y+DY[r];
  if (nx<0||nx>=W||ny<0||ny>=bottom) return;
  const j=ny*W+nx, tj=type[j];
  if (tj===EMPTY){
    if (mossSupported(j,nx,ny,bottom) && mossCount(j,nx,ny,bottom)<=3){ type[j]=MOSS; col[j]=jit(pick(MOSSC),0.2); life[j]=0; stamp[j]=mark; }
  } else if ((tj===SOLID||tj===CHALK||tj===SANDSTONE) && !mask[j] && rnd()<0.012*wet){
    type[j]=SOIL; col[j]=jit(mix(col[j], SOILC, 0.6),0.08); life[j]=0;               // weathering
  } else if (SUPPORT[tj] && tj!==MOSS && rnd()<0.3){
    type[j]=MOSS; col[j]=mix(jit(pick(MOSSC),0.2), col[j], 0.25); life[j]=0; stamp[j]=mark;
  } else if (tj===WATER && rnd()<0.1){ type[j]=EMPTY; }
}
function seedMoss(bottom){
  const m = P.moss * (mossBoost>0 ? 6 : 1);
  if (m<=0 || bottom<2) return;
  const tries = Math.ceil(m*8);
  for (let n=0;n<tries;n++){
    const i = (rnd()*bottom*W)|0, y=(i/W)|0;
    const t=type[i];
    if (!SUPPORT[t] || t===MOSS || y===0 || type[i-W]!==EMPTY) continue;
    const rich = (t===ASH||t===MUD) ? 5 : 1;
    if (rnd() < (1 - y/H) * 0.04 * m * rich){ type[i]=MOSS; col[i]=mix(jit(pick(MOSSC),0.2), col[i], 0.2); life[i]=0; }
  }
}

function spawnRain(bottom){
  // storm builds up and dies away; drops fall in drifting patches and start at different heights
  const age = rainDur - rainTicks, inten = Math.min(1, age/100) * Math.min(1, rainTicks/160);
  const n = Math.max(1, Math.round(W/70));
  const ph = rainSeed + tick*0.006;
  for (let k=0;k<n;k++){
    const x=(rnd()*W)|0;
    const patch = 0.55 + 0.45*Math.sin(x*0.035 + ph) * Math.sin(x*0.011 - ph*0.7 + rainSeed);
    if (rnd() > 0.75*inten*patch) continue;
    const yy = (rnd()*rnd()*Math.min(24, bottom-1))|0, c = yy*W + x;
    if (bottom>0 && type[c]===EMPTY){
      if (rnd() < Math.min(0.6, lastFumes/150)){ type[c]=WACID; col[c]=jit(pick(WACIDC),0.1); life[c]=(400+rnd()*400)|0; }
      else { type[c]=WATER; col[c]=jit(pick(WATERC),0.25); life[c]=0; }
    }
  }
}
function burningFloor(bottom){
  if (bottom<2) return;
  const row=(bottom-1)*W;
  for (let k=0;k<Math.ceil(W/60);k++){
    const i=row+((rnd()*W)|0);
    if (type[i]===EMPTY) setFire(i, (8+rnd()*30)|0);
    else if (FLAM[type[i]]) ignite(i);
  }
}

function glitchBand(bottom, strong){
  if (bottom<8) return;
  const h = 1 + ((rnd()*(strong?14:5))|0), y0 = (rnd()*(bottom-h))|0;
  const dx = (rnd()<0.5?-1:1) * (1 + ((rnd()*(strong?16:6))|0));
  for (let y=y0;y<y0+h;y++){
    const row=y*W;
    for (const arr of [type,col,life]){
      const a = arr.subarray(row,row+W), tmp = a.slice();
      if (dx>0){ a.set(tmp.subarray(0,W-dx),dx); a.set(tmp.subarray(W-dx),0); }
      else { const d=-dx; a.set(tmp.subarray(d),0); a.set(tmp.subarray(0,d),W-d); }
    }
  }
}

const SCORCHC = [pack(232,88,22), pack(204,60,16), pack(250,124,42), pack(176,44,14)];
const JETC = [pack(255,228,184), pack(255,208,164), pack(250,240,226), pack(255,184,152), pack(242,202,172)];
function addHeat(i, h){ const v=heat[i]+h; heat[i] = v>255 ? 255 : v; if (h>0){ hotCount++; const y=(i/W)|0; if (y<heatY0) heatY0=y; if (y>heatY1) heatY1=y; } }
const HEATC = [pack(120,18,8), pack(200,40,12), pack(240,96,20), pack(255,170,60), pack(255,232,170)];
function heatTint(c, h){   // hot things glow: dark red → orange → yellow-white
  const f=h/255, k=Math.min(4, (f*4.6)|0);
  return mix(c, HEATC[k], Math.min(0.88, 0.25 + f*0.75));
}
// heat: spreads into cooler neighbours, leaks into the air at exposed edges (so edges cool first),
// is quenched by water and snow (which turn to steam / meltwater), and can light or melt what it touches
function updHeat(bottom){
  if (hotCount<=0 || (tick & 1)) return;           // runs on every other step
  let ymin=bottom, ymax=-1;
  let alive=0;
  const tk=tick;
  const ya=Math.min(bottom-1, heatY1+3), yb=Math.max(0, heatY0-3);     // only scan rows that held heat last time (plus a margin)
  for (let y=ya; y>=yb; y--){
    const row=y*W;
    for (let x=0;x<W;x++){
      const i=row+x; let h=heat[i];
      if (!h) continue;
      const t=type[i];
      if (t===EMPTY||t===SMOKE||t===STEAM||t===FUME||t===FIRE||t===PVAPOR){ heat[i]=0; continue; }
      alive++;
      if (y<ymin) ymin=y; if (y>ymax) ymax=y;
      if (((x+y+(tk>>1))&1)) continue;               // half the hot cells each pass
      const r=(rnd()*8)|0, nx=x+DX[r], ny=y+DY[r];
      if (nx>=0 && nx<W && ny>=0 && ny<bottom){
        const j=ny*W+nx, tj=type[j];
        if (tj===EMPTY||tj===SMOKE||tj===STEAM||tj===FUME){ h -= 4; }                      // exposed edge: radiates into the air
        else if (tj===WATER||tj===WACID){                                                  // quenched: water flashes to steam
          if (!mask[j]){ type[j]=STEAM; col[j]=pick(STEAMC); life[j]=(70+rnd()*90)|0; heat[j]=0; }
          h -= 40;
        }
        else if (tj===SNOW||tj===SNOWP||tj===ICE){                                          // snow melts, soaking up heat
          if (!mask[j]){ type[j]=WATER; col[j]=meltCol(); life[j]=0; heat[j]=0; if (ny>0 && type[j-W]===EMPTY && h>80){ const u=j-W; type[u]=STEAM; col[u]=pick(STEAMC); life[u]=(50+rnd()*60)|0; } }
          h -= 28;
        }
        else if (FLAM[tj] && h>130 && !mask[j] && rnd()<0.06) ignite(j);
        else if (!mask[j] && heat[j] + 4 < h){ const d=(h-heat[j])>>1; heat[j]+=d; h-=d; }  // conducts inward
      }
      if (rnd()<0.4) h -= 1;                          // slow natural cooling
      heat[i] = h>0 ? h : 0;
    }
  }
  hotCount=alive; heatY0=ymin; heatY1=ymax;
}
function heatCell(i, direct){
  const t=type[i];
  if (t===EMPTY){ if (direct && rnd()<0.06) setFire(i,(4+rnd()*10)|0); return; }
  if (t===FIRE||t===SMOKE||t===STEAM||t===FUME||mask[i]) return;
  if (FLAM[t]){ if (rnd() < (direct?0.5:0.05)) ignite(i); return; }
  if (t===WATER){ if (rnd() < (direct?0.5:0.03)){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(60+rnd()*90)|0; } return; }
  if (t===SNOW||t===SNOWP||t===ICE){ type[i]=WATER; col[i]=meltCol(); return; }
  if ((t===SAND||t===SANDSTONE) && rnd() < (direct?0.2:0.01)){ type[i]=GLASS; col[i]=glassCol(col[i]); return; }
  if (t===MUD){ type[i]=SOIL; col[i]=lighten(col[i]); return; }
  addHeat(i, direct ? 90 : 26);                                          // the picture heats up (cools again later)
  if (direct && SUPPORT[t] && rnd()<0.05){ if (rnd()<0.5) type[i]=EMPTY; else { type[i]=POWDER; } }  // blasted
  else if (!direct && SUPPORT[t] && rnd()<0.01) type[i]=EMPTY;                                   // scorched specks
}
function updEruption(bottom){
  const e=eruption; if (!e || bottom<10) return;
  if (++e.t >= e.dur){ eruption=null; return; }
  const k=e.t/e.dur, I=Math.min(1,e.t/30) * (k>0.8 ? (1-k)/0.2 : 1);
  e.I=I;
  const span=e.x1-e.x0, sc=W/480;
  const nTall=Math.round(7*I*sc), nShort=Math.round(16*I*sc);
  for (let n=0;n<nTall;n++){ const c=pick(e.centers); e.jets.push({ x:Math.round(c.x+(rnd()-0.5)*2*c.w), h:(bottom*c.hmax*(0.55+rnd()*0.45))|0, life:3+((rnd()*10)|0) }); }
  for (let n=0;n<nShort;n++) e.jets.push({ x:(e.x0+rnd()*span)|0, h:(3+(rnd()**2)*bottom*0.3)|0, life:2+((rnd()*6)|0) });
  // burning floor line under the picture
  const row=(bottom-1)*W;
  for (let x=e.x0; x<=e.x1; x++) if (rnd()<0.25*I){ const i=row+x; if (type[i]===EMPTY) setFire(i,(6+rnd()*14)|0); else heatCell(i,true); }
  // jets burn up through whatever they pass
  const keep=[];
  for (const j of e.jets){
    if (j.x<0||j.x>=W || --j.life<=0) continue;
    keep.push(j);
    const top=Math.max(0,bottom-j.h);
    for (let y=bottom-1; y>=top; y--) if (rnd()<0.12) heatCell(y*W+j.x, true);
  }
  e.jets=keep;
  // the whole picture bakes in the heat
  const samples=(N/110*I)|0;
  for (let n=0;n<samples;n++) heatCell((rnd()*bottom*W)|0, false);
}
function updVents(bottom){
  if (!vents.length || bottom<10) return;
  const keep=[];
  for (const v of vents){
    if (--v.t<=0) continue; keep.push(v);
    const n=Math.max(4, W/30|0);
    for (let k=0;k<n;k++){
      const x=v.x+((rnd()*9)|0)-4, y=bottom-1-((rnd()*6)|0);
      if (x<0||x>=W||y<0) continue;
      const i=y*W+x; if (mask[i] || (type[i]!==EMPTY && type[i]!==WATER)) continue;
      const r=rnd();
      if (r<0.3){ type[i]=PGAS; col[i]=jit(pack(244,150,196),0.15); life[i]=(500+rnd()*500)|0; }
      else if (r<0.8){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(140+rnd()*220)|0; }
      else { type[i]=SMOKE; col[i]=pick(SMOKEC); life[i]=(140+rnd()*220)|0; }
    }
  }
  vents=keep;
}
function updWildfire(bottom){
  if (wildfire<=0) return;
  wildfire--;
  for (let n=0, got=0; n<300 && got<3; n++){ const i=(rnd()*bottom*W)|0; if (FLAM[type[i]] && !mask[i]){ ignite(i); got++; } }
}
function updSparks(bottom){
  const keep=[];
  for (const s of sparks){
    const px=s.x, py=s.y;
    s.vy+=0.07; s.x+=s.vx; s.y+=s.vy; s.vx*=0.995;
    const ix=s.x|0, iy=s.y|0;
    if (ix<0||ix>=W||iy>=bottom){
      const lx=Math.max(0,Math.min(W-1,px|0)), ly=Math.min(bottom-1,py|0);
      if (ly>=0 && bottom>0){ const i=ly*W+lx; if (type[i]===EMPTY){ if (s.debris){ type[i]=POWDER; col[i]=s.c; life[i]=0; } else setFire(i); } }
      continue;
    }
    if (iy<0){ keep.push(s); continue; }
    const i=iy*W+ix, t=type[i];
    if (t!==EMPTY && t!==SMOKE && t!==STEAM && t!==FIRE){
      const lx=Math.max(0,Math.min(W-1,px|0)), ly=Math.max(0,Math.min(bottom-1,py|0)), k=ly*W+lx;
      if (s.debris){ if (type[k]===EMPTY){ type[k]=POWDER; col[k]=s.c; life[k]=0; } continue; }
      if (type[k]===EMPTY){
        setFire(k, (40+rnd()*40)|0);
      }
      if (FLAM[t] && rnd()<0.8) ignite(i);
      else if ((t===SAND||t===SANDSTONE) && rnd()<0.6){ type[i]=GLASS; col[i]=glassCol(col[i]); }
      continue;
    }
    if (--s.l<=0) continue;
    keep.push(s);
  }
  sparks=keep;
}

/* Streaks: a run of picture cells in one column gets dragged downward,
   smearing its colours into long vertical lines like the reference */
function spawnStreak(bottom){
  for (let n=0;n<30;n++){
    const x=(rnd()*W)|0, y=(rnd()*bottom)|0, i=y*W+x;
    const t=type[i]; if (!SUPPORT[t] || t===MOSS) continue;
    streaks.push({ x, y, len: 4+((rnd()**2)*60|0), life: 20+(rnd()*140|0), rate: 0.3+rnd()*0.7 });
    return;
  }
}
function updStreaks(bottom){
  if (P.smear>0 && rnd() < P.smear*P.smear*1.2) spawnStreak(bottom);
  const keep=[];
  for (const s of streaks){
    if (--s.life<=0) continue;
    keep.push(s);
    if (rnd()>s.rate) continue;
    const x=s.x, y0=s.y, y1=Math.min(bottom-1, s.y+s.len);
    // find the contiguous picture run starting at y0
    let end=y0;
    while (end<y1 && SUPPORT[type[(end+1)*W+x]] && type[(end+1)*W+x]!==MOSS) end++;
    if (end===y0){ s.life=0; continue; }
    for (let y=end; y>y0; y--){ const i=y*W+x, k=i-W; type[i]=type[k]; col[i]=col[k]; }
    if (rnd()<0.5 && y0>0 && SUPPORT[type[(y0-1)*W+x]]) s.y--; // grow upward over time
  }
  streaks=keep;
}

function setMask(i, on){
  if (on){
    mask[i]=1;
    if (srcType[i]){ mT[i]=srcType[i]; mC[i]=srcCol[i]; mL[i]=0; }        // keep the original picture here
    else { mT[i]=type[i]; mC[i]=col[i]; mL[i]=life[i]; }
  } else mask[i]=0;
  maskDirty=true;
}
function clearMask(){ if (mask){ mask.fill(0); maskIdx=new Int32Array(0); } }
function rebuildMaskIdx(){
  let n=0; for (let i=0;i<N;i++) if (mask[i] && mT[i]!==EMPTY) n++;
  maskIdx=new Int32Array(n); n=0; for (let i=0;i<N;i++) if (mask[i] && mT[i]!==EMPTY) maskIdx[n++]=i;
  maskDirty=false;
}
function applyMask(){
  if (maskDirty) rebuildMaskIdx();
  const lim=floorY*W;
  for (let n=0;n<maskIdx.length;n++){
    const i=maskIdx[n]; if (i>=lim) continue;   // not revealed yet
    if (type[i]!==mT[i] || col[i]!==mC[i]){ type[i]=mT[i]; col[i]=mC[i]; life[i]=mL[i]; }
  }
}

function updWind(){
  const t=tick*0.004;
  for (let y=0;y<H;y++){
    const v = Math.sin(y*0.045 + t*3.1) + 0.6*Math.sin(y*0.13 - t*5.3 + 1.7) + 0.35*Math.sin(t*1.3);
    windRow[y] = v > 0.55 ? 1 : v < -0.55 ? -1 : 0;
  }
}
// the next cell down for something falling freely, nudged sideways by the breeze
function fallTarget(i,x,y,t){
  const j=i+W;
  const dr=DRIFT[t];
  if (dr>0 && rnd()<dr){
    let d=windRow[y]; if (d===0) d = rnd()<0.5?-1:1;
    const nx=x+d; if (nx>=0 && nx<W && gasAt(j+d) && gasAt(i+d)) return j+d;
  }
  return j;
}
function step(){
  lastFumes=fumeCount; fumeCount=0;
  if ((tick & 15)===0) updWind();
  tick++; mark = (mark % 250) + 1;
  const bottom = floorY;
  if (rainTicks>0){ rainTicks--; spawnRain(bottom); }
  if (mossBoost>0) mossBoost--;
  if (P.heatFloor) burningFloor(bottom);
  seedMoss(bottom);
  const tk=tick, anyMask = maskIdx.length>0;
  if (SIM){
    simParams(); pushHeat();
    SIM.cells(W, H, bottom, tick, mark);
    pullHeat(); fumeCount = HSv[3];
    for (let n=0, m=HSv[4]; n<m; n++){ const o=n*6; sparks.push({ x:SPKv[o], y:SPKv[o+1], vx:SPKv[o+2], vy:SPKv[o+3], l:300, debris:true, c: ((SPKv[o+5]<<16) | SPKv[o+4]) >>> 0 }); }
  } else stepCellsJS(bottom, tk, anyMask);
  updSparks(bottom);
  updEruption(bottom);
  if (SIM){ pushHeat(); SIM.heatstep(W, H, bottom, tick, mark); pullHeat(); } else updHeat(bottom);
  updVents(bottom);
  updWildfire(bottom);
  updStreaks(bottom);
  if (P.glitch>0 && rnd() < P.glitch*P.glitch*0.08) glitchBand(bottom,false);
  if (maskIdx.length || maskDirty) applyMask();   // once, after everything that could have disturbed the masked cells
}
// the JavaScript version of the per-cell pass (used when WebAssembly isn't available)
function stepCellsJS(bottom, tk, anyMask){
  for (let t=0;t<NT;t++) SKIPK[t] = SLOW[t] ? 1 : t===PGAS ? 2 : DOZE[t] ? 3 : 0;
  for (let y=bottom-1; y>=0; y--){
    const ltr = ((tick+y)&1)===0, row=y*W;
    for (let k=0;k<W;k++){
      const x = ltr ? k : W-1-k, i=row+x, t=type[i];
      if (t===EMPTY) continue;
      const sk=SKIPK[t];
      if ((sk!==0 && ((x+y+tk)&3)!==0 && (sk===1 || life[i]===sk-2)) || stamp[i]===mark || (anyMask && mask[i])) continue;
      switch(t){
        case POWDER: case SAND: updPowder(i,x,y,bottom); break;
        case ASH: updAsh(i,x,y,bottom); break;
        case CHAR: updChar(i,x,y,bottom); break;
        case MUD: updMud(i,x,y,bottom); break;
        case DYEL: updDye(i,x,y,bottom); break;
        case PGAS: updPGas(i,x,y,bottom); break;
        case GLASS: if (y+1<bottom && gasAt(i+W) && rnd()<0.6) swap(i,i+W); break;   // unsupported glass falls as shards
        case LAVA: updLava(i,x,y,bottom); break;
        case SNOWP: updPowder(i,x,y,bottom); break;
        case FLOWER: updFlower(i,x,y,bottom); break;
        case OIL: updOil(i,x,y,bottom); break;
        case SLIME: updSlime(i,x,y,bottom); break;
        case PETROL: updPetrol(i,x,y,bottom); break;
        case WACID: updWAcid(i,x,y,bottom); break;
        case MUSHROOM: updMushroom(i,x,y,bottom); break;
        case PVAPOR: updVapor(i,x,y,bottom); break;
        case FEMBER: updFEmber(i,x,y,bottom); break;
        case CORRUPT: updCorrupt(i,x,y,bottom); break;
        case ACID: updAcid(i,x,y,bottom); break;
        case FUME: updFume(i,x,y,bottom); break;
        case WATER: updWater(i,x,y,bottom); break;
        case FIRE: updFire(i,x,y,bottom); break;
        case SMOKE: updGas(i,x,y,bottom,false); break;
        case STEAM: updGas(i,x,y,bottom,true); break;
        case MOSS: updMoss(i,x,y,bottom); break;
        default: updSolid(i,x,y,bottom,t);
      }
    }
  }
}

/* ───────────────────────── events ───────────────────────── */
function imageSpan(){
  let x0=W, x1=0;
  for (let y=H-1; y>=H-4; y--) for (let x=0;x<W;x++) if (srcType[y*W+x]){ if (x<x0) x0=x; if (x>x1) x1=x; }
  if (x0>x1){ x0=W*0.25|0; x1=W*0.75|0; }
  return [x0,x1];
}
const EV = {
  rain(){ rainTicks = 60*8; rainDur = rainTicks; rainSeed = rnd()*1000; },
  erupt(){
    if (floorY<10) return;
    const [x0,x1]=imageSpan(), cx = x0 + rnd()*(x1-x0), cy = floorY-2;
    // columns of fire: a few clusters of tall jets plus dense short spikes, for ~6 s
    const centers=[]; const nc=2+((rnd()*3)|0);
    for (let k=0;k<nc;k++) centers.push({ x:x0+rnd()*(x1-x0), w:2+rnd()*Math.max(3,(x1-x0)*0.06), hmax:0.5+rnd()*0.45 });
    eruption = { t:0, dur:60*6, centers, x0, x1, jets:[] };
    const n = 60 + (rnd()*50|0);
    for (let k=0;k<n;k++) sparks.push({ x:cx+(rnd()-0.5)*6, y:cy, vx:(rnd()-0.5)*2.6, vy:-(1.6+rnd()*3.6)*(H/320)**0.5, l:400 });
    for (let k=0;k<30;k++){ const x=(cx+(rnd()-0.5)*10)|0, y=(cy-rnd()*20)|0; if (x>=0&&x<W&&y>=0){ const i=y*W+x; if (type[i]!==WATER) setFire(i,(40+rnd()*40)|0); } }
  },
  gas(){
    if (floorY<10) return;
    const [x0,x1]=imageSpan(), nv=2+((rnd()*2)|0), r=Math.max(9, W/20|0);
    for (let v=0; v<nv; v++){
      const cx=(x0+rnd()*(x1-x0))|0, cy=floorY-6;
      vents.push({ x:cx, t:60*4+((rnd()*90)|0) });           // keeps venting for a few seconds
      for (let dy=-r;dy<=r;dy++) for (let dx=-r*2;dx<=r*2;dx++){  // opening burst
        if ((dx*dx)/4+dy*dy > r*r || rnd()<0.25) continue;
        const x=cx+dx, y=cy+dy; if (x<0||x>=W||y<0||y>=floorY) continue;
        const i=y*W+x; if (mask[i] || (type[i]!==EMPTY && type[i]!==WATER && !FLAM[type[i]])) continue;
        const q=rnd();
        if (q<0.3){ type[i]=PGAS; col[i]=jit(pack(244,150,196),0.15); life[i]=(500+rnd()*500)|0; }
        else if (q<0.8){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(120+rnd()*200)|0; }
        else { type[i]=SMOKE; col[i]=pick(SMOKEC); life[i]=(120+rnd()*200)|0; }
      }
    }
  },
  ripple(){ rippleEv = 1; },
  moss(){ mossBoost = 60*12; if (P.moss<0.05){ P.moss=0.2; syncUI(); } },
  ignite(){
    const cand=[];
    for (let n=0;n<12000 && cand.length<40;n++){ const i=(rnd()*floorY*W)|0; if (FLAM[type[i]] && !mask[i]) cand.push(i); }
    for (const i of cand){
      ignite(i);
      const y=(i/W)|0, x=i-y*W;                                 // each spark catches a small patch
      for (let n=0;n<10;n++){ const nx=x+((rnd()*5)|0)-2, ny=y+((rnd()*5)|0)-2; if (nx<0||nx>=W||ny<0||ny>=floorY) continue; const k=ny*W+nx; if (FLAM[type[k]] && !mask[k]) ignite(k); }
    }
    wildfire = 60*4;                                           // fire spreads faster and keeps catching for a few seconds
  },
  glitch(){
    for (let k=0;k<6;k++) glitchBand(floorY,true);
    for (let n=0, got=0; n<3000 && got<8; n++){ const i=(rnd()*floorY*W)|0; if (type[i]!==EMPTY && !mask[i]){ seedCorruption(i, 14); got++; } }
  },
};

/* ───────────────────────── rendering ───────────────────────── */
let view = document.getElementById("view");
/* ───────────────────────── WebGL2 renderer ─────────────────────────
   Draws the frame on the graphics card in one pass: crisp cells × the cell-gap tile + bloom + glow + grain,
   then the registration dots. The bloom/glow blur uses the same half- and quarter-size averaging as the
   canvas version, and the cell tile is drawn by the same canvas code, so both renderers look the same.
   Falls back to the 2D canvas renderer if WebGL2 isn't available (add ?canvas to the address to force it). */
function makeGL(cv){
  const q = new URLSearchParams(location.search);
  if (q.has("canvas")) return null;
  // check on a throwaway canvas first: once the real canvas has a WebGL context it can't fall back to 2D
  try {
    const pg = document.createElement("canvas").getContext("webgl2");
    if (!pg) return null;
    const dbg = pg.getExtension("WEBGL_debug_renderer_info");
    const name = String(dbg ? pg.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : pg.getParameter(pg.RENDERER));
    pg.getExtension("WEBGL_lose_context")?.loseContext();
    // a software-emulated GPU (no hardware acceleration) is far slower than the canvas renderer, so use that instead
    if (!q.has("gl") && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) return null;
  } catch(e){ return null; }
  const gl = cv.getContext("webgl2", { alpha:false, antialias:false, depth:false, stencil:false, premultipliedAlpha:false, preserveDrawingBuffer:false, powerPreference:"high-performance" });
  if (!gl) return null;
  const VS = `#version 300 es
const vec2 Q[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));
void main(){ gl_Position=vec4(Q[gl_VertexID],0.,1.); }`;
  const MIXDOWN = `#version 300 es
precision highp float;
uniform sampler2D A, B; uniform vec2 size; uniform float ga, gb;
out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/size; vec3 c=texture(A,uv).rgb*ga; if (gb>0.) c+=texture(B,uv).rgb*gb; o=vec4(min(c,1.),1.); }`;
  const FINAL = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D cells, bloom, maskT, grainT;
uniform vec2 canvas; uniform int px, useMask, useBloom; uniform float grainA; uniform ivec2 grainOff;
out vec4 o;
void main(){
  vec2 top = vec2(gl_FragCoord.x, canvas.y - gl_FragCoord.y);
  ivec2 pp = ivec2(floor(top)), c = pp / px;
  vec3 col = texelFetch(cells, c, 0).rgb;
  if (useMask==1) col *= texelFetch(maskT, pp - c*px, 0).rgb;
  if (useBloom==1) col += texture(bloom, top/canvas).rgb;
  col = min(col, 1.);
  if (grainA>0.){
    vec3 g = texelFetch(grainT, (pp - grainOff) & 255, 0).rgb;
    vec3 ov = mix(2.*col*g, 1.-2.*(1.-col)*(1.-g), step(0.5, col));
    col = mix(col, ov, grainA);
  }
  o = vec4(col, 1.);
}`;
  const RECT_VS = `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;
  const RECT_FS = `#version 300 es
precision mediump float; uniform vec4 c; out vec4 o; void main(){ o=c; }`;
  const sh=(t,src)=>{ const x=gl.createShader(t); gl.shaderSource(x,src); gl.compileShader(x); if (!gl.getShaderParameter(x,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const prog=(vs,fs)=>{ const p=gl.createProgram(); gl.attachShader(p,sh(gl.VERTEX_SHADER,vs)); gl.attachShader(p,sh(gl.FRAGMENT_SHADER,fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u={}; const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS); for (let k=0;k<n;k++){ const a=gl.getActiveUniform(p,k); u[a.name]=gl.getUniformLocation(p,a.name); } return {p,u}; };
  let R;
  function setup(){
    R = { mix:prog(VS,MIXDOWN), fin:prog(VS,FINAL), rect:prog(RECT_VS,RECT_FS), vao:gl.createVertexArray(), rvao:gl.createVertexArray(), rbuf:gl.createBuffer(),
          W:0, H:0, tex:{}, fbo:{}, maskKey:"", grainN:0, dotsKey:"", dotsN:0 };
    gl.bindVertexArray(R.rvao); gl.bindBuffer(gl.ARRAY_BUFFER, R.rbuf);
    const loc=gl.getAttribLocation(R.rect.p,"p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    gl.bindVertexArray(null);
    for (const k of ["mask","grain"]) R.tex[k]=newTex(1,1,gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }
  function newTex(w,h,filter){
    const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h); return t;
  }
  function target(name,w,h){
    const t=newTex(w,h,gl.LINEAR), f=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,f); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if (R.tex[name]) gl.deleteTexture(R.tex[name]); if (R.fbo[name]) gl.deleteFramebuffer(R.fbo[name]);
    R.tex[name]=t; R.fbo[name]=f;
  }
  function size(w,h){
    if (R.W===w && R.H===h) return;
    for (const k of ["cells","glow"]){ if (R.tex[k]) gl.deleteTexture(R.tex[k]); R.tex[k]=newTex(w,h,gl.LINEAR); }
    const hw=Math.max(1,w>>1), hh=Math.max(1,h>>1), qw=Math.max(1,w>>2), qh=Math.max(1,h>>2);
    target("bloom",hw,hh); target("glowH",hw,hh); target("glowQ",qw,qh);
    R.W=w; R.H=h; R.hw=hw; R.hh=hh; R.qw=qw; R.qh=qh;
  }
  function bindT(unit, tex){ gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D, tex); }
  function pass(fbo, w, h, A, B, ga, gb){
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0,0,w,h);
    gl.useProgram(R.mix.p); bindT(0,A); bindT(1,B||A);
    gl.uniform1i(R.mix.u.A,0); gl.uniform1i(R.mix.u.B,1); gl.uniform2f(R.mix.u.size,w,h); gl.uniform1f(R.mix.u.ga,ga); gl.uniform1f(R.mix.u.gb,gb);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  const api = {
    lost:false,
    setMask(tile, key){ if (R.maskKey===key) return; R.maskKey=key; gl.deleteTexture(R.tex.mask); R.tex.mask=newTex(tile.width,tile.height,gl.NEAREST);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,tile); },
    // f: { w,h, cw,ch, px, cells:Uint8Array, glow:Uint8Array|null, bloom, glow strength, useMask, grainA, grainTile, grainOff:[x,y], dots:[[x,y,s],...] }
    draw(f){
      if (api.lost) return;
      size(f.w, f.h);
      bindT(0, R.tex.cells); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,f.w,f.h,gl.RGBA,gl.UNSIGNED_BYTE,f.cells);
      const a1 = f.bloom>0 ? Math.min(1, f.bloom*0.55) : 0, a2 = f.glowOn ? Math.min(1, f.glow*0.8) : 0;
      gl.bindVertexArray(R.vao); gl.disable(gl.BLEND);
      const useBloom = a1>0 || a2>0;
      if (a2>0){
        bindT(0, R.tex.glow); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,f.w,f.h,gl.RGBA,gl.UNSIGNED_BYTE,f.glowPix);
        pass(R.fbo.glowH, R.hw, R.hh, R.tex.glow, null, 1, 0);
        pass(R.fbo.glowQ, R.qw, R.qh, R.tex.glowH, null, 1, 0);
      }
      if (useBloom) pass(R.fbo.bloom, R.hw, R.hh, R.tex.cells, a2>0 ? R.tex.glowQ : null, a1, a2);
      if (f.grainA>0 && f.grainTile && R.grainTile!==f.grainTile){ gl.deleteTexture(R.tex.grain); R.tex.grain=newTex(256,256,gl.NEAREST); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,f.grainTile); R.grainTile=f.grainTile; }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null); gl.viewport(0,0,f.cw,f.ch);
      const F=R.fin; gl.useProgram(F.p);
      bindT(0,R.tex.cells); bindT(1,R.tex.bloom); bindT(2,R.tex.mask); bindT(3,R.tex.grain);
      gl.uniform1i(F.u.cells,0); gl.uniform1i(F.u.bloom,1); gl.uniform1i(F.u.maskT,2); gl.uniform1i(F.u.grainT,3);
      gl.uniform2f(F.u.canvas,f.cw,f.ch); gl.uniform1i(F.u.px,f.px); gl.uniform1i(F.u.useMask,f.useMask?1:0); gl.uniform1i(F.u.useBloom,useBloom?1:0);
      gl.uniform1f(F.u.grainA, f.grainA); gl.uniform2i(F.u.grainOff, f.grainOff[0], f.grainOff[1]);
      gl.drawArrays(gl.TRIANGLES,0,3);
      // registration dots: a soft halo, then the dot
      if (f.dots && f.dots.length){
        const key=f.dotsKey;
        if (R.dotsKey!==key){
          const v=new Float32Array(f.dots.length*24), X=x=>x/f.cw*2-1, Y=y=>1-y/f.ch*2; let o=0;
          const quad=(x,y,w,h)=>{ const a=X(x),b=Y(y),c=X(x+w),d=Y(y+h); v.set([a,b,c,b,a,d, a,d,c,b,c,d],o); o+=12; };
          for (const [x,y,s] of f.dots) quad(x-1,y-1,s+2,s+2);
          for (const [x,y,s] of f.dots) quad(x,y,s,s);
          gl.bindBuffer(gl.ARRAY_BUFFER,R.rbuf); gl.bufferData(gl.ARRAY_BUFFER,v,gl.STATIC_DRAW); R.dotsKey=key; R.dotsN=f.dots.length;
        }
        gl.useProgram(R.rect.p); gl.bindVertexArray(R.rvao);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform4f(R.rect.u.c, 230/255,230/255,230/255,0.25); gl.drawArrays(gl.TRIANGLES,0,R.dotsN*6);
        gl.uniform4f(R.rect.u.c, 230/255,230/255,230/255,1);    gl.drawArrays(gl.TRIANGLES,R.dotsN*6,R.dotsN*6);
        gl.disable(gl.BLEND); gl.bindVertexArray(null);
      }
    }
  };
  cv.addEventListener("webglcontextlost", e=>{ e.preventDefault(); api.lost=true; });
  cv.addEventListener("webglcontextrestored", ()=>{ setup(); api.lost=false; maskKey=""; });
  try { setup(); } catch(err){ console.warn("WebGL2 renderer failed, using canvas:", err); return "replace"; }
  return api;
}
let GLR = makeGL(view);
if (GLR==="replace"){ const f=view.cloneNode(false); view.replaceWith(f); view=f; GLR=null; }   // this canvas already holds a WebGL context: swap in a fresh one for 2D
const vctx = GLR ? null : view.getContext("2d");
let lastSoft="", PX=4, CW=0, CH=0, dpr=1, maskPat=null, grainTiles=[], maskKey="";

const DETAIL_MAX = { high: 8, normal: 5, fast: 3 };   // max device pixels per cell
function resize(){
  dpr = window.devicePixelRatio || 1;
  // when the panel is open, the picture is centred in the space beside it; otherwise in the whole window
  const panel=document.getElementById("panel"), open=!document.body.classList.contains("hide-ui");
  const reserve = open ? panel.offsetWidth + 2*parseFloat(getComputedStyle(panel).right || 0) : 0;
  document.getElementById("stage").style.right = reserve+"px";
  const aw = Math.max(50, innerWidth - reserve);
  // on-screen size always fills the space; the drawing resolution is capped so big screens stay fast
  const fit = Math.min(aw/W, innerHeight/H);
  PX = Math.max(1, Math.min(DETAIL_MAX[P.detail] || 5, Math.floor(fit*dpr)));
  CW = W*PX; CH = H*PX;
  view.width = CW; view.height = CH;
  view.style.width = Math.floor(W*fit)+"px"; view.style.height = Math.floor(H*fit)+"px";
  view.style.imageRendering = (fit*dpr <= PX+0.01) ? "pixelated" : "auto";
  maskKey="";
}

function buildMask(){
  const key = PX+"|"+P.gap+"|"+P.shade;
  if (key===maskKey) return; maskKey=key;
  const c=document.createElement("canvas"); c.width=c.height=PX; const x=c.getContext("2d");
  let gap = Math.round(PX*P.gap); if (P.gap>0 && PX>=3) gap=Math.max(1,gap); if (gap>=PX) gap=PX-1;
  const s = PX-gap;
  x.fillStyle="rgb(14,14,14)"; x.fillRect(0,0,PX,PX);
  const edge = Math.round(255 - P.shade*150);
  if (s>=3){
    const g=x.createRadialGradient(s*0.42,s*0.36,0, s*0.5,s*0.5,s*0.78);
    g.addColorStop(0,"#fff"); g.addColorStop(0.55,`rgb(${(255+edge)>>1},${(255+edge)>>1},${(255+edge)>>1})`); g.addColorStop(1,`rgb(${edge},${edge},${edge})`);
    x.fillStyle=g;
  } else x.fillStyle="#fff";
  x.fillRect(0,0,s,s);
  if (GLR) GLR.setMask(c, key); else maskPat = vctx.createPattern(c,"repeat");
}

function buildGrain(){
  grainTiles=[];
  for (let n=0;n<4;n++){
    const c=document.createElement("canvas"); c.width=c.height=256; const x=c.getContext("2d");
    const d=x.createImageData(256,256), u=new Uint32Array(d.data.buffer);
    for (let i=0;i<u.length;i++){ const v=(Math.random()*255)|0; u[i]=pack(v,v,v); }
    x.putImageData(d,0,0); grainTiles.push(GLR ? c : vctx.createPattern(c,"repeat"));
  }
}

function render(dt=1/60){
  // cells → small buffer
  const ghost=P.ghost, fy=floorY, anyHeat=hotCount>0;
  if (SIM) SIM.paint(W, H, tick, anyHeat?1:0);
  else for (let i=0;i<N;i++){
    const t=type[i];
    if (t===EMPTY){ out[i]=0xff000000; continue; }
    if (!RSPECIAL[t]){ out[i] = (anyHeat && heat[i]>3) ? heatTint(col[i], heat[i]) : col[i]; continue; }   // ordinary cell
    if (t===SMOKE||t===STEAM){ const l=life[i]; out[i] = l>=50 ? col[i] : scale(col[i], l/50); }
    else if ((t===PGAS && life[i]>0 && life[i]<80) || (t===FUME && life[i]<80)) out[i]=scale(col[i], life[i]/80);
    else if (t===OIL && i+W<N && type[i+W]===WATER){ const x=i%W; out[i]=mix(col[i], RAINBOW[((x+(tick>>2))>>1)%48], 0.5); }
    else if (t===PVAPOR) out[i]=scale(col[i], 0.22*Math.min(1,life[i]/60));
    else if (t===SLIME){   // glossy top surface and a slow wobbling sheen
      out[i] = (i>=W && type[i-W]!==SLIME) ? mix(col[i], 0xffffffff, 0.22) : col[i];
    }
    else if (t===GLASS){   // clear glass: bright rim, see-through-looking middle, a glint sweeping across now and then
      const x=i%W, y=(i/W)|0;
      const edge = (x>0 && type[i-1]!==GLASS) || (x<W-1 && type[i+1]!==GLASS) || (y>0 && type[i-W]!==GLASS) || (i+W<N && type[i+W]!==GLASS);
      let c = edge ? mix(col[i], pack(228,250,252), 0.5) : mix(scale(col[i],0.42), pack(10,30,36), 0.2);
      const g = (x + y + (tick>>1)) % 150;
      if (g<3) c = mix(c, pack(255,255,255), g===1 ? 0.85 : 0.45);
      out[i]=c;
    }
    else if (t===CORRUPT) out[i]= (rnd()<0.04) ? pack(255-R(col[i]),255-G(col[i]),255-B(col[i])) : col[i];
    else out[i]=col[i];
    if (anyHeat && heat[i]>3 && t!==FIRE) out[i]=heatTint(out[i], heat[i]);
  }
  const masking = tool==="mask" || tool==="unmask";
  if (fy<H){
    const g = masking ? Math.max(ghost,0.4) : ghost;
    if (g>0) for (let i=fy*W;i<N;i++) if (srcType[i] && !type[i]) out[i]=scale(srcCol[i],g);
    if (fy>0){ const row=(fy-1)*W; for (let x=0;x<W;x++){ if (srcType[row+x]||srcType[Math.min(N-1,row+W+x)]) out[row+x]=mix(out[row+x], 0xffd8d8d8, 0.35); } }
  }
  for (const s of sparks){
    const x=s.x|0, y=s.y|0; if (x<0||x>=W||y<0||y>=H) continue;
    out[y*W+x] = s.debris ? s.c : (rnd()<0.5 ? FIREC[4] : FIREC[3]);
  }
  if (masking || P.showMask){
    const MT=pack(70,220,255);
    for (let i=0;i<N;i++) if (mask[i]) out[i] = mix(out[i]===0xff000000 ? pack(10,30,40) : out[i], MT, 0.35);
  }
  if (eruption){
    for (const j of eruption.jets){
      const top=Math.max(0,fy-j.h);
      for (let y=fy-1; y>=top; y--){
        if (rnd()<0.12) continue;
        const f = (y-top) < 4 ? 0.55 : 1;
        out[y*W+j.x] = f<1 ? scale(pick(JETC),f) : pick(JETC);
      }
    }
  }
  // ripple: rows slide back and forth in a travelling wave
  const ramp = P.ripple*2.5 + rippleEv*4;
  rippleEv = Math.max(0, rippleEv - 0.24*dt);   // time-based, so the ripple runs at the same pace on 60 Hz and 120 Hz screens
  ripplePh += 5.4*dt;
  if (ramp > 0.3){
    if (!rippleBuf || rippleBuf.length!==W) rippleBuf = new Uint32Array(W);
    for (let y=0;y<H;y++){
      const off = Math.round(ramp * Math.sin(y*0.11 + ripplePh) * (0.55 + 0.45*Math.sin(y*0.027 - ripplePh*0.6)));
      if (!off) continue;
      const row=y*W; rippleBuf.set(out.subarray(row,row+W));
      for (let x=0;x<W;x++){ const sx=x-off; out[row+x] = (sx>=0&&sx<W) ? rippleBuf[sx] : 0xff000000; }
    }
  }
  if (!GLR) sctx.putImageData(imgData,0,0);
  // glow source: only lava and acid
  let anyGlow=false;
  if (P.glow>0){
    const hh=hotCount>0;
    if (SIM) anyGlow = SIM.glowfill(W, H, hh?1:0)===1;
    else for (let i=0;i<N;i++){ if (GLOWT[type[i]] || (hh && heat[i]>90)){ gout[i]=out[i]; anyGlow=true; } else gout[i]=0xff000000; }
    if (eruption){ anyGlow=true; for (const j of eruption.jets){ const top=Math.max(0,fy-j.h); for (let y=fy-1;y>=top;y--) gout[y*W+j.x]=out[y*W+j.x]; } }
    if (anyGlow && !GLR) gctx.putImageData(gData,0,0);
    if (anyGlow && P.glow<=0) anyGlow=false;
  }

  if (GLR){ drawGL(anyGlow); return; }
  // upscale crisp
  const c=vctx;
  c.globalCompositeOperation="source-over"; c.globalAlpha=1; c.filter="none";
  c.imageSmoothingEnabled=false;
  c.drawImage(small,0,0,CW,CH);

  // cell mask (gaps + per-cell gradient)
  if (PX>=2 && (P.gap>0 || P.shade>0)){
    buildMask();
    c.globalCompositeOperation="multiply"; c.fillStyle=maskPat; c.fillRect(0,0,CW,CH);
  }

  // glow + lava glow: blurred cheaply by shrinking and smoothly scaling back up (no per-frame blur filter)
  if (P.bloom>0 || anyGlow){
    const hw=Math.max(1,W>>1), hh=Math.max(1,H>>1), qw=Math.max(1,W>>2), qh=Math.max(1,H>>2);
    bhctx.globalCompositeOperation="copy"; bhctx.globalAlpha=1; bhctx.imageSmoothingEnabled=true;
    if (P.bloom>0){ bhctx.globalAlpha=Math.min(1,P.bloom*0.55); bhctx.drawImage(small,0,0,hw,hh); }
    else bhctx.clearRect(0,0,hw,hh);
    if (anyGlow){
      g2ctx.globalCompositeOperation="copy"; g2ctx.imageSmoothingEnabled=true; g2ctx.drawImage(glowC,0,0,hw,hh);
      g4ctx.globalCompositeOperation="copy"; g4ctx.imageSmoothingEnabled=true; g4ctx.drawImage(glowH,0,0,qw,qh);
      bhctx.globalCompositeOperation="lighter"; bhctx.globalAlpha=Math.min(1,P.glow*0.8); bhctx.drawImage(glowQ,0,0,hw,hh);
    }
    bhctx.globalAlpha=1; bhctx.globalCompositeOperation="source-over";
    c.globalCompositeOperation="lighter"; c.globalAlpha=1; c.imageSmoothingEnabled=true;
    c.drawImage(bloomH,0,0,CW,CH);
  }

  // grain
  if (P.grain>0 && grainTiles.length){
    c.globalCompositeOperation="overlay"; c.globalAlpha=P.grain*0.4;
    const ox=(Math.random()*256)|0, oy=(Math.random()*256)|0;
    c.save(); c.translate(ox,oy); c.fillStyle=grainTiles[tick&3]; c.fillRect(-ox,-oy,CW,CH); c.restore();
    c.globalAlpha=1;
  }

  // registration dots
  c.globalCompositeOperation="source-over";
  if (P.dots){
    const cols = Math.max(4, Math.round(12*(W/H)/1.5)), rows = 8;
    const gap = Math.max(PX>=3?1:0, Math.round(PX*P.gap)), s=Math.max(1,PX-gap);
    for (let j=0;j<rows;j++) for (let i=0;i<cols;i++){
      const cx=Math.floor((i+0.5)*W/cols), cy=Math.floor((j+0.5)*H/rows);
      c.fillStyle="rgba(230,230,230,0.25)"; c.fillRect(cx*PX-1, cy*PX-1, s+2, s+2);
      c.fillStyle="#e6e6e6"; c.fillRect(cx*PX, cy*PX, s, s);
    }
  }
  const sf = P.soft>0 ? `blur(${P.soft}px)` : "none";
  if (sf!==lastSoft){ view.style.filter=sf; lastSoft=sf; }
}

function dotRects(){
  const cols = Math.max(4, Math.round(12*(W/H)/1.5)), rows = 8;
  const gap = Math.max(PX>=3?1:0, Math.round(PX*P.gap)), s=Math.max(1,PX-gap), r=[];
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++){ const cx=Math.floor((i+0.5)*W/cols), cy=Math.floor((j+0.5)*H/rows); r.push([cx*PX, cy*PX, s]); }
  return r;
}
let dotCache=null, dotCacheKey="";
function drawGL(anyGlow){
  const useMask = PX>=2 && (P.gap>0 || P.shade>0);
  if (useMask) buildMask();
  let dots=null, dk="";
  if (P.dots){ dk=`${W}|${H}|${PX}|${P.gap}|${CW}|${CH}`; if (dk!==dotCacheKey){ dotCache=dotRects(); dotCacheKey=dk; } dots=dotCache; }
  const grainA = (P.grain>0 && grainTiles.length) ? P.grain*0.4 : 0;
  GLR.draw({ w:W, h:H, cw:CW, ch:CH, px:PX, cells:new Uint8Array(out.buffer, out.byteOffset, N*4),
    glowOn:anyGlow, glowPix: anyGlow ? new Uint8Array(gout.buffer, gout.byteOffset, N*4) : null, bloom:P.bloom, glow:P.glow, useMask,
    grainA, grainTile: grainA>0 ? grainTiles[tick&3] : null, grainOff:[(Math.random()*256)|0, (Math.random()*256)|0], dots, dotsKey:dk });
  const sf = P.soft>0 ? `blur(${P.soft}px)` : "none";
  if (sf!==lastSoft){ view.style.filter=sf; lastSoft=sf; }
}

/* ───────────────────────── cycle buttons (replace native dropdowns) ───────────────────────── */
function makeCycler(sel){
  const btn=document.createElement("button"); btn.className="cyc"; btn.type="button";
  const lab=document.createElement("span"); btn.appendChild(lab);
  sel.classList.add("cyc-src"); sel.after(btn);
  const show=()=>{ lab.textContent = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : ""; };
  btn.addEventListener("click", e=>{
    const n=sel.options.length; let i=sel.selectedIndex + ((e.shiftKey || (e.offsetX < btn.clientWidth*0.3)) ? -1 : 1);
    sel.selectedIndex=(i+n)%n; sel.dispatchEvent(new Event("change",{bubbles:true})); show();
  });
  new MutationObserver(show).observe(sel,{attributes:true,childList:true});
  sel._show=show; show();
}
function refreshCyclers(){ document.querySelectorAll("select.cyc-src").forEach(s=>s._show && s._show()); }

/* ───────────────────────── collapsible sections ───────────────────────── */
function makeSections(){
  let closed={}; try { closed=JSON.parse(localStorage.getItem("pixeco-folds")||"{}"); } catch(e){}
  document.querySelectorAll("#panel .inner h3").forEach(h=>{
    const sec=document.createElement("div"); sec.className="sec";
    let n=h.nextSibling;
    while (n && !(n.nodeType===1 && n.tagName==="H3")){ const nx=n.nextSibling; sec.appendChild(n); n=nx; }
    h.after(sec); h.classList.add("fold");
    const key=h.textContent.trim().toLowerCase();
    const set=c=>{ h.classList.toggle("closed",c); sec.classList.toggle("closed",c); };
    set(!!closed[key]);
    h.addEventListener("click", ()=>{ const c=!h.classList.contains("closed"); set(c); closed[key]=c; try{ localStorage.setItem("pixeco-folds", JSON.stringify(closed)); }catch(e){} });
  });
}

/* ───────────────────────── UI cells ───────────────────────── */
// one font pixel = one UI cell, sized to whole device pixels so the ModernDOS glyphs land exactly on the cell grid
function setUIScale(){
  const dpr = window.devicePixelRatio || 1;
  const dev = dpr >= 1.5 ? 3 : 2;
  document.documentElement.style.setProperty("--k", (dev/dpr)+"px");
}
function setCellVars(){
  const st=document.documentElement.style;
  st.setProperty("--on", Math.round((1-Math.min(0.5,P.gap))*100)+"%");
  st.setProperty("--edge", (1-P.shade*0.55).toFixed(2));
}
function fillRange(el){
  const mn=+el.min||0, mx=+el.max||1, v=+el.value;
  el.style.setProperty("--v", ((v-mn)/(mx-mn)*100).toFixed(1)+"%");
}

/* ───────────────────────── loop ───────────────────────── */
let last=performance.now(), fpsAcc=0, fpsN=0, simAcc=0, drawAcc=0, drawDt=0;
// frame-rate lock: 60 or 30 draws a second (the simulation keeps the same pace either way); click the FPS readout to switch
let fpsLock = 60; try { if (localStorage.getItem("pixeco-fpslock")==="30") fpsLock=30; } catch(e){}
function showFps(fps){ document.getElementById("st-fps").textContent = `${fps==null ? "--" : fps}/${fpsLock} FPS`; }
function toggleFpsLock(){ fpsLock = fpsLock===60 ? 30 : 60; try { localStorage.setItem("pixeco-fpslock", String(fpsLock)); } catch(e){} drawAcc=0; fpsAcc=0; fpsN=0; showFps(null); }
{ const el=document.getElementById("st-fps"); el.addEventListener("click", toggleFpsLock); el.addEventListener("keydown", e=>{ if (e.key==="Enter"||e.key===" "){ e.preventDefault(); e.stopPropagation(); toggleFpsLock(); } }); }
const STEP_BUDGET=14;   // ms of simulation per frame; past this the sim slows down rather than the animation stuttering
function frame(now){
  const dt = Math.min(0.1,(now-last)/1000); last=now;
  fpsAcc+=dt; if (fpsAcc>0.5){ showFps(Math.round(fpsN/fpsAcc)); fpsAcc=0; fpsN=0; }
  if (running){
    if (reveal < H){
      reveal += dt * H / P.fadeSecs;
      revealRowsTo(Math.floor(reveal));
      floorY = Math.min(H, Math.floor(reveal));
      if (reveal>=H){ floorY=H; holding=false; }
    }
    if (!holding){
      simAcc += dt * 60 * P.speed;
      const t0=performance.now();
      let n=0; while (simAcc >= 1 && n < 12){
        step(); simAcc -= 1; n++;
        if (performance.now()-t0 > STEP_BUDGET){ simAcc = Math.min(simAcc, 1); break; }   // out of time this frame
      }
      if (simAcc > 3) simAcc = 0;   // machine can't keep up: drop the backlog instead of stalling
    }
  }
  // draw at most fpsLock times a second: high-refresh screens (120/144 Hz) would otherwise redraw identical frames
  const fi = 1/fpsLock;
  drawAcc += dt; drawDt += dt;
  if (drawAcc >= fi - 0.002){
    drawAcc = Math.min(drawAcc - fi, fi); if (drawAcc<0) drawAcc=0;
    render(drawDt); drawDt=0; fpsN++;
  }
  requestAnimationFrame(frame);
}

/* ───────────────────────── brush ───────────────────────── */
let tool="fire", painting=false;
// the full palette: every material in the sim. d = density per stroke; over = may paint over existing cells
const ALL_BRUSHES = [
  ["fire","Fire"], ["water","Water"], ["lava","Lava"], ["oil","Oil"],
  ["m:petrol","Petrol"], ["m:slime","Slime"], ["acid","Acid"], ["m:acidrain","AcidRn"], ["snow","Snow"],
  ["m:ice","Ice"], ["steam","Steam"], ["m:smoke","Smoke"], ["gas","Gas"],
  ["m:fume","Fumes"], ["m:sand","Sand"], ["m:sandstone","Sndstn"], ["m:soil","Soil"],
  ["m:mud","Mud"], ["m:rock","Rock"], ["m:metal","Metal"], ["m:rust","Rust"],
  ["m:wood","Wood"], ["m:sulphur","Sulphr"], ["m:glass","Glass"], ["m:ember","Ember"],
  ["m:ash","Ash"], ["m:dye","Dye"], ["m:blue","Blue"], ["moss","Moss"],
  ["grass","Grass"], ["roots","Roots"], ["m:mushroom","Mushrm"],
  ["corrupt","Glitch"], ["erase","Erase"]
];
const MAT = {
  petrol:   { t:()=>PETROL,   c:()=>jit(pack(158,26,16),0.15), d:0.55 },
  slime:    { t:()=>SLIME,    c:()=>jit(pack(238,138,190),0.12), d:0.7 },
  acidrain: { t:()=>WACID,    c:()=>jit(pick(WACIDC),0.1), l:()=> (400+rnd()*400)|0, d:0.25 },
  ice:      { t:()=>ICE,      c:()=>iceCol(), d:1 },
  smoke:    { t:()=>SMOKE,    c:()=>pick(SMOKEC), l:()=> (80+rnd()*120)|0, d:0.5 },
  fume:     { t:()=>FUME,     c:()=>pick(FUMEC), l:()=> (300+rnd()*300)|0, d:0.5 },
  sand:     { t:()=>SAND,     c:()=>jit(pack(204,172,94),0.12), d:0.7 },
  sandstone:{ t:()=>SANDSTONE,c:()=>jit(pack(200,168,90),0.1), d:1 },
  soil:     { t:()=>SOIL,     c:()=>jit(pack(96,64,38),0.15), d:1 },
  mud:      { t:()=>MUD,      c:()=>jit(pack(66,44,26),0.15), d:0.8 },
  rock:     { t:()=>SOLID,    c:()=>jit(pack(92,94,104),0.15), d:1 },
  metal:    { t:()=>METAL,    c:()=>jit(pack(168,168,176),0.06), d:1 },
  rust:     { t:()=>RUST,     c:()=>rustCol(pack(168,168,176)), d:1 },
  wood:     { t:()=>TAN,      c:()=>jit(pack(200,164,112),0.12), d:1 },
  sulphur:  { t:()=>SULPHUR,  c:()=>jit(pack(244,210,28),0.08), d:1 },
  glass:    { t:()=>GLASS,    c:()=>glassCol(pack(150,214,224)), d:1 },
  ember:    { t:()=>EMBER,    c:()=>jit(pack(232,35,26),0.1), d:1 },
  ash:      { t:()=>ASH,      c:()=>jit(pick(ASHC),0.15), d:0.6 },
  dye:      { t:()=>DYEL,     c:()=>jit(pack(106,47,184),0.12), d:0.6 },
  blue:     { t:()=>WET,      c:()=>jit(pack(27,116,196),0.12), d:1 },
  flower:   { t:()=>FLOWER,   c:()=>jit(pick(FLOWERC),0.08), d:0.06 },
  mushroom: { t:()=>MUSHROOM, c:()=>jit(pick(MUSHC),0.06), d:0.06 },
};
function buildAllBrushes(){
  const g=document.getElementById("tools-all");
  g.innerHTML = ALL_BRUSHES.map(([id,label])=>`<button data-tool="${id}">${label}</button>`).join("");
  g.querySelectorAll("button").forEach(b=>b.onclick=()=>{ tool=b.dataset.tool; syncUI(); });
}
let brushSet="select";
function setBrushSet(v){
  brushSet=v;
  document.getElementById("tools").style.display = v==="select" ? "" : "none";
  document.getElementById("tools-all").style.display = v==="all" ? "" : "none";
  document.querySelectorAll("#brushset button").forEach(b=>b.classList.toggle("on", b.dataset.set===v));
  try { localStorage.setItem("pixeco-brushset", v); } catch(e){}
}

function paintAt(ev){
  const r=view.getBoundingClientRect();
  const gx=Math.floor((ev.clientX-r.left)/r.width*W), gy=Math.floor((ev.clientY-r.top)/r.height*H);
  const rad=P.brush, bottom=floorY;
  if (tool==="mask" || tool==="unmask"){
    for (let dy=-rad;dy<=rad;dy++) for (let dx=-rad;dx<=rad;dx++){
      if (dx*dx+dy*dy>rad*rad) continue;
      const x=gx+dx, y=gy+dy; if (x<0||x>=W||y<0||y>=H) continue;
      setMask(y*W+x, tool==="mask");
    }
    if (tool==="mask") applyMask();   // restore the original picture under the mask right away
    return;
  }
  for (let dy=-rad;dy<=rad;dy++) for (let dx=-rad;dx<=rad;dx++){
    if (dx*dx+dy*dy>rad*rad) continue;
    const x=gx+dx, y=gy+dy; if (x<0||x>=W||y<0||y>=bottom) continue;
    const i=y*W+x, t=type[i];
    if (tool.startsWith("m:")){
      const m=MAT[tool.slice(2)];
      if (!m || t!==EMPTY || rnd()>m.d) continue;
      type[i]=m.t(); col[i]=m.c(); life[i]=m.l ? m.l() : 0; heat[i]=0;
      continue;
    }
    if (tool!=="erase" && rnd()<0.45) continue;
    switch(tool){
      case "fire": if (t===EMPTY) setFire(i); else if (FLAM[t]) ignite(i); break;
      case "water": if (t===EMPTY){ type[i]=WATER; col[i]=jit(pick(WATERC),0.2); life[i]=0; } break;
      case "lava": if (t===EMPTY||FLAM[t]){ type[i]=LAVA; col[i]=jit(pick(LAVAC),0.2); life[i]=0; } break;
      case "corrupt": if (t!==EMPTY && !mask[i] && rnd()<0.5){ type[i]=CORRUPT; col[i]=corruptCol(col[i]); life[i]=(300+rnd()*700)|0; } break;
      case "roots": if (t===EMPTY && rnd()<0.08){ const v=rnd()<0.25; type[i]=v?VINE:ROOT; col[i]=v?jit(pick(VINEC),0.1):jit(pick(ROOTC),0.06); life[i]=(15+rnd()*40)|0; } break;
      case "oil": if (t===EMPTY){ type[i]=OIL; col[i]=jit(pack(54,35,18),0.3); life[i]=0; } break;
      case "acid": if (t===EMPTY){ type[i]=ACID; col[i]=jit(pick(ACIDC),0.12); life[i]=0; } break;
      case "snow": if (t===EMPTY){ type[i]=SNOWP; col[i]=jit(pack(236,240,244),0.06); life[i]=0; } break;
      case "gas": if (t===EMPTY){ type[i]=PGAS; col[i]=jit(pack(244,150,196),0.15); life[i]=(500+rnd()*600)|0; } break;
      case "steam": if (t===EMPTY){ type[i]=STEAM; col[i]=pick(STEAMC); life[i]=(80+rnd()*140)|0; } break;
      case "moss": if (t!==WATER && t!==FIRE){ type[i]=MOSS; col[i]= t ? mix(jit(pick(MOSSC),0.2), col[i], 0.25) : jit(pick(MOSSC),0.2); life[i]=0; } break;
      case "grass": if (t===EMPTY||SUPPORT[t]){ type[i]=GRASS; col[i]=jit(pack(40,150,70),0.35); life[i]=(2+rnd()*10)|0; } break;
      case "erase": type[i]=EMPTY; heat[i]=0; break;
    }
  }
}
view.addEventListener("pointerdown", e=>{ painting=true; view.setPointerCapture(e.pointerId); paintAt(e); });
view.addEventListener("pointermove", e=>{ if (painting) paintAt(e); });
view.addEventListener("pointerup", ()=>painting=false);
view.addEventListener("pointercancel", ()=>painting=false);

/* ───────────────────────── image loading ───────────────────────── */
function loadFile(f){
  if (!f || !f.type.startsWith("image/")) return;
  const url=URL.createObjectURL(f), im=new Image();
  im.onload=()=>{ sourceImage=im; drawMode=false; clearMask(); restart(); };
  im.src=url;
}
document.getElementById("upload").onclick=()=>document.getElementById("file").click();
document.getElementById("file").onchange=e=>{ loadFile(e.target.files[0]); e.target.value=""; };
addEventListener("dragover", e=>{ e.preventDefault(); document.body.classList.add("dragging"); });
addEventListener("dragleave", e=>{ if (!e.relatedTarget) document.body.classList.remove("dragging"); });
addEventListener("drop", e=>{ e.preventDefault(); document.body.classList.remove("dragging"); loadFile(e.dataTransfer.files[0]); });
addEventListener("paste", e=>{ for (const it of e.clipboardData.items) if (it.type.startsWith("image/")){ loadFile(it.getAsFile()); break; } });

/* Procedural demo painting, so there's something to watch before you load your own */
function demoImage(){
  const w=300, h=400, c=document.createElement("canvas"); c.width=w; c.height=h; const x=c.getContext("2d");
  const r = (a,b)=>a+Math.random()*(b-a);
  x.fillStyle="#000"; x.fillRect(0,0,w,h);
  let g=x.createLinearGradient(0,0,0,230); g.addColorStop(0,"#0b1d4c"); g.addColorStop(0.55,"#2a5ca8"); g.addColorStop(1,"#86aed8");
  x.fillStyle=g; x.fillRect(0,0,w,240);
  x.filter="blur(4px)";
  for (let k=0;k<7;k++){ x.fillStyle=`rgba(236,240,242,${r(.6,.95)})`; x.beginPath(); x.ellipse(r(10,290),r(30,150),r(25,60),r(10,22),0,0,7); x.fill(); }
  x.filter="blur(1.5px)";
  x.fillStyle="#f4d21c"; x.beginPath(); x.arc(220,72,20,0,7); x.fill();
  // mountain
  x.fillStyle="#5c5f6a"; x.beginPath(); x.moveTo(-10,260); x.lineTo(80,120); x.lineTo(120,160); x.lineTo(170,90); x.lineTo(310,250); x.lineTo(310,270); x.lineTo(-10,270); x.fill();
  x.fillStyle="#f4f6f8"; x.beginPath(); x.moveTo(170,90); x.lineTo(145,125); x.lineTo(160,120); x.lineTo(172,134); x.lineTo(186,118); x.lineTo(200,126); x.fill();
  x.beginPath(); x.moveTo(80,120); x.lineTo(66,142); x.lineTo(80,136); x.lineTo(92,140); x.fill();
  // hills
  x.fillStyle="#2f7b3c"; x.beginPath(); x.moveTo(-10,250); x.bezierCurveTo(80,210,200,240,310,215); x.lineTo(310,400); x.lineTo(-10,400); x.fill();
  x.fillStyle="#1f5c33"; x.beginPath(); x.moveTo(-10,300); x.bezierCurveTo(90,270,180,310,310,280); x.lineTo(310,400); x.lineTo(-10,400); x.fill();
  // river
  x.fillStyle="#1b74c4"; x.beginPath(); x.moveTo(140,238); x.bezierCurveTo(120,280,200,300,150,340); x.bezierCurveTo(120,370,170,390,160,400); x.lineTo(230,400); x.bezierCurveTo(230,370,190,350,215,320); x.bezierCurveTo(240,285,165,270,160,238); x.fill();
  // tree
  x.fillStyle="#a8794c"; x.fillRect(46,215,11,72);
  x.fillStyle="#3f9a46"; for (let k=0;k<6;k++){ x.beginPath(); x.arc(52+r(-22,22),205+r(-25,10),r(12,20),0,7); x.fill(); }
  // candles / red markers
  for (let k=0;k<5;k++){ const cx=232+k*13, top=262+((k*7)%13); x.fillStyle="#e8231a"; x.fillRect(cx,top,5,44); x.fillStyle="#ffa43a"; x.beginPath(); x.ellipse(cx+2.5,top-5,2.5,5,0,0,7); x.fill(); }
  x.fillStyle="#2e1d0e"; x.beginPath(); x.ellipse(40,392,34,9,0,0,7); x.fill();
  x.fillStyle="#a8a8ae"; x.fillRect(214,215,6,60); x.fillRect(204,222,26,4); x.fillRect(206,236,22,3);
  // pink gas pocket in the sky, purple flowers, brown soil bank, tan hut
  x.fillStyle="#f4a3c0"; for (let k=0;k<5;k++){ x.beginPath(); x.ellipse(r(95,150),r(160,190),r(10,22),r(6,10),0,0,7); x.fill(); }
  x.fillStyle="#9e1a10"; x.beginPath(); x.moveTo(178,150); x.bezierCurveTo(186,180,170,205,184,232); x.lineTo(192,232); x.bezierCurveTo(180,205,196,180,186,150); x.fill();
  x.fillStyle="#d02a9a"; x.beginPath(); x.ellipse(250,200,14,7,0,0,7); x.fill();
  x.fillStyle="#6a2fb8"; for (let k=0;k<14;k++){ x.beginPath(); x.arc(r(100,200),r(300,330),r(2,4),0,7); x.fill(); }
  x.fillStyle="#5b3a22"; x.beginPath(); x.moveTo(170,400); x.bezierCurveTo(200,350,260,360,300,340); x.lineTo(300,400); x.fill();
  x.fillStyle="#d2b48c"; x.fillRect(70,300,34,26); x.fillStyle="#c49a6c"; x.beginPath(); x.moveTo(64,302); x.lineTo(87,284); x.lineTo(110,302); x.fill();
  // ochre path + dark voids
  x.fillStyle="#b38a3c"; x.beginPath(); x.moveTo(0,370); x.bezierCurveTo(60,350,100,380,140,365); x.lineTo(140,400); x.lineTo(0,400); x.fill();
  x.fillStyle="#000"; for (let k=0;k<4;k++){ x.beginPath(); x.ellipse(r(20,280),r(300,390),r(8,22),r(4,9),r(0,3),0,7); x.fill(); }
  // irregular silhouette with dark voids, like the source collages
  x.filter="none";
  const m=document.createElement("canvas"); m.width=w; m.height=h; const mx=m.getContext("2d");
  mx.filter="blur(6px)"; mx.fillStyle="#fff"; mx.beginPath();
  mx.moveTo(30,40); mx.bezierCurveTo(60,8,120,20,150,14); mx.bezierCurveTo(200,6,250,24,272,34);
  mx.bezierCurveTo(296,90,286,200,298,300); mx.lineTo(300,400); mx.lineTo(0,400); mx.lineTo(2,300); mx.bezierCurveTo(14,200,4,90,30,40); mx.fill();
  mx.fillStyle="#000"; for (let k=0;k<6;k++){ mx.beginPath(); mx.ellipse(r(30,270),r(30,200),r(10,30),r(6,16),r(0,3),0,7); mx.fill(); }
  x.globalCompositeOperation="destination-in"; x.drawImage(m,0,0);
  x.globalCompositeOperation="destination-over"; x.fillStyle="#000"; x.fillRect(0,0,w,h);
  x.globalCompositeOperation="source-over";
  // painterly noise
  const d=x.getImageData(0,0,w,h), p=d.data;
  for (let i=0;i<p.length;i+=4){ const n=(Math.random()-0.5)*40; p[i]+=n; p[i+1]+=n; p[i+2]+=n; }
  x.putImageData(d,0,0);
  return c;
}
const SAMPLE_SRC = window.SAMPLE_SRC || "assets/sample.jpg";   // set by assets/sample.js
function loadSample(){
  const im=new Image();
  im.onload=()=>{ sourceImage=im; drawMode=false; clearMask(); restart(); };
  im.onerror=()=>{ sourceImage=demoImage(); restart(); };   // fallback if the sample file can't load
  im.src=SAMPLE_SRC;
}
document.getElementById("demo").onclick=loadSample;
function startDraw(){
  const c=document.createElement("canvas"); c.width=4; c.height=4;   // an all-black picture: nothing to load
  sourceImage=c; drawMode=true; clearMask(); restart(); setBrushSet("all");
}
document.getElementById("draw").onclick=startDraw;

/* ───────────────────────── UI wiring ───────────────────────── */
const fmt = v => typeof v==="number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : "";
function syncUI(){
  document.querySelectorAll("[data-k]").forEach(el=>{
    const k=el.dataset.k;
    if (el.type==="checkbox") el.checked=!!P[k];
    else { el.value=String(P[k]); const o=el.parentElement.querySelector("output"); if (o) o.textContent=fmt(P[k]); if (el.type==="range") fillRange(el); }
  });
  document.querySelectorAll("button[data-tool]").forEach(b=>b.classList.toggle("on", b.dataset.tool===tool));
  document.getElementById("pause").checked = !running;
  refreshCyclers();
  setCellVars();
  document.body.classList.toggle("is-paused", !running);
}
document.querySelectorAll("[data-k]").forEach(el=>{
  el.addEventListener(el.tagName==="SELECT" ? "change" : "input", ()=>{
    const k=el.dataset.k;
    P[k] = el.type==="checkbox" ? el.checked : parseFloat(el.value);
    const o=el.parentElement.querySelector("output"); if (o) o.textContent=fmt(P[k]);
    if (el.type==="range") fillRange(el);
    if (k==="gap"||k==="shade") setCellVars();
    saveSettings();
  });
});
document.querySelectorAll("button[data-tool]").forEach(b=>b.onclick=()=>{ tool=b.dataset.tool; syncUI(); });

const introSel=document.getElementById("intro");
try { introSel.value = localStorage.getItem("pixeco-intro") || "fade"; } catch(e){}
introSel.onchange=()=>{ try{localStorage.setItem("pixeco-intro",introSel.value);}catch(e){} restart(); };

const resSel=document.getElementById("res");
try { resSel.value = localStorage.getItem("pixeco-res") || "480x320"; } catch(e){}
resSel.onchange=()=>{ try{localStorage.setItem("pixeco-res",resSel.value);}catch(e){} const [w,h]=resSel.value.split("x").map(Number); alloc(w,h); resize(); restart(); };

const detailSel=document.getElementById("detail");
detailSel.value = P.detail || "normal";
detailSel.onchange=()=>{ P.detail=detailSel.value; saveSettings(); resize(); };
document.getElementById("restart").onclick=restart;
buildAllBrushes();
document.querySelectorAll("#brushset button").forEach(b=>b.onclick=()=>setBrushSet(b.dataset.set));
try { setBrushSet(localStorage.getItem("pixeco-brushset")==="all" ? "all" : "select"); } catch(e){ setBrushSet("select"); }
document.getElementById("mask-clear").onclick=()=>{ clearMask(); };
document.getElementById("pause").onchange=e=>{ running=!e.target.checked; syncUI(); };
for (const k of ["rain","erupt","gas","moss","ignite","glitch","ripple"]) document.getElementById("ev-"+k).onclick=()=>EV[k]();

function toggleUI(){ document.body.classList.toggle("hide-ui"); resize(); }
document.getElementById("hide").onclick=toggleUI;
document.getElementById("show").onclick=toggleUI;

function fullscreen(){ if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); }
document.getElementById("full").onclick=fullscreen;
document.getElementById("reset-look").onclick=()=>{ Object.assign(P, DEFAULTS); saveSettings(); syncUI(); detailSel.value=P.detail; resize(); };

let dl=null;
if (window.claude && window.claude.use) window.claude.use("downloads").then(n=>{ dl=n; }).catch(()=>{});
function download(blob, name){
  if (dl){ dl.save({filename:name, data:blob}).catch(e=>{ if (e && e.code==="unavailable") dl=null; }); return; }
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
const stamp8 = () => new Date().toISOString().slice(0,19).replace(/[:T]/g,"-");
function snapshot(){ if (GLR) render(0); view.toBlob(b=>b && download(b, `tranquilizer-visualizer-${stamp8()}.png`), "image/png"); }
document.getElementById("snap").onclick=snapshot;

let recorder=null, chunks=[];
document.getElementById("rec").onclick=function(){
  if (recorder){ recorder.stop(); return; }
  if (!view.captureStream || typeof MediaRecorder==="undefined"){ this.textContent="No rec"; return; }
  const types=["video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm","video/mp4"];
  const mime=types.find(t=>MediaRecorder.isTypeSupported(t)) || "";
  recorder=new MediaRecorder(view.captureStream(30), mime ? {mimeType:mime, videoBitsPerSecond:16e6} : undefined);
  chunks=[];
  recorder.ondataavailable=e=>e.data.size && chunks.push(e.data);
  recorder.onstop=()=>{ const ext=(recorder.mimeType||"").includes("mp4")?"mp4":"webm"; download(new Blob(chunks,{type:recorder.mimeType}), `tranquilizer-visualizer-${stamp8()}.${ext}`); recorder=null; this.textContent="Record"; this.classList.remove("recording"); };
  recorder.start(250); this.textContent="■ Stop"; this.classList.add("recording");
};

addEventListener("keydown", e=>{
  if ((e.target.tagName==="INPUT" && e.target.type!=="checkbox") || e.target.tagName==="SELECT" || e.metaKey || e.ctrlKey) return;
  const k=e.key.toLowerCase();
  if (k===" " || k==="p"){ e.preventDefault(); running=!running; syncUI(); }
  else if (k==="enter") restart();
  else if (k==="r") EV.rain(); else if (k==="e") EV.erupt(); else if (k==="g") EV.gas();
  else if (k==="m") EV.moss(); else if (k==="i") EV.ignite(); else if (k==="x") EV.glitch();
  else if (k==="h") toggleUI(); else if (k==="f") fullscreen(); else if (k==="s") snapshot();
  else if (k==="[" || k==="]"){
    const sp=[0.1,0.25,0.5,0.75,1,1.5,2,3,4]; let idx=sp.indexOf(P.speed); if (idx<0) idx=4;
    idx=Math.max(0,Math.min(sp.length-1, idx+(k==="]"?1:-1))); P.speed=sp[idx]; saveSettings(); syncUI();
  }
  else if (k==="d"){ P.dots=!P.dots; saveSettings(); syncUI(); }
  else if (k==="q"){ tool="mask"; syncUI(); }
  else if (k==="c"){ tool="corrupt"; syncUI(); }
  else if (k==="t"){ tool="roots"; syncUI(); }
  else if (k==="v"){ EV.ripple(); }
  else if (k==="w"){ tool="unmask"; syncUI(); }
  else if ("1234567890-".includes(k)){ tool={1:"fire",2:"water",3:"lava",4:"oil",5:"acid",6:"snow",7:"moss",8:"grass",9:"gas",0:"steam","-":"erase"}[k]; syncUI(); }
});
addEventListener("resize", ()=>{ setUIScale(); resize(); });

/* ───────────────────────── boot ───────────────────────── */
bootWasm().then(()=>{
{ const [w,h]=resSel.value.split("x").map(Number); alloc(w||480,h||320); }
document.querySelectorAll('#panel select').forEach(makeCycler);
makeSections();
setUIScale(); resize(); buildGrain(); syncUI();
sourceImage = null; restart();
loadSample();
requestAnimationFrame(frame);
});
})();
