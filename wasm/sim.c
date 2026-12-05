/* Tranquilizer Visualizer — simulation core, compiled to WebAssembly.
   A line-for-line port of the JavaScript cell updates. The page's JavaScript still runs the
   events, brushes, masking and UI; it shares these arrays with this module (no copying).
   Build: clang --target=wasm32 -O3 -nostdlib -mnontrapping-fptoint -mbulk-memory ... (see build.sh) */
#include <stdint.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define IMPORT(name) __attribute__((import_module("env"), import_name(#name)))
IMPORT(pow) double js_pow(double a, double b);

#define MAXN (512*512)
enum { EMPTY=0, SOLID=1, POWDER=2, WATER=3, GRASS=4, FIRE=5, SMOKE=6, STEAM=7, MOSS=8, EMBER=9, TAN=10, CHALK=11, WET=12,
       ASH=13, CHAR=14, SOIL=15, MUD=16, SANDSTONE=17, SAND=18, GLASS=19, PGAS=20, DYE=21, DYEL=22,
       LAVA=23, SNOW=24, SNOWP=25, ICE=26, FLOWER=27, OIL=28, SULPHUR=29, FUME=30, ACID=31, METAL=32, RUST=33, PETROL=34,
       WACID=35, MUSHROOM=36, CORRUPT=37, PVAPOR=38, FEMBER=39, ROOT=40, VINE=41, SLIME=42 };
#define NT 64

/* ── shared memory (JavaScript makes typed-array views onto these) ── */
uint8_t  type[MAXN], stamp[MAXN], heat[MAXN], mask[MAXN], srcType[MAXN], mT[MAXN];
uint32_t col[MAXN], srcCol[MAXN], mC[MAXN], out[MAXN], gout[MAXN];
int16_t  life[MAXN], mL[MAXN];
#define RTN (1<<20)
float    RT[RTN];
int8_t   windRow[2048];
uint8_t  SUPPORT[NT], LOOSE[NT], SLOW[NT], DOZE[NT], RSPECIAL[NT], GLOWT[NT];
float    FLAM[NT], DRIP[NT], DRIFT[NT];
double   PR[16];          /* parameters, written by JS before each call */
int32_t  HS[8];           /* 0 hotCount, 1 heatY0, 2 heatY1, 3 fumeCount, 4 spark count */
float    SPK[6*4096];     /* debris sparks from steam blasts: x, y, vx, vy, colour bits, unused */

enum { P_DRIP, P_MOSS, P_GROW, P_SPREAD, P_HEAT, P_ERODE, P_CONDENSE, P_WILDFIRE, P_MOSSBOOST, P_ANYMASK };

EXPORT(p_type)    uint8_t*  p_type(void){ return type; }
EXPORT(p_stamp)   uint8_t*  p_stamp(void){ return stamp; }
EXPORT(p_heat)    uint8_t*  p_heat(void){ return heat; }
EXPORT(p_mask)    uint8_t*  p_mask(void){ return mask; }
EXPORT(p_srcType) uint8_t*  p_srcType(void){ return srcType; }
EXPORT(p_mT)      uint8_t*  p_mT(void){ return mT; }
EXPORT(p_col)     uint32_t* p_col(void){ return col; }
EXPORT(p_srcCol)  uint32_t* p_srcCol(void){ return srcCol; }
EXPORT(p_mC)      uint32_t* p_mC(void){ return mC; }
EXPORT(p_out)     uint32_t* p_out(void){ return out; }
EXPORT(p_gout)    uint32_t* p_gout(void){ return gout; }
EXPORT(p_life)    int16_t*  p_life(void){ return life; }
EXPORT(p_mL)      int16_t*  p_mL(void){ return mL; }
EXPORT(p_RT)      float*    p_RT(void){ return RT; }
EXPORT(p_wind)    int8_t*   p_wind(void){ return windRow; }
EXPORT(p_SUPPORT) uint8_t*  p_SUPPORT(void){ return SUPPORT; }
EXPORT(p_LOOSE)   uint8_t*  p_LOOSE(void){ return LOOSE; }
EXPORT(p_SLOW)    uint8_t*  p_SLOW(void){ return SLOW; }
EXPORT(p_DOZE)    uint8_t*  p_DOZE(void){ return DOZE; }
EXPORT(p_RSPECIAL)uint8_t*  p_RSPECIAL(void){ return RSPECIAL; }
EXPORT(p_GLOWT)   uint8_t*  p_GLOWT(void){ return GLOWT; }
EXPORT(p_FLAM)    float*    p_FLAM(void){ return FLAM; }
EXPORT(p_DRIP)    float*    p_DRIP(void){ return DRIP; }
EXPORT(p_DRIFT)   float*    p_DRIFT(void){ return DRIFT; }
EXPORT(p_PR)      double*   p_PR(void){ return PR; }
EXPORT(p_HS)      int32_t*  p_HS(void){ return HS; }
EXPORT(p_SPK)     float*    p_SPK(void){ return SPK; }
EXPORT(maxn)      int       maxn(void){ return MAXN; }

static int W, H, N, mark, tick, floorY;
static uint32_t rti = 12345;
#define SR 4

/* ── helpers ── */
static inline double rnd(void){ rti = (rti + 1) & (RTN-1); return RT[rti]; }
static inline int R(uint32_t c){ return c & 255; }
static inline int G(uint32_t c){ return (c>>8) & 255; }
static inline int B(uint32_t c){ return (c>>16) & 255; }
static inline double dmin(double a, double b){ return a<b ? a : b; }
static inline double dmax(double a, double b){ return a>b ? a : b; }
static inline uint32_t pack(double r, double g, double b){
  return 0xFF000000u | (((uint32_t)((int32_t)b) & 255u)<<16) | (((uint32_t)((int32_t)g) & 255u)<<8) | ((uint32_t)((int32_t)r) & 255u);
}
static inline uint32_t scale(uint32_t c, double f){ return pack(dmin(255,R(c)*f), dmin(255,G(c)*f), dmin(255,B(c)*f)); }
static inline uint32_t mix(uint32_t a, uint32_t b, double t){ return pack(R(a)+(R(b)-R(a))*t, G(a)+(G(b)-G(a))*t, B(a)+(B(b)-B(a))*t); }
static inline uint32_t jit(uint32_t c, double amt){ double f = 1 + (rnd()-0.5)*amt; return pack(dmin(255,R(c)*f), dmin(255,G(c)*f), dmin(255,B(c)*f)); }
#define PICK(a) (a[(int)(rnd()*(sizeof(a)/sizeof(a[0])))])
static const int DX[8] = {-1,0,1,-1,1,-1,0,1}, DY[8] = {-1,-1,-1,0,0,1,1,1};
#define PK(r,g,b) (0xFF000000u | ((uint32_t)(b)<<16) | ((uint32_t)(g)<<8) | (uint32_t)(r))

static const uint32_t WATERC[] = { PK(10,120,210), PK(25,140,225), PK(12,98,188), PK(45,158,232), PK(8,110,200) };
static const uint32_t STEAMC[] = { PK(222,240,236), PK(160,228,218), PK(92,206,194), PK(236,236,230), PK(200,236,228) };
static const uint32_t SMOKEC[] = { PK(150,150,152), PK(112,112,118), PK(186,186,180), PK(90,92,96) };
static const uint32_t MOSSC[]  = { PK(40,140,62), PK(64,166,64), PK(30,118,58), PK(108,150,46), PK(178,118,44), PK(204,140,58), PK(52,150,82) };
static const uint32_t ASHC[]   = { PK(150,150,148), PK(122,122,124), PK(178,176,172), PK(100,100,102) };
static const uint32_t LAVAC[]  = { PK(150,18,10), PK(186,28,12), PK(214,52,14), PK(120,14,10), PK(236,96,22), PK(170,22,12) };
static const uint32_t FLOWERC[]= { PK(196,156,255), PK(112,236,240), PK(255,214,40) };
static const uint32_t ACIDC[]  = { PK(120,255,40), PK(160,255,64), PK(84,222,30), PK(196,255,112) };
static const uint32_t FUMEC[]  = { PK(196,212,62), PK(156,192,52), PK(214,222,96), PK(176,200,70) };
static const uint32_t WACIDC[] = { PK(196,232,64), PK(170,222,52), PK(214,240,96) };
static const uint32_t MUSHC[]  = { PK(236,226,196), PK(214,236,226), PK(170,240,226), PK(246,214,186) };
static const uint32_t ROOTC[]  = { PK(218,214,200), PK(200,196,184), PK(232,228,214) };
static const uint32_t VINEC[]  = { PK(58,150,70), PK(84,170,72), PK(46,128,60) };
static const uint32_t FIREC[]  = { PK(140,16,12), PK(214,28,20), PK(250,92,28), PK(255,160,64), PK(255,232,186) };
static const uint32_t HEATC[]  = { PK(120,18,8), PK(200,40,12), PK(240,96,20), PK(255,170,60), PK(255,232,170) };
static const uint8_t CORRUPT_INTO[] = { SOLID, POWDER, WATER, SAND, SMOKE, MOSS, CHALK };
#define SOILC PK(92,62,38)
#define GRASS_TIP PK(168,208,84)
static uint32_t RAINBOW[48];

EXPORT(init) void init(void){
  for (int n=0;n<48;n++){
    double h=n/48.0*6; int k[3]; double v3[3]={0,4,2};
    for (int c=0;c<3;c++){ double t=h+v3[c]; while (t>=6) t-=6; double a=t-3; if (a<0) a=-a; a-=1; if (a<0) a=0; if (a>1) a=1; double r=255*a; k[c]=(int)(r+0.5); }
    RAINBOW[n]=PK(k[0],k[1],k[2]);
  }
}

static inline int gasAt(int k){ int t=type[k]; return t==EMPTY || t==SMOKE || t==STEAM || t==FUME || t==PVAPOR || (t==PGAS && life[k]>0); }
static inline void swap(int i, int j){
  uint8_t t=type[i]; type[i]=type[j]; type[j]=t;
  uint32_t c=col[i]; col[i]=col[j]; col[j]=c;
  int16_t l=life[i]; life[i]=life[j]; life[j]=l;
  uint8_t h=heat[i]; heat[i]=heat[j]; heat[j]=h;
  stamp[i]=mark; stamp[j]=mark;
}
static inline int nbr(int x, int y, int bottom){
  int r=(int)(rnd()*8), nx=x+DX[r], ny=y+DY[r];
  if (nx<0||nx>=W||ny<0||ny>=bottom) return -1;
  return ny*W+nx;
}
static uint32_t fireCol(int l){ int k = l>55?4 : l>38?3 : l>24?2 : l>12?1 : 0; return jit(FIREC[k], 0.18); }
static void setFire(int i, int l){ type[i]=FIRE; life[i]= l ? l : (int)(25+rnd()*55); col[i]=fireCol(life[i]); stamp[i]=mark; }
static inline uint32_t charCol(void){ return rnd()<0.25 ? jit(PK(160,42,18),0.4) : jit(PK(30,24,21),0.5); }
static inline uint32_t glassCol(uint32_t c){ return jit(mix(PK(150,214,224), c, 0.18), 0.05); }
static inline uint32_t lighten(uint32_t c){ return scale(c, 1.3); }
static inline uint32_t rustCol(uint32_t c){ return jit(mix(c, rnd()<0.5 ? PK(184,82,30) : PK(150,58,24), 0.75), 0.12); }
static inline uint32_t stoneCol(void){ return jit(PK(74,72,70),0.3); }
static inline uint32_t meltCol(void){ return jit(mix(PICK(WATERC), PK(220,236,246), 0.25), 0.1); }
static inline uint32_t iceCol(void){ return jit(PK(186,226,242),0.12); }
static inline uint32_t rotRGB(uint32_t c){ return pack(G(c), B(c), R(c)); }

static void addHeat(int i, int h){
  int v=heat[i]+h; heat[i] = v>255 ? 255 : v;
  if (h>0){ HS[0]++; int y=i/W; if (y<HS[1]) HS[1]=y; if (y>HS[2]) HS[2]=y; }
}
static void ignite(int i);
static void flash(int i){
  setFire(i,(int)(16+rnd()*22)); col[i]=FIREC[4];
  int y=i/W, x=i-y*W;
  for (int n=0;n<7;n++){
    int nx=x+(int)(rnd()*5)-2, ny=y+(int)(rnd()*5)-2;
    if (nx<0||nx>=W||ny<0||ny>=floorY) continue;
    int k=ny*W+nx, tk=type[k];
    if (tk==EMPTY||tk==SMOKE) setFire(k,(int)(5+rnd()*12));
    else if (tk==PVAPOR) ignite(k);
    else if (FLAM[tk] && tk!=PGAS && rnd()<0.3) ignite(k);
  }
}
static void ignite(int i){
  int t=type[i];
  if (t==TAN){ type[i]=CHAR; life[i]=(int)(60+rnd()*90); col[i]=charCol(); stamp[i]=mark; return; }
  if (t==PGAS || t==PVAPOR){ flash(i); return; }
  if (t==OIL){ setFire(i,(int)(45+rnd()*55)); return; }
  if (t==PETROL){ setFire(i,(int)(14+rnd()*22)); col[i]=FIREC[4]; return; }
  if (t==SULPHUR){
    setFire(i,(int)(18+rnd()*25)); col[i]=jit(PK(110,120,255),0.2);
    int y=i/W, x=i-y*W;
    for (int n=0;n<3;n++){
      int nx=x+(int)(rnd()*3)-1, ny=y-1-(int)(rnd()*2); if (nx<0||nx>=W||ny<0) continue;
      int k=ny*W+nx;
      if (type[k]==EMPTY){ type[k]=FUME; col[k]=PICK(FUMEC); life[k]=(int)(260+rnd()*340); stamp[k]=mark; }
      else if (type[k]==STEAM||type[k]==WATER){ type[k]=WACID; col[k]=jit(PICK(WACIDC),0.1); life[k]=(int)(400+rnd()*400); stamp[k]=mark; }
    }
    return;
  }
  setFire(i,0);
}
static void dropEmber(int k){ type[k]=FEMBER; col[k]=jit(rnd()<0.5?PK(255,150,50):PK(240,80,30),0.15); life[k]=(int)(50+rnd()*90); stamp[k]=mark; }
static int fallTarget(int i, int x, int y, int t){
  int j=i+W; double dr=DRIFT[t];
  if (dr>0 && rnd()<dr){
    int d=windRow[y]; if (d==0) d = rnd()<0.5?-1:1;
    int nx=x+d; if (nx>=0 && nx<W && gasAt(j+d) && gasAt(i+d)) return j+d;
  }
  return j;
}

/* ── roots, vines, grass ── */
static inline int held(int v){ return v==ROOT || v==VINE || SUPPORT[v]; }
static void curlVine(int i, int x, int y){
  int d = rnd()<0.5?-1:1;
  if (x+2*d<0||x+2*d>=W||y<1) return;
  int a=i+d, b=i+2*d, c=i+2*d-W;
  if (type[a]==EMPTY){ type[a]=VINE; col[a]=jit(PICK(VINEC),0.1); life[a]=0; stamp[a]=mark;
    if (type[b]==EMPTY){ type[b]=VINE; col[b]=jit(PICK(VINEC),0.1); life[b]=0; stamp[b]=mark;
      if (type[c]==EMPTY){ type[c]=VINE; col[c]=jit(PICK(VINEC),0.1); life[c]=0; stamp[c]=mark; } } }
}
static void updRoot(int i, int x, int y, int bottom, int t){
  int up = y>0 ? type[i-W] : 1, ul = (y>0&&x>0) ? type[i-W-1] : 0, ur = (y>0&&x<W-1) ? type[i-W+1] : 0;
  if (!held(up) && !held(ul) && !held(ur)){ type[i]=POWDER; life[i]=0; return; }
  int L=life[i];
  if (L<=0) return;
  if (y+1<bottom && type[i+W]==WATER){ type[i+W]=EMPTY; L = L+6<80 ? L+6 : 80; life[i]=L; }
  if (rnd() > SR*0.05*(0.4+PR[P_GROW])){
    if (rnd()<SR*0.03){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]==EMPTY && y>0 && held(type[i-W+d])) swap(i,i+d); }
    return;
  }
  if (y+1>=bottom){ life[i]=0; return; }
  double r=rnd(); int dx = r<0.22 ? -1 : r>0.78 ? 1 : 0, nx=x+dx;
  life[i]=0;
  if (nx<0||nx>=W) return;
  int k=i+W+dx;
  if (type[k]!=EMPTY){ if (t==VINE && L>2) curlVine(i,x,y); return; }
  type[k]=t; life[k]=L-1; stamp[k]=mark;
  col[k] = t==ROOT ? jit(PICK(ROOTC),0.06) : jit(PICK(VINEC),0.1);
  if (L>8 && rnd()<0.05){ int f=i+W-dx; if (f!=k && x-dx>=0 && x-dx<W && type[f]==EMPTY){ type[f]=t; life[f]=(int)(L*0.6); col[f]=col[k]; stamp[f]=mark; } }
  if (t==VINE && L-1==0) curlVine(k,nx,y+1);
}
static void updGrass(int i, int x, int y, int bottom){
  int L=life[i];
  if (L>0 && y>0 && rnd() < SR*0.035*(0.4+PR[P_GROW])){
    double r=rnd(); int dx = r<0.12 ? -1 : r>0.88 ? 1 : 0, nx=x+dx;
    life[i]=0;
    if (nx>=0 && nx<W){
      int u=i-W+dx;
      if (type[u]==EMPTY){
        type[u]=GRASS; life[u]=L-1; col[u]=jit(mix(col[i], GRASS_TIP, 0.14),0.06); stamp[u]=mark;
        if (L-1==0 && y>1 && rnd()<0.04 && type[u-W]==EMPTY){ type[u-W]=FLOWER; col[u-W]=jit(PICK(FLOWERC),0.08); life[u-W]=0; stamp[u-W]=mark; }
      }
    }
  }
  if (y+1<bottom && type[i+W]==EMPTY && rnd() < SR*PR[P_DRIP]*0.006){ type[i]=POWDER; swap(i,i+W); }
}
static int solidBase(int i){
  int y=i/W, x=i-y*W, n=0;
  for (int dy=1; dy<=3; dy++){ int yy=y+dy; if (yy>=floorY){ n+=5; continue; }
    for (int dx=-2; dx<=2; dx++){ int xx=x+dx; if (xx<0||xx>=W) continue; int t=type[yy*W+xx]; if (SUPPORT[t] && t!=GRASS && t!=FLOWER) n++; } }
  return n >= 11;
}
static void sproutStem(int u, int len){ type[u]=GRASS; col[u]=jit(PK(46,146,62),0.25); life[u]=len; stamp[u]=mark; }

static void updSolid(int i, int x, int y, int bottom, int t){
  if (t==GRASS){ updGrass(i,x,y,bottom); return; }
  if (t==ROOT||t==VINE){ updRoot(i,x,y,bottom,t); return; }
  if (y+1<bottom){
    int j=i+W, tj=type[j];
    if (tj==EMPTY){
      if (rnd() < SR*PR[P_DRIP]*DRIP[t]*0.012){ type[i]=LOOSE[t]; swap(i,j); return; }
    } else {
      int d = rnd()<0.5?-1:1, nx=x+d;
      if (nx>=0 && nx<W && type[j+d]==EMPTY && type[i+d]==EMPTY && rnd() < SR*PR[P_DRIP]*DRIP[t]*0.004){ type[i]=LOOSE[t]; swap(i,j+d); return; }
    }
  }
  if (t==TAN){
    { int j=nbr(x,y,bottom); if (j>=0){
      if ((type[j]==WATER||type[j]==MUD) && life[i]<30000) life[i]+=8;
      else if (type[j]==TAN && life[j]>life[i]+2) life[i]+=2;
    } }
    if (life[i]>50){
      if (y>0 && type[i-W]==EMPTY && rnd()<SR*0.006){ int u=i-W; type[u]=MUSHROOM; col[u]=jit(PICK(MUSHC),0.06); life[u]=0; stamp[u]=mark; }
      if (rnd()<SR*0.000275){ type[i]=SOIL; col[i]=jit(mix(col[i], SOILC, 0.7),0.08); life[i]=0; return; }
    }
  }
  if ((t==SOIL||t==MUD) && y>0 && type[i-W]==EMPTY && rnd()<SR*0.00004){
    int u=i-W, wet=0;
    for (int k=0;k<8&&!wet;k++){ int nx=x+DX[k], ny=y+DY[k]; if (nx>=0&&nx<W&&ny>=0&&ny<bottom && (type[ny*W+nx]==WATER||type[ny*W+nx]==MUD)) wet=1; }
    if (wet){ type[u]=MUSHROOM; col[u]=jit(PICK(MUSHC),0.06); life[u]=0; }
  }
  if (t==SOIL && y>0 && type[i-W]==EMPTY && rnd() < SR*0.000075*PR[P_MOSS]){ type[i]=MOSS; col[i]=mix(jit(PICK(MOSSC),0.2), col[i], 0.2); life[i]=0; return; }
  if (t==RUST){
    if (life[i]>0) life[i]-=SR;
    if (rnd() < SR*(life[i]>0 ? 0.05 : 0.004)){ int j=nbr(x,y,bottom); if (j>=0 && type[j]==METAL && !mask[j]){ type[j]=RUST; col[j]=rustCol(col[j]); life[j]= life[i]-40>0 ? life[i]-40 : 0; } }
  }
  if (t==SNOW && rnd()<SR*0.05){ int j=nbr(x,y,bottom); if (j>=0 && type[j]==WATER){ type[j]=ICE; col[j]=iceCol(); } }
  if (t==DYE && rnd()<SR*0.05){ int j=nbr(x,y,bottom); if (j>=0 && type[j]==WATER) col[j]=mix(col[j],col[i],0.35); }
  if (t==EMBER && PR[P_HEAT]>0 && y>0 && type[i-W]==EMPTY && rnd() < SR*PR[P_HEAT]*0.004) setFire(i-W, (int)(15+rnd()*35));
}

static void updChar(int i, int x, int y, int bottom){
  int L=life[i]-1;
  if (L<=0){
    double r=rnd();
    if (r<0.3){ type[i]=ASH; col[i]=jit(PICK(ASHC),0.15); life[i]=0; }
    else if (r<0.85){ type[i]=SMOKE; col[i]=PICK(SMOKEC); life[i]=(int)(60+rnd()*90); }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  if ((L&3)==0) col[i]=charCol();
  if (y>0 && type[i-W]==EMPTY && rnd() < 0.03+0.08*PR[P_SPREAD]) setFire(i-W,(int)(6+rnd()*16));
  if (y+2<bottom && type[i+W]==EMPTY && rnd()<0.006) dropEmber(i+W);
  if (rnd()<0.3){ int j=nbr(x,y,bottom); if (j>=0){ double f=FLAM[type[j]]; if (f && rnd()<f*PR[P_SPREAD]*1.1) ignite(j); } }
  if (y+1<bottom && gasAt(i+W) && rnd()<0.03) swap(i,i+W);
}
static void updAsh(int i, int x, int y, int bottom){
  if (y+1>=bottom) return;
  int j=i+W;
  if (type[j]==FIRE && y>0 && type[i-W]==EMPTY && rnd()<0.3){ swap(i,i-W); return; }
  if (gasAt(j)){ if (rnd()<0.6) swap(i, fallTarget(i,x,y,ASH)); return; }
  if (rnd()<0.5){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
static void updMud(int i, int x, int y, int bottom){
  if (y>0 && type[i-W]==EMPTY && rnd()<0.00004){ int u=i-W; type[u]=MUSHROOM; col[u]=jit(PICK(MUSHC),0.06); life[u]=0; }
  if (y>0 && type[i-W]==EMPTY && rnd() < 0.00045*PR[P_MOSS]){ type[i]=MOSS; col[i]=mix(jit(PICK(MOSSC),0.2), col[i], 0.2); life[i]=0; return; }
  if (y+1>=bottom) return;
  int j=i+W;
  if ((gasAt(j)||type[j]==WATER) && rnd()<0.22){ swap(i,j); return; }
  if (rnd()<0.04){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
static void updDye(int i, int x, int y, int bottom){
  if (rnd()<0.15){ int j=nbr(x,y,bottom); if (j>=0 && type[j]==WATER){ col[j]=mix(col[j],col[i],0.4); if (rnd()<0.08){ type[i]=WATER; col[i]=mix(PICK(WATERC),col[i],0.6); return; } } }
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ if (rnd()<0.6) swap(i,j); return; }
    if (rnd()<0.35){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.08){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]==EMPTY) swap(i,i+d); }
}
static void updPGas(int i, int x, int y, int bottom){
  int L=life[i];
  if (L==0){
    if (rnd()<SR*0.006 && ((y>0&&type[i-W]==EMPTY) || (x>0&&type[i-1]==EMPTY) || (x<W-1&&type[i+1]==EMPTY) || (y+1<bottom&&type[i+W]==EMPTY)))
      life[i]=(int)(400+rnd()*700);
    return;
  }
  if (--L<=0){ type[i]=EMPTY; return; }
  life[i]=L;
  if (y>0 && rnd()<0.45){
    int dx=(int)(rnd()*3)-1, nx=x+dx;
    if (nx>=0&&nx<W){ int k=i-W+dx; if (type[k]==EMPTY){ swap(i,k); return; } }
  }
  if (rnd()<0.5){ int dx=rnd()<0.5?-1:1, nx=x+dx; if (nx>=0&&nx<W && type[i+dx]==EMPTY) swap(i,i+dx); }
}
static void steamBlast(int cx, int cy, int bottom){
  int r=4+(int)(rnd()*2);
  for (int dy=-r;dy<=r;dy++) for (int dx=-r;dx<=r;dx++){
    if (dx*dx+dy*dy>r*r) continue;
    int x=cx+dx, y=cy+dy; if (x<0||x>=W||y<0||y>=bottom) continue;
    int i=y*W+x; if (mask[i]) continue;
    int t=type[i];
    if (t==EMPTY||t==WATER||t==SNOW||t==SNOWP||t==ICE||t==SMOKE){ if (rnd()<0.85){ type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(90+rnd()*140); } }
    else if ((SUPPORT[t] || t==LAVA) && t!=GLASS && rnd()<0.4){
      double sp=0.5+rnd()*0.6;
      int n=HS[4];
      if (n<4096){
        float* s=&SPK[n*6];
        s[0]=x; s[1]=y; s[2]=(float)(dx*0.35*sp+(rnd()-0.5)); s[3]=(float)(dy*0.3*sp-1.2-rnd()*1.8);
        uint32_t c = t==LAVA ? stoneCol() : col[i]; s[4]=(float)(c & 0xFFFF); s[5]=(float)(c>>16);
        HS[4]=n+1;
      }
      type[i]=EMPTY;
    }
  }
}
static void updLava(int i, int x, int y, int bottom){
  if (rnd()<0.5){
    int j=nbr(x,y,bottom);
    if (j>=0){
      int tj=type[j];
      if (tj==WATER || (tj==WET && rnd()<0.3)){ type[i]=SOLID; col[i]=stoneCol(); addHeat(i,150); type[j]=STEAM; col[j]=PICK(STEAMC); life[j]=(int)(60+rnd()*90); stamp[j]=mark; return; }
      if (tj==SNOW||tj==SNOWP||tj==ICE){
        if (rnd()<0.35){ int jy=j/W; type[i]=SOLID; col[i]=stoneCol(); steamBlast(j-jy*W, jy, bottom); return; }
        type[j]=WATER; col[j]=meltCol(); stamp[j]=mark; if (rnd()<0.3){ type[i]=SOLID; col[i]=stoneCol(); return; } }
      else if (FLAM[tj] && rnd()<0.3) ignite(j);
      else if ((tj==SAND||tj==SANDSTONE) && rnd()<0.03){ type[j]=GLASS; col[j]=glassCol(col[j]); }
      else if (SUPPORT[tj] && !mask[j] && heat[j]<170) addHeat(j, 12);
      else if (tj==MUD && rnd()<0.1){ type[j]=SOIL; col[j]=lighten(col[j]); }
    }
  }
  if (rnd()<0.03) col[i]=mix(col[i], PICK(LAVAC), 0.35);
  if (y>0 && type[i-W]==EMPTY && rnd()<0.004){
    if (rnd()<0.6) setFire(i-W,(int)(5+rnd()*12)); else { type[i-W]=SMOKE; col[i-W]=PICK(SMOKEC); life[i-W]=(int)(40+rnd()*60); }
  }
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ if (rnd()<0.3) swap(i,j); return; }
    if (rnd()<0.2){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.3){
    int d=rnd()<0.5?-1:1, row=y*W, best=-1;
    for (int s2=1;s2<=2;s2++){ int nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
static void updOil(int i, int x, int y, int bottom){
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ if (rnd()<0.7) swap(i,j); return; }
    if (rnd()<0.5){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  int onWater = y+1<bottom && type[i+W]==WATER;
  if (rnd() < (onWater ? 1 : 0.55)){
    int d=rnd()<0.5?-1:1, row=y*W, best=-1;
    for (int s2=1;s2<=(onWater?4:2);s2++){ int nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
static void updSlime(int i, int x, int y, int bottom){
  life[i]=0;
  if (rnd()<0.3) return;
  int row=y*W;
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){
      int up = y>0 && type[i-W]==SLIME;
      double rate = (y>0 && SUPPORT[type[i-W]]) ? 0.04
                  : ((x>0 && SUPPORT[type[i-1]]) || (x<W-1 && SUPPORT[type[i+1]])) ? 0.1
                  : up ? 0.2
                  : ((x>0 && type[i-1]==SLIME) || (x<W-1 && type[i+1]==SLIME)) ? 0.4
                  : 0.7;
      if (rnd()<rate){
        swap(i,j);
        if (up && rnd()>0.025){ int k=i, n=0; while (k>=W && type[k-W]==SLIME && n<30){ swap(k-W,k); k-=W; n++; } }
      }
      return;
    }
    if (type[j]==WATER && rnd()<0.04){ swap(i,j); return; }
    int gl = x>0 && gasAt(i-1), gr = x<W-1 && gasAt(i+1);
    if (!gl && !gr && !(x>0 && gasAt(j-1)) && !(x<W-1 && gasAt(j+1))){ life[i]=1; return; }
    if (type[j]==SLIME){ int k=j+W, n=0; while (k<N && type[k]==SLIME && n<12){ k+=W; n++; } if (k<N && n<12 && (k/W)<bottom && gasAt(k)) return; }
    if (rnd()<0.6){ int d=rnd()<0.5?-1:1; if (!(x+d>=0&&x+d<W&&gasAt(j+d))) d=-d; int nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.45){
    int d=rnd()<0.5?-1:1; if (!(x+d>=0&&x+d<W&&gasAt(row+x+d))) d=-d;
    int best=-1;
    for (int s2=1;s2<=3;s2++){ int nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
static void updPetrol(int i, int x, int y, int bottom){
  if (y>0 && type[i-W]==EMPTY && rnd()<0.004){ int u=i-W; type[u]=PVAPOR; col[u]=jit(PK(150,110,120),0.1); life[u]=(int)(150+rnd()*200); stamp[u]=mark; }
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ if (rnd()<0.9) swap(i,j); return; }
    if (rnd()<0.7){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)){ swap(i,j+d); return; } }
  }
  if (rnd()<0.8){
    int d=rnd()<0.5?-1:1, row=y*W, best=-1;
    for (int s2=1;s2<=3;s2++){ int nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
    if (best>=0) swap(i,best);
  }
}
static void updFume(int i, int x, int y, int bottom){
  HS[3]++;
  int L=life[i]-1;
  if (L<=0 || y<=1){
    if (y < H*0.55 && rnd()<0.6){ type[i]=WACID; col[i]=jit(PICK(WACIDC),0.1); life[i]=(int)(400+rnd()*400); stamp[i]=mark; }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  if (rnd()<0.2){
    int j=nbr(x,y,bottom);
    if (j>=0 && (type[j]==STEAM || type[j]==WATER)){ type[j]=WACID; col[j]=jit(PICK(WACIDC),0.1); life[j]=(int)(400+rnd()*400); stamp[j]=mark; type[i]=EMPTY; return; }
  }
  if (rnd()<0.02){
    int j=nbr(x,y,bottom);
    if (j>=0 && !mask[j]){ int tj=type[j]; if ((SUPPORT[tj] && tj!=GLASS) || tj==FLOWER){ type[j]=EMPTY; life[i]= L-90>1 ? L-90 : 1; } }
  }
  if (y>0 && rnd()<0.35){
    int dx=(int)(rnd()*3)-1, nx=x+dx;
    if (nx>=0&&nx<W){ int k=i-W+dx; if (type[k]==EMPTY){ swap(i,k); return; } }
  }
  if (rnd()<0.5){ int dx=rnd()<0.5?-1:1, nx=x+dx; if (nx>=0&&nx<W && type[i+dx]==EMPTY) swap(i,i+dx); }
}
static void updAcid(int i, int x, int y, int bottom){
  if (rnd()<0.3){
    int j=nbr(x,y,bottom);
    if (j>=0){
      int tj=type[j];
      if (tj==WATER){ if (rnd()<0.04){ type[i]=WATER; col[i]=mix(col[j], ACIDC[2], 0.3); return; } }
      else if (tj!=EMPTY && tj!=ACID && tj!=FUME && tj!=SMOKE && tj!=STEAM && tj!=FIRE && !mask[j] && rnd()<0.5){
        if ((tj==METAL||tj==RUST) && rnd()<0.6){ type[j]=PGAS; col[j]=jit(PK(214,190,200),0.08); life[j]=(int)(300+rnd()*500); }
        else if (rnd()<0.12){ type[j]=FUME; col[j]=PICK(FUMEC); life[j]=(int)(60+rnd()*120); } else type[j]=EMPTY;
        stamp[j]=mark;
        if (rnd()<0.16){ type[i]=EMPTY; return; }
      }
    }
  }
  if (rnd()<0.06) col[i]=jit(PICK(ACIDC),0.12);
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ swap(i,j); return; }
    int d=rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
  }
  int d=rnd()<0.5?-1:1, row=y*W, best=-1;
  for (int s2=1;s2<=3;s2++){ int nx=x+d*s2; if (nx<0||nx>=W) break; if (gasAt(row+nx)) best=row+nx; else break; }
  if (best>=0) swap(i,best);
}
static void updWAcid(int i, int x, int y, int bottom){
  int L=life[i]-1;
  if (L<=0){ type[i]=WATER; col[i]=mix(col[i], PICK(WATERC), 0.6); life[i]=0; return; }
  life[i]=L;
  if (rnd()<0.06){
    int j=nbr(x,y,bottom);
    if (j>=0 && !mask[j]){
      int tj=type[j];
      if (tj==MOSS||tj==GRASS||tj==FLOWER||tj==MUSHROOM){ type[j]=POWDER; col[j]=jit(mix(col[j], PK(96,78,44), 0.65),0.1); life[j]=0; if (rnd()<0.3){ type[i]=WATER; col[i]=PICK(WATERC); return; } }
      else if (tj==SOLID||tj==CHALK||tj==SANDSTONE||tj==METAL||tj==RUST||tj==SULPHUR){
        if (rnd()<0.25){ type[j] = rnd()<0.5 ? EMPTY : POWDER; if (rnd()<0.35){ type[i]=WATER; col[i]=PICK(WATERC); return; } }
      }
    }
  }
  if (y+1<bottom){
    int j=i+W;
    if (gasAt(j)){ if (rnd()<0.88) swap(i, fallTarget(i,x,y,WACID)); return; }
    int d=rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
  }
  if (rnd()<0.5){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(i+d)) swap(i,i+d); }
}
static void updFEmber(int i, int x, int y, int bottom){
  int L=life[i]-1;
  if (L<=0){ if (rnd()<0.25){ type[i]=ASH; col[i]=jit(PICK(ASHC),0.15); life[i]=0; } else type[i]=EMPTY; return; }
  life[i]=L;
  if (L<25) col[i]=mix(col[i], PK(90,24,14), 0.08);
  if (y+1>=bottom) return;
  int j=i+W, tj=type[j];
  if (gasAt(j)){ if (rnd()<0.8) swap(i, fallTarget(i,x,y,FEMBER)); return; }
  if (tj==WATER || tj==WACID){ type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(30+rnd()*40); return; }
  if (FLAM[tj] && !mask[j] && rnd()<0.35){ ignite(j); type[i]=EMPTY; return; }
  if (rnd()<0.5){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && gasAt(j+d)) swap(i,j+d); }
}
static void updVapor(int i, int x, int y, int bottom){
  int L=life[i]-1;
  if (L<=0){ type[i]=EMPTY; return; }
  life[i]=L;
  if (y>0 && rnd()<0.12){ int k=i-W; if (type[k]==EMPTY){ swap(i,k); return; } }
  if (y+1<bottom && rnd()<0.1 && type[i+W]==EMPTY){ swap(i,i+W); return; }
  if (rnd()<0.4){ int d=rnd()<0.5?-1:1, nx=x+d; if (nx>=0&&nx<W && type[i+d]==EMPTY) swap(i,i+d); }
}
static uint32_t corruptCol(uint32_t c){
  double r=rnd();
  if (r<0.35) return rotRGB(c);
  if (r<0.6) return pack(R(c)&0xE0, G(c)&0xE0, B(c)&0xE0);
  if (r<0.75) return pack(255-R(c), 255-G(c), 255-B(c));
  return jit(c,0.4);
}
static void updCorrupt(int i, int x, int y, int bottom){
  int L=life[i]-1;
  if (L<=0){ int t=PICK(CORRUPT_INTO); type[i]=t; life[i]= t==SMOKE ? (int)(60+rnd()*80) : 0; return; }
  life[i]=L;
  if (rnd()<0.08){
    int j=nbr(x,y,bottom);
    if (j>=0 && !mask[j] && type[j]!=EMPTY && type[j]!=CORRUPT){
      double r=rnd();
      if (r<0.4){ int sx=x+(int)(rnd()*13)-6; if (sx>=0&&sx<W){ int k=y*W+sx; if (type[k] && !mask[k]){ uint32_t c=col[j]; col[j]=col[k]; col[k]=c; } } }
      else if (r<0.7) col[j]=corruptCol(col[j]);
      else if (r<0.78 && SUPPORT[type[j]]) type[j]=PICK(CORRUPT_INTO);
      else if (rnd()<0.35){ type[j]=CORRUPT; col[j]=corruptCol(col[j]); life[j]=(int)(300+rnd()*700); stamp[j]=mark; }
    }
  }
  if (rnd()<0.05) col[i]=corruptCol(col[i]);
}
static void updPowder(int i, int x, int y, int bottom){
  life[i]=0;
  if (y+1>=bottom){ life[i]=1; return; }
  int j=i+W, tj=type[j];
  if (gasAt(j)){ swap(i, fallTarget(i,x,y,type[i])); return; }
  if ((tj==WATER && rnd()<0.5) || (tj==LAVA && rnd()<0.3)){ swap(i,j); return; }
  int d = rnd()<0.5?-1:1, nx=x+d;
  if (nx>=0&&nx<W){ int k=j+d, tk=type[k]; if (gasAt(k)||tk==WATER||tk==LAVA){ swap(i,k); return; } }
  nx=x-d;
  if (nx>=0&&nx<W){ int k=j-d, tk=type[k]; if (gasAt(k)||tk==WATER||tk==LAVA){ swap(i,k); return; } }
  life[i]=1;
}
static void updWater(int i, int x, int y, int bottom){
  if (rnd()<0.1){
    int j=nbr(x,y,bottom);
    if (j>=0){
      int tj=type[j];
      if (tj==FIRE){ type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(60+rnd()*90); type[j]=EMPTY; stamp[i]=mark; return; }
      if (tj==EMBER){ type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(60+rnd()*90); type[j]=SOLID; col[j]=scale(col[j],0.55); stamp[i]=mark; return; }
      if (PR[P_MOSS]>0 && SUPPORT[tj] && tj!=MOSS && tj!=GLASS && tj!=METAL && tj!=ICE && tj!=SNOW && tj!=SNOWP && tj!=DYE && tj!=DYEL
          && rnd() < ((tj==SOIL||tj==MUD) ? 0.012 : 0.003) * PR[P_MOSS]){
        type[j]=MOSS; col[j]=mix(jit(PICK(MOSSC),0.2), col[j], 0.2); life[j]=0; stamp[j]=mark;
      }
      if (heat[j]>30 && !mask[j]){ heat[j] = heat[j]>45 ? heat[j]-45 : 0; type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(70+rnd()*90); stamp[i]=mark; return; }
      if (tj==LAVA){ type[j]=SOLID; col[j]=stoneCol(); type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(60+rnd()*90); stamp[i]=mark; return; }
      if ((tj==SNOW||tj==SNOWP) && rnd()<0.3){ type[i]=ICE; col[i]=iceCol(); stamp[i]=mark; return; }
      if (tj==METAL && rnd()<0.6){ type[j]=RUST; col[j]=rustCol(col[j]); life[j]=300; }
      else if (tj==RUST && rnd()<0.04){ type[j]=POWDER; }
      else if (tj==SOIL && rnd()<0.3){ type[j]=MUD; col[j]=scale(col[j],0.68); if (rnd()<0.5){ type[i]=EMPTY; return; } }
      else if (tj==CHAR){ type[j]=ASH; col[j]=jit(PICK(ASHC),0.15); type[i]=STEAM; col[i]=PICK(STEAMC); life[i]=(int)(60+rnd()*90); stamp[i]=mark; return; }
      else if (tj==DYE||tj==DYEL){ col[i]=mix(col[i],col[j],0.3); }
      else if (tj==GRASS && rnd()<PR[P_GROW]*0.8){
        int gy = j/W, gx = j - gy*W, up = j-W;
        if (gy>0 && type[up]==EMPTY){ type[up]=GRASS; col[up]=jit(col[j],0.14); life[up]=(int)(2+rnd()*6); stamp[up]=mark; if (rnd()<0.5){ type[i]=EMPTY; return; } }
        else if (gx>0 && type[j-1]==EMPTY && rnd()<0.3){ type[j-1]=GRASS; col[j-1]=jit(col[j],0.14); }
      }
      else if (DRIP[tj]>0 && tj!=GRASS && tj!=TAN && rnd()<PR[P_ERODE]*0.03){ type[j]=LOOSE[tj]; }
    }
  }
  if (y+1<bottom){
    int j=i+W, tj=type[j];
    if (gasAt(j)){ if (rnd()<0.88) swap(i, fallTarget(i,x,y,WATER)); return; }
    if ((tj==OIL||tj==PETROL) && rnd()<0.5){ swap(i,j); return; }
    int d = rnd()<0.5?-1:1;
    if (x+d>=0 && x+d<W && gasAt(j+d)){ swap(i,j+d); return; }
    if (x-d>=0 && x-d<W && gasAt(j-d)){ swap(i,j-d); return; }
  }
  int d = rnd()<0.5?-1:1, row=y*W;
  for (int pass=0; pass<2; pass++){
    int dir = pass ? -d : d, best=-1;
    for (int s=1;s<=3;s++){ int nx=x+dir*s; if (nx<0||nx>=W) break; int k=row+nx; if (gasAt(k)) best=k; else break; }
    if (best>=0){ swap(i,best); return; }
  }
}
static void updFire(int i, int x, int y, int bottom){
  int L = life[i] - 1 - (rnd()<0.3?1:0);
  if (L<=0){
    if (rnd()<0.35){ type[i]=SMOKE; life[i]=(int)(40+rnd()*90); col[i]=PICK(SMOKEC); }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L; col[i]=fireCol(L);
  if (y+2<bottom && rnd()<0.012 && type[i+W]==EMPTY){
    int a = y>0 ? type[i-W] : 0, l = x>0 ? type[i-1] : 0, r = x<W-1 ? type[i+1] : 0;
    if (FLAM[a]||FLAM[l]||FLAM[r]||a==CHAR||l==CHAR||r==CHAR) dropEmber(i+W);
  }
  if (rnd()<0.6){ int k=nbr(x,y,bottom); if (k>=0 && type[k]==PETROL && !mask[k]) ignite(k); }
  int j=nbr(x,y,bottom);
  if (j>=0){
    int tj=type[j]; double f=FLAM[tj];
    if (tj==SULPHUR && !mask[j] && rnd()<0.12){ int u=j-W; if (u>=0 && type[u]==EMPTY){ type[u]=FUME; col[u]=PICK(FUMEC); life[u]=(int)(300+rnd()*300); } }
    if (f>0 && rnd() < f*PR[P_SPREAD]*((tj==PGAS||tj==PVAPOR) ? 1.6 : tj==SULPHUR ? 1.3 : tj==PETROL ? 2.5 : (PR[P_WILDFIRE]>0 ? 1.3 : 0.7))) ignite(j);
    else if ((tj==SAND||tj==SANDSTONE) && rnd()<0.012){ type[j]=GLASS; col[j]=glassCol(col[j]); }
    else if (tj==MUD && rnd()<0.08){ type[j]=SOIL; col[j]=lighten(col[j]); }
    else if ((tj==SNOW||tj==SNOWP||tj==ICE) && rnd()<0.35){ type[j]=WATER; col[j]=meltCol(); stamp[j]=mark; }
    else if (tj==WATER){ type[j]=STEAM; col[j]=PICK(STEAMC); life[j]=(int)(60+rnd()*90); type[i]=EMPTY; return; }
  }
  if (y>0 && rnd()<0.6){
    int dx=(int)(rnd()*3)-1, nx=x+dx;
    if (nx>=0&&nx<W){ int k=i-W+dx, tk=type[k]; if (tk==EMPTY||tk==SMOKE||tk==STEAM) swap(i,k); }
  }
}
static void updGas(int i, int x, int y, int bottom, int isSteam){
  int L=life[i]-1;
  int topBand = isSteam && y < H*0.14 && rnd() < 0.015;
  if (L<=0 || y==0 || topBand){
    if (isSteam && rnd() < PR[P_CONDENSE]){ type[i]=WATER; col[i]=PICK(WATERC); life[i]=0; stamp[i]=mark; }
    else type[i]=EMPTY;
    return;
  }
  life[i]=L;
  double r=rnd();
  if (r<0.72){
    int dx=(int)(rnd()*3)-1, nx=x+dx;
    if (nx>=0&&nx<W){ int k=i-W+dx; if (type[k]==EMPTY){ swap(i,k); return; } }
  }
  int dx = rnd()<0.5?-1:1, nx=x+dx;
  if (nx>=0&&nx<W && type[i+dx]==EMPTY) swap(i,i+dx);
}
static inline int ground(int t){ return SUPPORT[t] && t!=MOSS && t!=GRASS; }
static int mossSupported(int j, int x, int y, int bottom){
  if (y+1<bottom && ground(type[j+W])) return 1;
  if (y>0 && ground(type[j-W])) return 1;
  if (x>0 && ground(type[j-1])) return 1;
  if (x<W-1 && ground(type[j+1])) return 1;
  return 0;
}
static int mossCount(int j, int x, int y, int bottom){
  int n=0;
  for (int k=0;k<8;k++){ int nx=x+DX[k], ny=y+DY[k]; if (nx<0||nx>=W||ny<0||ny>=bottom) continue; if (type[ny*W+nx]==MOSS) n++; }
  return n;
}
static inline int feeds(int t){ return t==WATER || t==MUD || t==ASH; }
static void updMoss(int i, int x, int y, int bottom){
  int age;
  if (life[i] < 30000){ age = life[i]+SR; life[i] = age; } else age = life[i];
  if (age>120 && y>1 && type[i-W]==EMPTY && rnd() < SR*0.0016*(0.3+PR[P_GROW])){
    int u=i-W, l=(x>0 && type[u-1]==GRASS), rr=(x<W-1 && type[u+1]==GRASS);
    if (!(l && rr) && solidBase(i)) sproutStem(u, (int)(3 + js_pow(rnd(),1.4)*16));
  }
  if (age>240 && y+2<bottom && type[i+W]==EMPTY && type[i+2*W]==EMPTY && rnd() < SR*0.0012*(0.3+PR[P_GROW])){
    int above = y>0 ? type[i-W] : 0;
    if (SUPPORT[above] && above!=MOSS && above!=GRASS){
      int vine = rnd()<0.22, k=i+W;
      type[k]= vine?VINE:ROOT; col[k]= vine ? jit(PICK(VINEC),0.1) : jit(PICK(ROOTC),0.06); life[k]=(int)(10+rnd()*45); stamp[k]=mark;
    }
  }
  int u = -1;
  if (age > 1800 && y>2 && rnd() < SR*0.0003*(0.5+PR[P_MOSS])){
    if (type[i-W]==EMPTY) u=i-W;
    else if (type[i-W]==GRASS && type[i-2*W]==EMPTY) u=i-2*W;
  }
  if (u>=0){
    int ux=x, uy=u/W, lonely=1;
    for (int dy=-2; dy<=0 && lonely; dy++) for (int dx=-2; dx<=2; dx++){
      int nx=ux+dx, ny=uy+dy; if (nx<0||nx>=W||ny<0) continue;
      if (type[ny*W+nx]==FLOWER){ lonely=0; break; }
    }
    if (lonely){ type[u]=FLOWER; col[u]=jit(PICK(FLOWERC),0.08); life[u]=0; stamp[u]=mark; }
  }
  double rate = PR[P_MOSS] * (PR[P_MOSSBOOST]>0 ? 5 : 1) * 0.025 * SR;
  if (rnd() > rate*4) return;
  int wet = 1;
  if ((y+1<bottom && feeds(type[i+W])) || (y>0 && feeds(type[i-W])) || (x>0 && feeds(type[i-1])) || (x<W-1 && feeds(type[i+1]))) wet = 4;
  if (rnd() > 0.25*wet) return;
  if (y>0 && type[i-W]==EMPTY && rnd() < 0.12*PR[P_GROW]){ if (solidBase(i)) sproutStem(i-W, (int)(2+rnd()*8)); return; }
  int r=(int)(rnd()*8), nx=x+DX[r], ny=y+DY[r];
  if (nx<0||nx>=W||ny<0||ny>=bottom) return;
  int j=ny*W+nx, tj=type[j];
  if (tj==EMPTY){
    if (mossSupported(j,nx,ny,bottom) && mossCount(j,nx,ny,bottom)<=3){ type[j]=MOSS; col[j]=jit(PICK(MOSSC),0.2); life[j]=0; stamp[j]=mark; }
  } else if ((tj==SOLID||tj==CHALK||tj==SANDSTONE) && !mask[j] && rnd()<0.012*wet){
    type[j]=SOIL; col[j]=jit(mix(col[j], SOILC, 0.6),0.08); life[j]=0;
  } else if (SUPPORT[tj] && tj!=MOSS && rnd()<0.3){
    type[j]=MOSS; col[j]=mix(jit(PICK(MOSSC),0.2), col[j], 0.25); life[j]=0; stamp[j]=mark;
  } else if (tj==WATER && rnd()<0.1){ type[j]=EMPTY; }
}

/* ── the per-cell pass of one step ── */
EXPORT(cells) void cells(int w, int h, int bottom, int tk, int mk){
  W=w; H=h; N=w*h; floorY=bottom; tick=tk; mark=mk;
  HS[3]=0; HS[4]=0;
  int anyMask = PR[P_ANYMASK]>0;
  uint8_t SKIPK[NT];
  for (int t=0;t<NT;t++) SKIPK[t] = SLOW[t] ? 1 : t==PGAS ? 2 : DOZE[t] ? 3 : 0;
  for (int y=bottom-1; y>=0; y--){
    int ltr = ((tk+y)&1)==0, row=y*W;
    for (int k=0;k<W;k++){
      int x = ltr ? k : W-1-k, i=row+x, t=type[i];
      if (t==EMPTY) continue;
      int sk=SKIPK[t];
      if ((sk!=0 && ((x+y+tk)&3)!=0 && (sk==1 || life[i]==sk-2)) || stamp[i]==mark || (anyMask && mask[i])) continue;
      switch(t){
        case POWDER: case SAND: case SNOWP: updPowder(i,x,y,bottom); break;
        case ASH: updAsh(i,x,y,bottom); break;
        case CHAR: updChar(i,x,y,bottom); break;
        case MUD: updMud(i,x,y,bottom); break;
        case DYEL: updDye(i,x,y,bottom); break;
        case PGAS: updPGas(i,x,y,bottom); break;
        case GLASS: if (y+1<bottom && gasAt(i+W) && rnd()<0.6) swap(i,i+W); break;
        case LAVA: updLava(i,x,y,bottom); break;
        case FLOWER: case MUSHROOM: if (y+1<bottom && gasAt(i+W)) swap(i,i+W); break;
        case OIL: updOil(i,x,y,bottom); break;
        case SLIME: updSlime(i,x,y,bottom); break;
        case PETROL: updPetrol(i,x,y,bottom); break;
        case WACID: updWAcid(i,x,y,bottom); break;
        case PVAPOR: updVapor(i,x,y,bottom); break;
        case FEMBER: updFEmber(i,x,y,bottom); break;
        case CORRUPT: updCorrupt(i,x,y,bottom); break;
        case ACID: updAcid(i,x,y,bottom); break;
        case FUME: updFume(i,x,y,bottom); break;
        case WATER: updWater(i,x,y,bottom); break;
        case FIRE: updFire(i,x,y,bottom); break;
        case SMOKE: updGas(i,x,y,bottom,0); break;
        case STEAM: updGas(i,x,y,bottom,1); break;
        case MOSS: updMoss(i,x,y,bottom); break;
        default: updSolid(i,x,y,bottom,t);
      }
    }
  }
}

/* ── heat: spreads, leaks at exposed edges, quenched by water and snow ── */
EXPORT(heatstep) void heatstep(int w, int h, int bottom, int tk, int mk){
  W=w; H=h; N=w*h; floorY=bottom; tick=tk; mark=mk;
  if (HS[0]<=0 || (tk & 1)) return;
  int ymin=bottom, ymax=-1, alive=0;
  int ya = bottom-1 < HS[2]+3 ? bottom-1 : HS[2]+3, yb = HS[1]-3 > 0 ? HS[1]-3 : 0;
  for (int y=ya; y>=yb; y--){
    int row=y*W;
    for (int x=0;x<W;x++){
      int i=row+x, hv=heat[i];
      if (!hv) continue;
      int t=type[i];
      if (t==EMPTY||t==SMOKE||t==STEAM||t==FUME||t==FIRE||t==PVAPOR){ heat[i]=0; continue; }
      alive++;
      if (y<ymin) ymin=y; if (y>ymax) ymax=y;
      if (((x+y+(tk>>1))&1)) continue;
      int r=(int)(rnd()*8), nx=x+DX[r], ny=y+DY[r];
      if (nx>=0 && nx<W && ny>=0 && ny<bottom){
        int j=ny*W+nx, tj=type[j];
        if (tj==EMPTY||tj==SMOKE||tj==STEAM||tj==FUME){ hv -= 4; }
        else if (tj==WATER||tj==WACID){
          if (!mask[j]){ type[j]=STEAM; col[j]=PICK(STEAMC); life[j]=(int)(70+rnd()*90); heat[j]=0; }
          hv -= 40;
        }
        else if (tj==SNOW||tj==SNOWP||tj==ICE){
          if (!mask[j]){ type[j]=WATER; col[j]=meltCol(); life[j]=0; heat[j]=0; if (ny>0 && type[j-W]==EMPTY && hv>80){ int u=j-W; type[u]=STEAM; col[u]=PICK(STEAMC); life[u]=(int)(50+rnd()*60); } }
          hv -= 28;
        }
        else if (FLAM[tj] && hv>130 && !mask[j] && rnd()<0.06) ignite(j);
        else if (!mask[j] && heat[j] + 4 < hv){ int d=(hv-heat[j])>>1; heat[j]+=d; hv-=d; }
      }
      if (rnd()<0.4) hv -= 1;
      heat[i] = hv>0 ? hv : 0;
    }
  }
  HS[0]=alive; HS[1]=ymin; HS[2]=ymax;
}

/* ── cells → pixels (the special looks: fading gas, oil sheen, slime gloss, clear glass, glitch flicker, heat glow) ── */
static inline uint32_t heatTint(uint32_t c, int h){
  double f=h/255.0; int k=(int)(f*4.6); if (k>4) k=4;
  double a=0.25+f*0.75; if (a>0.88) a=0.88;
  return mix(c, HEATC[k], a);
}
EXPORT(paint) void paint(int w, int h, int tk, int anyHeat){
  int n=w*h;
  for (int i=0;i<n;i++){
    int t=type[i];
    if (t==EMPTY){ out[i]=0xff000000u; continue; }
    if (!RSPECIAL[t]){ out[i] = (anyHeat && heat[i]>3) ? heatTint(col[i], heat[i]) : col[i]; continue; }
    uint32_t c;
    if (t==SMOKE||t==STEAM){ int l=life[i]; c = l>=50 ? col[i] : scale(col[i], l/50.0); }
    else if ((t==PGAS && life[i]>0 && life[i]<80) || (t==FUME && life[i]<80)) c=scale(col[i], life[i]/80.0);
    else if (t==OIL && i+w<n && type[i+w]==WATER){ int x=i%w; c=mix(col[i], RAINBOW[((x+(tk>>2))>>1)%48], 0.5); }
    else if (t==PVAPOR){ double a=life[i]/60.0; if (a>1) a=1; c=scale(col[i], 0.22*a); }
    else if (t==SLIME) c = (i>=w && type[i-w]!=SLIME) ? mix(col[i], 0xffffffffu, 0.22) : col[i];
    else if (t==GLASS){
      int x=i%w, y=i/w;
      int edge = (x>0 && type[i-1]!=GLASS) || (x<w-1 && type[i+1]!=GLASS) || (y>0 && type[i-w]!=GLASS) || (i+w<n && type[i+w]!=GLASS);
      c = edge ? mix(col[i], PK(228,250,252), 0.5) : mix(scale(col[i],0.42), PK(10,30,36), 0.2);
      int g = (x + y + (tk>>1)) % 150;
      if (g<3) c = mix(c, PK(255,255,255), g==1 ? 0.85 : 0.45);
    }
    else if (t==CORRUPT) c = (rnd()<0.04) ? pack(255-R(col[i]),255-G(col[i]),255-B(col[i])) : col[i];
    else c=col[i];
    if (anyHeat && heat[i]>3 && t!=FIRE) c=heatTint(c, heat[i]);
    out[i]=c;
  }
}
/* glow source: lava, acid, mushrooms, falling embers, and anything very hot. Returns 1 if anything glows. */
EXPORT(glowfill) int glowfill(int w, int h, int hh){
  int n=w*h, any=0;
  for (int i=0;i<n;i++){ if (GLOWT[type[i]] || (hh && heat[i]>90)){ gout[i]=out[i]; any=1; } else gout[i]=0xff000000u; }
  return any;
}
