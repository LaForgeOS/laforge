/* laforgeos.com front page: the flight.

   One picture lies behind the whole page, drawn by the graphics chip in
   points of light. One light leads the way down the page and the others
   follow it: at each row they build that row's picture, and between two
   rows they flow after the light from one picture to the next. The words
   stand on top, and each row stands still for a while before the next one
   follows.

   preflight.js decides whether it runs. Where it doesn't, or if anything
   here fails, the page keeps its own rows and pictures (home.js). */
const flight = () => {
  // You are reading the program that draws
  // this page, while it draws this page.
  // It is public, like all of LaForge.
  // Read it, run it and make it yours:
  // github.com/LaForgeOS/laforge

  // One light leads the way down the page,
  // and thousands more follow it. At each
  // stop they build a picture. In between
  // they flow after the light.
  const STOPS = [
    // Every kind of model, in a gate.
    ['gate', '.hero', '.hero-copy'],
    // The source, for you to read.
    ['wall', '#open', '.pic'],
    // NICE, and the models it conducts.
    ['nice', '#nice', '.graph-map'],
    // The four places a model can be.
    ['ways', '#models', '.pic'],
    // Your computer, at work.
    ['desk', '#code', '.term'],
    // Your apps, round one chat.
    ['ring', '#connect', '.pic'],
    // The whole page, in each theme.
    ['world', '#themes', '.themes-stage'],
    // A calm sea, under the prices.
    ['tide', '#pricing', '.plans'],
    // All of it together, as LaForge.
    ['mark', '.final', 'h2'],
    // And the forge that it came from.
    ['embers', '.foot', '.foot-base'],
  ];

  const root = document.documentElement, main = document.getElementById('main');
  const wanted = () => root.classList.contains('flight');
  if (!main || !wanted()) return;

  // Without a picture to draw, the page goes back to its rows, and you stay at yours.
  const land = () => {
    const half = window.innerHeight / 2;
    const rows = [...document.querySelectorAll('main > section, .foot')];
    const here = rows.findIndex(row => row.getBoundingClientRect().bottom > half);
    root.classList.remove('flight');
    document.querySelectorAll('.feature, .feature > *').forEach(el => el.removeAttribute('style'));
    document.querySelectorAll('.tag').forEach(el => el.remove());
    window.dispatchEvent(new Event('resize'));
    if (here > 0) rows[here].scrollIntoView({ behavior: 'instant' });
  };
  const stops = STOPS.map(([scene, el, spot]) => {
    const row = document.querySelector(el);
    return { scene, el: row, spot: row && row.querySelector(spot) };
  });
  if (stops.some(stop => !stop.el || !stop.spot)) return land();

  const canvas = document.createElement('canvas');
  canvas.className = 'sky';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
  if (!gl) return land();

  // A phone gets fewer lights, and a slow computer half or a quarter.
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const COUNT = small ? 22000 : 52000, SHARE = COUNT / 52000;
  const LEVELS = [1, 0.52, 0.27];

  const TURN = Math.PI * 2;
  const clamp = v => Math.max(0, Math.min(1, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const ramp = (v, a, b) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const wave = (ms, rise, fall) => ms < 0 ? 0 : ms < rise ? ramp(ms, 0, rise) : Math.exp((rise - ms) / fall);
  // The same dice every time, so the pictures look alike on every visit.
  const dice = seed => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const roll = dice(20261224);

  // The colors are the site's own. A light's hue is its place in this list.
  const HUES = { ink: '#ffffff', sky: '#7fb2ff', lilac: '#b9a3ff', rose: '#ff9ecb', mint: '#7ff0c0', warm: '#ffcf9e' };
  const rgb = hex => [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16) / 255);
  const TINTS = Object.values(HUES).map(rgb), INK = 0, SKY = 1, LILAC = 2, ROSE = 3, MINT = 4, WARM = 5;

  // The words on the wall are this program's own.
  const source = flight.toString().split('\n');

  // 1. What each light is told

  // How near a light may come to the words: 0 behind them, 1 well clear.
  // A box is its middle and half its size. A height below zero stands for
  // a window with a sharp edge.
  const STILL = `float still(vec2 at,vec4 box){
  vec2 h=abs(at-box.xy)-abs(box.zw);float edge=box.w<0.?9.:64.;
  return smoothstep(-.12*edge,edge,length(max(h,0.))+min(max(h.x,h.y),0.));
}
`;
  // A picture is a function that gives a light its place, its color, how
  // strong and how large it is, and which letter, if it is one. Places are
  // in the page's own pixels from the middle of the screen, y down, z toward
  // you. $ marks what belongs to one picture: two are always at hand, the one
  // the lights come from and the one they go to.
  const HEAD = `precision highp float;
attribute vec4 a0,a1,b0,b1,s;attribute float i;
uniform vec2 view,lean;uniform float full,dpr,time,go,span,girth,count,pump,veil;
uniform vec4 hush[6],lamp;uniform vec3 lead,path[3];
varying vec4 tone,face;varying float slant;
const float PI=3.14159265,TAU=6.2831853;
const vec3 ${Object.keys(HUES).map((name, n) => `${name.toUpperCase()}=vec3(${TINTS[n].map(v => v.toFixed(3))})`)};
struct Light{vec3 p,c;float a,z,g,q,t;};
vec2 spin(vec2 v,float a){float c=cos(a),n=sin(a);return vec2(v.x*c-v.y*n,v.x*n+v.y*c);}
float hash(float n){return fract(sin(n*12.9898+4.137)*43758.5453);}
vec3 hue(float h){return h<.5?INK:h<1.5?SKY:h<2.5?LILAC:h<3.5?ROSE:h<4.5?MINT:WARM;}
vec3 iris(float t){return t<.5?mix(SKY,LILAC,t*2.):mix(LILAC,ROSE,t*2.-1.);}
${STILL}void dark(out Light o){o.p=vec3((s.xy-.5)*view*1.15,(s.z-.5)*900.-150.);o.c=iris(s.w);o.a=0.;o.z=2.4;o.g=-1.;o.q=0.;o.t=0.;}
void dust(out Light o,vec3 m,float z){dark(o);float y=fract(m.y-time*.006*(1.+s.x));o.p=vec3((m.x-.5)*view.x*1.5,(y-.5)*view.y*1.5,m.z*1100.-760.);
  o.c=s.w<.7?INK:hue(1.+floor(s.x*4.));o.a=(.12+.4*pow(.5+.5*sin(time*(.4+s.y)+s.z*TAU),3.))*smoothstep(0.,.12,y)*smoothstep(1.,.88,y);o.z=z;}
`;
  const PICTURES = {
    // Things that stand somewhere, and light that runs between them: the
    // gate, NICE's map, the four places and the ring of apps.
    net: `uniform vec4 $seat,$node[18],$heat[18],$hub,$more;
void $see(out Light o){
  vec4 m=$m,n=$n;float k=m.w;dark(o);
  if(k<.5)return;
  if(k<2.5){
    // Part of a thing. n.x says which, m where in it.
    int w=int(n.x+.5);vec4 at=$node[w],how=$heat[w];vec3 v=m.xyz;
    if(k>1.8){
      // The ball of code: each line runs round it at a pace of its own.
      float row=n.y,way=mod(row,2.)<1.?1.:-1.;
      v.xz=spin(v.xz,time*way*(.1+.07*hash(row))+how.z);v.yz=spin(v.yz,.42);
      float front=smoothstep(-1.,1.,v.z);
      o.p=at.xyz+v*at.w*(1.+.05*how.x);o.g=n.w;o.z=n.z*(.8+.35*front);
      o.c=mix(iris(clamp(.5+v.x*.42-v.y*.4,0.,1.)),INK,.25+.5*how.x*front);
      o.a=(.1+.9*front*front)*(.62+.6*how.x+.5*pow(max(0.,cos(atan(v.z,v.x)-time*.9+row)),14.))*mix(.12,1.,smoothstep(.25,.72,length(v.xy)));return;
    }
    if(k<1.2){v.xz=spin(v.xz,how.z);v.yz=spin(v.yz,how.w);}
    float front=k<1.2?smoothstep(-1.1,1.,v.z):.8;
    o.p=at.xyz+v*at.w*(1.+.12*how.x);o.c=n.w<.5?hue(how.y):hue(n.w-1.);
    o.a=n.y*(.25+.75*front)*(1.+.9*how.x);o.z=n.z*(1.+.35*how.x);return;
  }
  if(k<3.5){
    // Light on a line between two things, bowed out from the hub.
    vec4 P=$node[int(n.x+.5)],Q=$node[int(n.y+.5)];
    vec3 mid=(P.xyz+Q.xyz)*.5,r=mid-$hub.xyz;float far=length(r)+.001,want=(distance(P.xyz,$hub.xyz)+distance(Q.xyz,$hub.xyz))*.5*m.y;
    vec3 c=$hub.xyz+r/far*(2.*want-far);float apart=distance(P.xyz,Q.xyz)+1.;
    float u=mix(min(.4,P.w*1.35/apart),1.-min(.4,Q.w*1.35/apart),m.x),f=1.-u;
    o.p=f*f*P.xyz+2.*f*u*c+u*u*Q.xyz;
    float hot=max($heat[int(n.x+.5)].x*(1.-m.x*.6),$heat[int(n.y+.5)].x*(.4+m.x*.6)),run=pow(.5+.5*cos(TAU*(m.x-time*.16*(1.+m.z)+m.z*7.)),40.);
    o.c=mix(INK,hue(n.w),.35+.65*run);o.a=.2+.55*hot+.75*run;o.z=n.z*(1.+.7*run+.5*hot);return;
  }
  if(k<4.5){
    // A ring round the seat, near side and far side.
    float pace=floor(m.x/10.),a=mod(m.x,10.)+time*(pace<.5?.026:pace<1.5?-.062:.02);
    o.p=vec3($seat.xy+vec2(cos(a)*m.y,sin(a)*m.z*$seat.w)*$seat.z,sin(a+n.y)*n.x*$seat.z);
    float near=.5+.5*sin(a+n.y),run=pow(.5+.5*cos(a*2.-time*.5+m.y*9.),30.);
    o.c=mix(hue(n.w),INK,run*.6);o.a=.12+.4*near+.6*run;o.z=n.z*(.8+.4*near+.7*run);return;
  }
  if(k<5.5){dust(o,m.xyz,n.z);return;}
  // The floor under the gate: this program, line after line, coming toward
  // you. q flattens a letter to lie on the floor, t slants it as you see it.
  float z=fract(m.y+$more.z),D=view.y*1.5;o.p=vec3(m.x*$more.y,$more.x,mix(-1500.,720.,z));o.g=n.w;o.c=hue(n.x);o.z=n.z;
  o.q=max(1.,n.z*(D-o.p.z)/($more.x*92.));o.t=clamp(o.p.x/$more.x,-1.5,1.5);
  float run=pow(.5+.5*cos(TAU*(z*1.3-time*.12)),10.);
  o.a=smoothstep(0.,.3,z)*smoothstep(1.,.84,z)*m.z*(.42+.75*run);
  // It keeps clear of the models that stand on it.
  vec2 at=o.p.xy*D/(D-o.p.z);for(int w=0;w<9;w++){vec4 P=$node[w];float r=D/max(D-P.z,D*.05);o.a*=smoothstep(1.7,2.5,length((at-P.xy*r)/(P.w*r)-vec2(0.,.45)));}
}`,
    // The source: sheets of it, standing one behind the other. A light reads
    // the nearest, line by line, and the letters near it come forward.
    wall: `uniform vec4 $seat,$wall,$read,$shade;
void $see(out Light o){
  vec4 m=$m,n=$n;dark(o);
  if(m.w<.5)return;if(m.w>4.5){dust(o,m.xyz,n.z);return;}
  float own=1.-min(m.z,1.),y=mod(m.y-$read.x*(own>.5?1.:.6)+$read.w*.5,$read.w)-$read.w*.5;
  vec3 v=vec3(m.x*$wall.z+m.z*70.,y*$wall.w-m.z*46.,-m.z*380.);
  float off=y-$read.y,ahead=m.x-$read.z,line=own*exp(-off*off*2.6),here=line*exp(-ahead*ahead*.012),told=line*smoothstep(1.5,-1.5,ahead),round=own*exp(-off*off*.12-ahead*ahead*.004);
  v.z+=own*(exp(-off*off*.4)*26.+here*18.);
  v.yz=spin(v.yz,$wall.y);v.xz=spin(v.xz,$wall.x);
  o.p=$seat.xyz+v;o.g=n.w;o.z=$shade.z*(1.+.12*line);
  float fade=smoothstep($shade.y,$shade.y*.66,abs(y))*smoothstep($shade.x,$shade.x*.72,m.x);
  o.c=mix(hue(n.x),INK,clamp(here+told*.45,0.,1.));
  o.a=fade*n.y*(own>.5?.62+.9*here+.7*told+.45*round:.2/m.z)*(1.+.18*sin(time*.7+m.y*2.+m.x*.1));
}`,
    // Your computer. Its screen is the window of text on the page, and the
    // keys light as someone types.
    desk: `uniform vec4 $seat,$slab,$more;
vec2 $round(float q,vec2 h){float d=fract(q)*4.*(h.x+h.y);if(d<2.*h.x)return vec2(d-h.x,-h.y);d-=2.*h.x;if(d<2.*h.y)return vec2(h.x,d-h.y);d-=2.*h.y;if(d<2.*h.x)return vec2(h.x-d,h.y);return vec2(-h.x,h.y-(d-2.*h.x));}
void $see(out Light o){
  vec4 m=$m,n=$n;float k=m.w;dark(o);
  if(k<.5)return;if(k>4.5){dust(o,m.xyz,n.z);return;}
  if(k<1.5){
    // The edge of the screen, with a light that keeps going round it.
    o.p=vec3($seat.xy+m.xy*$slab.xy+n.xy,m.z);
    float run=pow(.5+.5*cos(TAU*(n.w-time*.09)),22.),done=$more.y;
    o.c=mix(mix(LILAC,INK,run*.7),MINT,done*.85);o.a=n.z*(.5+1.1*run+.7*done);o.z=n.z>.5?4.6+2.*run:5.4;return;
  }
  if(k<2.5){
    // The keyboard, lying in front of it.
    float lit=n.x<0.?0.:step(1.-.09*$more.x,hash(n.x*3.1+floor(time*9.)))*$more.x;
    o.p=vec3($seat.x+m.x*($slab.x+14.)*(1.+.02*m.y),$seat.y+$slab.y+$slab.w+m.y*$slab.z*.34+lit*3.,18.+m.y*$slab.z*.94);
    o.c=mix(mix(SKY,LILAC,s.x),INK,.2+lit*.8);o.a=n.y*(.55+1.9*lit+.25*$more.y)*(1.-.25*m.y);o.z=n.z*(1.+.8*lit);return;
  }
  // Light drawn in round the window.
  float q=m.x+time*(.012+.02*m.y),away=18.+m.z*m.z*170.;vec2 at=$round(q,$slab.xy+away);
  o.p=vec3($seat.xy+at,(m.y-.5)*260.);o.c=iris(m.y);o.a=.42*pow(1.-m.z,2.)*(.5+.5*sin(time*(1.+m.y)+m.x*40.));o.z=3.+2.4*m.y;
}`,
    // The page in each theme. A light finds its own place here by number.
    world: `uniform vec4 $seat;uniform float $kind;
void $see(out Light o){
  float k=$kind,W=view.x,H=view.y,D=H*1.5;vec2 mid=$seat.xy;dark(o);
  if(k<.5){
    // NICE: rings within rings, out past the edge of the screen.
    float ring=floor(s.x*12.),r=230.+ring*78.+ring*ring*4.,a=s.y*TAU+time*.16/(1.+ring*.3)*(mod(ring,2.)<1.?1.:-1.);
    vec3 v=vec3(cos(a)*r,(s.z-.5)*10.,sin(a)*r);v.yz=spin(v.yz,1.18+.12*sin(ring*2.1));v.xy=spin(v.xy,(hash(ring+3.)-.5)*.7);
    float run=pow(.5+.5*cos(a*2.-time*.7+ring),36.);
    o.p=vec3(mid,-140.)+v;o.c=mix(iris(hash(ring)),INK,run*.8);o.a=(.2+.3*smoothstep(-r,r,v.z)+run)*(1.-ring*.045);o.z=3.6+3.2*run+s.w*1.4;return;
  }
  if(k<1.5){
    // Starship: stars drawn out into lines.
    float id=floor(i/14.),j=i-id*14.,a=hash(id)*TAU,r=60.+pow(hash(id+.3),.7)*W*.95,z=fract(hash(id+.7)+time*.17);
    o.p=vec3(mid+vec2(cos(a),sin(a))*r,mix(-3.4*D,.9*D,z*z*(.4+.6*z))-j*(5.+64.*z*z));
    o.c=hash(id+.9)<.55?INK:hash(id+.9)<.8?WARM:SKY;o.a=smoothstep(0.,.14,z)*(1.-j*.066);o.z=4.2+hash(id)*2.6;return;
  }
  if(k<2.5){
    // Code rain: this page's letters, falling.
    float id=floor(i/22.),j=i-id*22.,deep=floor(hash(id+.2)*3.),pitch=17.,wide=W*(1.9-.35*deep),x=(floor(hash(id)*wide/pitch)+.5)*pitch-wide*.5,tall=H*(1.9-.3*deep)+22.*pitch;
    float head=floor(mod(hash(id+.5)*tall+time*(90.+150.*hash(id+.6)),tall)/pitch),row=head-j;
    o.p=vec3(x,row*pitch-tall*.5,deep<.5?-620.:deep<1.5?-240.:60.);o.g=floor(hash(x*.13+row*7.7+floor(time*(.6+2.*hash(row+x))))*93.)+1.;
    o.c=j<.5?vec3(.85,1.,.9):vec3(.3,1.,.5);o.a=(j<.5?1.:.72*pow(1.-j/22.,1.3))*(.4+.3*deep);o.z=19.;return;
  }
  if(k<3.5){
    // Neon grid: a floor of lines, running to a line of light.
    float row=step(.5,s.x),line=floor(s.w*46.),x=row>.5?(line-22.5)*104.:(s.y-.5)*4700.,z=row>.5?mix(-3300.,560.,s.y*s.y*.35+s.y*.65):-3300.+mod(line*84.+time*150.,3864.);
    o.p=vec3(mid.x*.35+x,H*.33,z);float run=row>.5?pow(fract(s.y-time*.16*(1.+hash(line))+hash(line*1.7)),26.):0.,far=smoothstep(-3300.,-200.,z);
    if(s.z>.93){o.p=vec3((s.y-.5)*W*3.4,H*.33-2.*s.w,-3200.);far=0.;}
    o.c=mix(vec3(1.,.55,.2),vec3(.25,.85,1.),far);o.c=mix(o.c,INK,run);o.a=.62+.3*(1.-far)+run;o.z=mix(5.,4.4,far)+4.*run;return;
  }
  if(k<4.5){
    // The office: a ceiling, tile after tile of it.
    float tx=floor(s.x*15.)-7.,tz=floor(s.y*17.),bright=step(.5,1.-mod(abs(tx)+tz*2.,3.)),e=s.z*4.;
    vec2 spot=bright>.5&&s.w<.75?vec2(fract(s.z*37.),fract(s.w*53.))*.8+.1:e<1.?vec2(e,0.):e<2.?vec2(1.,e-1.):e<3.?vec2(3.-e,1.):vec2(0.,4.-e);
    float z=-2700.+mod((tz+spot.y)*200.+time*26.,3400.);
    o.p=vec3((tx+spot.x-.5)*250.,-H*.37,z);o.c=mix(vec3(.72,.78,.86),vec3(1.,.97,.88),bright);o.a=smoothstep(-2700.,-1500.,z)*smoothstep(700.,300.,z)*(bright>.5?.85:.42);o.z=bright>.5?6.5:3.4;return;
  }
  if(k<5.5){
    // Cyberpunk: towers with their lights on, and rain.
    if(s.w<.72){
      float t=floor(s.x*30.),side=mod(t,2.)<1.?1.:-1.,z=-1700.+1800.*hash(t+.4),w=110.+130.*hash(t+.1),h=H*(.5+.8*hash(t+.2));
      vec2 at=vec2(floor(s.y*w/13.)*13.-w*.5,floor(s.z*h/17.)*17.);float on=step(.42,hash(at.x*1.3+at.y*.7+t+floor(time*.25+hash(at.y))*.01)),hot=hash(t+.8);
      o.p=vec3(mid.x*.3+side*(W*.18+W*.75*hash(t+.6))+at.x,H*.56-at.y,z);o.c=hot<.4?vec3(1.,.9,.2):hot<.7?vec3(.2,.95,1.):vec3(1.,.25,.7);o.a=on*(.3+.35*smoothstep(-1700.,100.,z));o.z=6.;o.q=1.;return;
    }
    float id=floor(i/7.),j=i-id*7.,y=fract(hash(id)+time*(.7+.5*hash(id+.1)));
    o.p=vec3((hash(id+.2)-.5)*W*1.7+j*.8,(y-.5)*H*1.7-j*8.,-500.+800.*hash(id+.3));o.c=vec3(.6,.85,1.);o.a=.34*(1.-j/7.);o.z=3.2;return;
  }
  if(k<6.5){
    // Mecha: plates of armor in a shell, each breathing in and out.
    float id=floor(s.x*230.),a=id*2.399963,r=sqrt(id+3.)*62.,e=floor(s.y*6.),f=fract(s.y*6.);
    vec2 c=vec2(cos(a),sin(a))*r,p0=vec2(cos(e*PI/3.),sin(e*PI/3.)),p1=vec2(cos((e+1.)*PI/3.),sin((e+1.)*PI/3.)),q=mix(p0,p1,f)*(s.z<.6?46.:s.z<.85?36.:46.*sqrt(s.w));
    float beat=sin(r*.011-time*1.5),pick=hash(id);
    o.p=vec3(mid+c+q,-90.+r*r*.00042+beat*70.);o.c=pick<.62?INK:pick<.8?vec3(.25,.5,1.):pick<.92?vec3(1.,.28,.3):vec3(1.,.85,.25);
    o.a=(s.z<.6?.85:s.z<.85?.42:.16)*(.6+.6*max(0.,beat))*smoothstep(W*.82,W*.34,r);o.z=4.;return;
  }
  // 16-bit: the page in big square dots.
  float px=W<700.?9.:12.,cols=floor(W*1.12/px),x=mod(i,cols),y=floor(i/cols),beat=floor(time*7.),gx=x+beat,rows=floor(H*.3/px);
  float hill=floor(rows*(.55+.22*sin(gx*.07)+.18*sin(gx*.031+2.)));o.q=1.;o.z=px*1.04;
  if(y<rows){float up=rows-y;o.p=vec3((x-cols*.5)*px,H*.5-(rows-y)*px+px*.5,0.);if(up>hill)return;
    o.c=up>hill-1.5?vec3(.45,1.,.45):hash(gx*3.+y*17.)<.12?vec3(.75,.45,.25):vec3(.42,.24,.16);o.a=up>hill-1.5?.75:.42;return;}
  float id=floor((i-cols*rows)/12.),j=i-cols*rows-id*12.;
  if(id<26.){vec2 c=vec2(mod(j,6.),floor(j/6.));o.p=vec3((mod(hash(id)*cols*1.2-beat*.25*(1.+floor(hash(id+.2)*2.)),cols*1.2)-cols*.6+c.x+c.y)*px,(-.44+.34*hash(id+.4))*H+c.y*px,-120.);o.p.xy=floor(o.p.xy/px)*px;o.c=vec3(.8,.9,1.);o.a=c.y<.5&&(c.x<.5||c.x>4.5)?0.:.34;return;}
  if(id<420.&&j<1.){o.p=vec3(floor((s.x-.5)*W*1.1/px)*px,floor((s.y*.72-.5)*H/px)*px,-60.);o.c=s.z<.7?INK:vec3(1.,.85,.3);o.a=.7*step(.35,fract(s.w*5.+beat*.09));o.z=px*.5;return;}
}`,
    // Still water, in the colors of the three prices above it.
    tide: `uniform vec4 $seat,$more;
void $see(out Light o){
  dark(o);float n=floor(sqrt(count*2.6)),x=mod(i,n)/n-.5,y=floor(i/n)/ceil(count/n);
  float z=mix(-1900.,520.,y*y*.5+y*.5),wide=view.x*1.9,at=x*wide+hash(floor(i/n))*wide/n;
  float up=sin(at*.0052+time*.5)*.6+sin(at*.0031-time*.37+z*.0043)*.8+sin(z*.0062+time*.62)*.6,over=exp(-pow((at-$more.x)/210.,2.))*$more.y;
  o.p=vec3(at,$seat.y+z*$seat.z-up*(15.+22.*over)-over*26.,z);
  float t=clamp(at/view.x+.5,0.,1.);o.c=t<.5?mix(MINT,SKY,smoothstep(.12,.5,t)):mix(SKY,WARM,smoothstep(.5,.88,t));o.c=mix(o.c,INK,smoothstep(.9,2.,up)*.6);
  float glint=pow(max(0.,sin(at*.05+z*.031+time*1.7+up*4.)),12.);
  o.a=(.34+.7*smoothstep(-.6,1.8,up)+.5*over+.7*glint*smoothstep(-.4,1.4,up))*smoothstep(-1900.,-1100.,z)*smoothstep(520.,260.,z);o.z=4.+2.6*smoothstep(0.,2.,up)+2.*glint;
}`,
    // LaForge's mark. Its lights stand far apart in depth, and only from
    // where you are do they line up.
    mark: `uniform vec4 $seat,$more;
void $see(out Light o){
  vec4 m=$m,n=$n;dark(o);if(m.w<.5)return;if(m.w>4.5){dust(o,m.xyz,n.z);return;}
  vec3 v=vec3(m.xy,m.z*.95)*$seat.z;v.xz=spin(v.xz,$more.x);v.yz=spin(v.yz,$more.y);
  float D=view.y*1.5,even=(D-v.z)/D;o.p=vec3(($seat.xy+v.xy)*even,v.z);
  float run=pow(.5+.5*cos((m.x*.8+m.y*.6)*2.6-time*1.1),16.);
  o.c=mix(iris(clamp(.5+m.x*.45+m.y*.25,0.,1.)),INK,.35+.5*run);o.a=n.y*(.62+.8*run);o.z=n.z*even*(1.+.3*run);
}`,
    // The forge: coals along the foot of the page, and what flies up from
    // them. Pull past the end and you work the bellows.
    embers: `uniform vec4 $seat;
void $see(out Light o){
  dark(o);float bell=(s.x+s.y+s.z)/1.5-1.,hot=exp(-bell*bell*4.);vec3 coal=vec3(1.,.42,.16);
  if(s.w<.42){
    // Coals, breathing.
    float beat=.5+.5*sin(time*(.7+2.*s.z)+s.y*40.),x=mix(bell,s.x*2.-1.,.45);hot=exp(-x*x*3.4);
    o.p=vec3($seat.x+x*view.x*.62,$seat.y-4.-hash(i)*hash(i+.5)*(16.+54.*hot)*(1.+pump*.5)+16.*x*x,(hash(i+.2)-.5)*320.);
    o.c=mix(mix(ROSE,coal,.35+.65*hot),mix(WARM,INK,pump*hot),clamp(hot*(.2+.55*pump)+beat*.25,0.,1.));o.a=(.1+.34*hot*beat)*(1.+1.5*pump);o.z=3.6+5.5*hash(i+.7)*hot*(1.+.5*pump);return;
  }
  // Sparks, white as they leave and red as they go out.
  float life=fract(hash(i+.1)+time*(.045+.11*hash(i+.3))),high=(.14+.62*hash(i+.6)*hash(i+.6))*(1.+1.4*pump)*view.y;
  o.p=vec3($seat.x+bell*view.x*.3*(1.+.7*life)+sin(time*(.6+s.y)+i)*22.*life,$seat.y-12.-pow(life,.8)*high,(hash(i+.2)-.5)*520.);
  o.c=mix(mix(INK,WARM,smoothstep(0.,.12,life)),mix(coal,ROSE,smoothstep(.5,1.,life)),smoothstep(.1,.5,life));
  o.a=smoothstep(0.,.03,life)*pow(1.-life,1.3)*step(hash(i+.9),.24+.76*pump)*(.4+.6*hot);o.z=3.6+4.*hash(i+.4);
}`,
  };

  // Every light, on its way from one picture to the next. They set out one
  // after another, flow beside the light that leads, and find their places.
  const own = (text, side) => text.replace(/\$(\w+)/g, (_, name) => name === 'm' || name === 'n' ? side.toLowerCase() + (name === 'm' ? 0 : 1) : name + side);
  const SEEN = `float D=view.y*1.5,per=D/max(D-p.z,D*.05);vec2 at=view*.5+p.xy*per+lean*vec2(-34.,-22.)*(per-1.);`;
  const LIGHT_V = (from, to) => `${HEAD}${own(PICTURES[from], 'A')}${own(PICTURES[to], 'B')}
void main(){
  Light A,B;seeA(A);seeB(B);
  float e=clamp(go*(1.+span)-s.w*span,0.,1.);e=e*e*(3.-2.*e);
  float f=1.-e,h=smoothstep(0.,.42,e)*smoothstep(1.,.58,e),id=floor(s.y*19.),turn=hash(id)*TAU+e*(3.+3.*hash(id+.4))+time*.3,wide=girth*(.16+.95*hash(id+.7));
  vec3 loose=vec3(cos(s.x*TAU),sin(s.x*TAU),cos(s.z*TAU))*girth*(.012+.3*s.z*s.z*s.z*s.z);
  vec3 way=f*f*path[0]+2.*f*e*path[1]+e*e*path[2]+vec3(cos(turn),sin(turn),1.3*sin(turn*1.2+id))*wide*(.35+2.6*e*f)+loose;
  vec3 p=mix(mix(A.p,B.p,e),way,h),c=mix(mix(A.c,B.c,e),mix(iris(hash(id+.2)),INK,s.w*.5),h*.6);
  float g=e<.5?A.g:B.g,q=mix(e<.5?A.q:B.q,g>-.5?1.:0.,h),z=mix(e<.5?A.z:B.z,g>-.5?12.:3.4+2.4*s.x,h),a=mix(mix(A.a,B.a,e),(.14+.3*s.x)*(1.-.75*s.z*s.z),h*.92)*veil;
  ${SEEN}
  // Close to your eye a light is out of focus: larger, softer, fainter.
  float blur=smoothstep(1.35,3.4,per);z=z*min(per,6.)+blur*14.;a*=1.-blur*.88;
  vec2 to=at-lamp.xy;float near=exp(-dot(to,to)/(lamp.w*lamp.w))*lamp.z;to=at-lead.xy;near+=exp(-dot(to,to)/15000.)*.7;
  a*=1.+1.2*near;z*=1.+.16*near;
  // Behind words the lights keep quiet, and they fade out as they reach the bar.
  for(int k=0;k<6;k++)a*=.05+.95*still(at,hush[k]);
  a*=smoothstep(8.,88.,at.y);
  if(a<.004||p.z>D*.94){tone=vec4(0.);face=vec4(0.);slant=0.;gl_Position=vec4(2.,2.,0.,1.);gl_PointSize=1.;return;}
  tone=vec4(c,min(a,1.));face=vec4(mod(g,16.),floor(g/16.),step(-.5,g)*(1.-blur),q);slant=(e<.5?A.t:B.t)*(1.-h);
  gl_Position=vec4(at.x/view.x*2.-1.,1.-at.y/full*2.,0.,1.);gl_PointSize=clamp(z*dpr,1.5,120.*dpr);
}`;
  const LIGHT_F = `precision mediump float;varying vec4 tone,face;varying float slant;uniform sampler2D letters;
void main(){
  vec2 v=gl_PointCoord-.5;float d=length(v)*2.,a;
  vec2 u=vec2(v.x-v.y*slant,v.y*max(1.,face.w))+.5;float ink=texture2D(letters,(face.xy+u)/vec2(16.,8.)).a;
  if(face.z>.5)a=u==clamp(u,0.,1.)?ink:0.;
  else if(face.w>.5)a=step(max(abs(v.x),abs(v.y)),.47);
  else{d=max(0.,1.-d);a=pow(d,2.2)*.75+pow(d,9.);}
  a=min(1.,a)*tone.a;gl_FragColor=vec4(tone.rgb*a,1.);
}`;
  // The light that leads, its tail, and the ones that carry work about.
  const SPARK_V = `precision highp float;attribute vec4 at0,at1;uniform vec2 view,lean;uniform float full,dpr;uniform vec4 hush[6];varying vec4 tone;
${STILL}void main(){vec3 p=at0.xyz;${SEEN}float low=smoothstep(8.,88.,at.y);for(int k=0;k<6;k++)low*=.25+.75*still(at,hush[k]);tone=vec4(at1.rgb*at1.a*low,1.);gl_Position=vec4(at.x/view.x*2.-1.,1.-at.y/full*2.,0.,1.);gl_PointSize=clamp(at0.w*min(per,5.)*dpr,1.5,150.*dpr);}`;
  const SPARK_F = `precision mediump float;varying vec4 tone;void main(){float d=max(0.,1.-length(gl_PointCoord-.5)*2.);gl_FragColor=vec4(tone.rgb*(pow(d,2.4)*.55+pow(d,12.)),1.);}`;
  // Soft pools of light, and NICE's own core: flat things that face you.
  const POOL_V = `precision highp float;attribute vec4 at0,at1;attribute vec2 uv;uniform vec2 view,lean;uniform float full;varying vec4 tone;varying vec2 v;
void main(){vec3 p=at0.xyz;${SEEN}at+=uv*vec2(at0.w,at0.w*at1.a)*per;v=uv;tone=vec4(at1.rgb,1.);gl_Position=vec4(at.x/view.x*2.-1.,1.-at.y/full*2.,0.,1.);}`;
  const NOISE = 'float grain(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453)-.5;}\n';
  const POOL_F = `precision highp float;varying vec4 tone;varying vec2 v;uniform float full,dpr;uniform vec4 hush[6];${NOISE}${STILL}
void main(){float d=max(0.,1.-length(v)),low=1.;vec2 at=vec2(0.,full)+gl_FragCoord.xy*vec2(1.,-1.)/dpr;for(int k=0;k<6;k++)low*=.3+.7*still(at,hush[k]);
  gl_FragColor=vec4(tone.rgb*d*d*(.6+.4*d)*low+grain(gl_FragCoord.xy)/255.,1.);}`;
  const CORE_F = `precision highp float;varying vec4 tone;varying vec2 v;uniform float time;uniform vec4 hit[4];${NOISE}
float rnd(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float soft(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(rnd(i),rnd(i+vec3(1,0,0)),f.x),mix(rnd(i+vec3(0,1,0)),rnd(i+vec3(1,1,0)),f.x),f.y),mix(mix(rnd(i+vec3(0,0,1)),rnd(i+vec3(1,0,1)),f.x),mix(rnd(i+vec3(0,1,1)),rnd(i+vec3(1,1,1)),f.x),f.y),f.z);}
float vein(vec3 p){float a=1.-abs(soft(p)*2.-1.),b=1.-abs(soft(p*2.1+7.)*2.-1.);return pow(a,7.)*.8+pow(a*.6+b*.4,9.)*.9;}
vec3 iris(float t){vec3 A=vec3(.498,.698,1.),B=vec3(.725,.639,1.),C=vec3(1.,.62,.796);return t<.5?mix(A,B,t*2.):mix(B,C,t*2.-1.);}
void main(){
  vec2 u=v*1.9;float r=length(u),beat=tone.g,shown=tone.r;vec3 c=vec3(0.);
  if(r<1.){
    float z=sqrt(1.-r*r),t=time*.22;vec3 n=vec3(u,z);n.xz=mat2(cos(t),-sin(t),sin(t),cos(t))*n.xz;
    vec3 deep=vec3(u*.72,z*.6);deep.xz=mat2(cos(-t*1.4),-sin(-t*1.4),sin(-t*1.4),cos(-t*1.4))*deep.xz;
    float one=vein(n*2.1+vec3(0.,time*.11,0.)),two=vein(deep*3.4-vec3(0.,time*.15,2.));
    vec3 tint=iris(clamp(.5+u.x*.4-u.y*.45,0.,1.));
    c=tint*(one*(.55+.9*beat)+two*.38)+vec3(1.)*pow(one,3.)*.55*(1.+beat);
    c+=tint*pow(1.-z,2.6)*(.75+.5*beat)+tint*.05;
    // Dark enough in the middle for its name.
    c*=mix(.34,1.,smoothstep(.1,.72,r));
  }
  float edge=exp(-abs(r-1.)*26.),halo=exp(-max(0.,r-1.)*4.2)*step(1.,r)*smoothstep(1.9,1.2,r),turn=atan(u.y,u.x);
  vec3 rim=iris(.5+.5*sin(turn+time*.35));c+=rim*(edge*(.75+.3*beat)+halo*(.2+.22*beat));
  for(int k=0;k<4;k++)c+=mix(rim,vec3(1.),.6)*(edge+halo*.6)*hit[k].z*exp((dot(normalize(u+.0001),hit[k].xy)-1.)*9.);
  gl_FragColor=vec4(c*shown+grain(gl_FragCoord.xy)/255.,1.);
}`;
  // An app's logo: its square of the sheet, on a tile that faces you.
  const LOGO_V = `precision highp float;attribute vec4 at0,at1;attribute vec2 uv;uniform vec2 view,lean;uniform float full;varying vec4 tone;varying vec2 v;
void main(){vec3 p=at0.xyz;${SEEN}at+=uv*at0.w*per;v=uv;tone=at1;gl_Position=vec4(at.x/view.x*2.-1.,1.-at.y/full*2.,0.,1.);}`;
  const LOGO_F = `precision mediump float;varying vec4 tone;varying vec2 v;uniform sampler2D logos;
void main(){vec2 c=v*.5+.5;gl_FragColor=texture2D(logos,vec2((tone.r+.02+.96*c.x)/17.,.02+.96*c.y))*tone.g;}`;

  // Compiling is started ahead and only waited for when a program is first
  // used, so the browser can do the work in the background.
  const programs = {};
  const compile = (name, vertex, fragment) => programs[name] || (programs[name] = (() => {
    const made = gl.createProgram(), shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, text]) => {
      const shader = gl.createShader(type); gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(made, shader); return shader;
    });
    gl.linkProgram(made);
    return { made, shaders, seats: null, places: {} };
  })());
  const lights = (from, to) => compile(`${from}>${to}`, LIGHT_V(from, to), LIGHT_F);
  const flats = { spark: () => compile('spark', SPARK_V, SPARK_F), pool: () => compile('pool', POOL_V, POOL_F), core: () => compile('core', POOL_V, CORE_F), logo: () => compile('logo', LOGO_V, LOGO_F) };
  function use(program, values) {
    if (!program.seats) {
      if (!gl.getProgramParameter(program.made, gl.LINK_STATUS)) throw new Error('flight: ' + program.shaders.map(one => gl.getShaderInfoLog(one)).join(' ') + gl.getProgramInfoLog(program.made));
      program.seats = [];
      for (let n = 0; n < gl.getProgramParameter(program.made, gl.ACTIVE_UNIFORMS); n++) { const { name, type } = gl.getActiveUniform(program.made, n); program.seats.push([name.replace('[0]', ''), gl.getUniformLocation(program.made, name), type]); }
    }
    gl.useProgram(program.made);
    program.seats.forEach(([name, at, type]) => {
      const value = values[name]; if (value === undefined) return;
      if (type === gl.FLOAT) gl.uniform1f(at, value); else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, value); else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, value); else if (type === gl.FLOAT_VEC4) gl.uniform4fv(at, value); else gl.uniform1i(at, value);
    });
    return program;
  }
  const open = new Set();
  const clear = () => { open.forEach(at => gl.disableVertexAttribArray(at)); open.clear(); };
  const lay = (program, buffer, stride, parts) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    parts.forEach(([name, size, from]) => {
      const at = program.places[name] === undefined ? (program.places[name] = gl.getAttribLocation(program.made, name)) : program.places[name];
      if (at < 0) return; gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, from); open.add(at);
    });
  };
  const upload = data => { const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return buffer; };

  // 2. What the pictures are made of

  // Each light has a number, the same in every picture, so what stood
  // together flows together. They are dealt out of order, so that any first
  // part of them makes the whole picture, only thinner.
  const deal = Array.from({ length: COUNT }, (_, n) => n);
  for (let n = COUNT - 1; n > 0; n--) { const k = Math.floor(roll() * (n + 1)); [deal[n], deal[k]] = [deal[k], deal[n]]; }
  // What has to be whole on a slow computer too goes to the ones that always stay.
  const sow = make => {
    const data = new Float32Array(COUNT * 8), taken = new Set(), stay = COUNT * LEVELS[2]; let n = 0, k = 0;
    const put = (...light) => { while (taken.has(deal[n])) n++; if (n < COUNT) data.set(light, deal[n++] * 8); };
    const keep = (...light) => { while (k < COUNT && deal[k] >= stay) k++; if (k < COUNT) { taken.add(deal[k]); data.set(light, deal[k++] * 8); } };
    make(put, keep);
    return data;
  };
  const many = n => Math.max(1, Math.round(n * SHARE));
  const ball = (n, each) => { for (let k = 0; k < n; k++) { const y = 1 - (k + 0.5) / n * 2, a = k * 2.399963, r = Math.sqrt(1 - y * y); each(Math.cos(a) * r, y, Math.sin(a) * r, k / n); } };
  const row = (a, b, n, each) => { for (let k = 0; k < n; k++) { const q = (k + 0.5) / n; each(mix(a[0], b[0], q), mix(a[1], b[1], q), mix(a[2] || 0, b[2] || 0, q), q); } };
  const round = (n, each, from = 0, to = TURN) => { for (let k = 0; k < n; k++) { const a = from + (k + 0.5) / n * (to - from); each(Math.cos(a), Math.sin(a), a); } };
  const motes = (put, n) => { for (let k = 0; k < many(n); k++) put(roll(), roll(), roll(), 5, 0, 0, 2.4 + roll() * roll() * 7, 0); };

  // A model. An open one shows its weights, a lattice of light in a ring
  // with a way in. A closed one is a sealed ball in an unbroken ring.
  const GOLD = (1 + Math.sqrt(5)) / 2, CORNERS = [];
  [-1, 1].forEach(a => [-GOLD, GOLD].forEach(b => CORNERS.push([0, a, b], [a, b, 0], [b, 0, a])));
  const EDGES = []; CORNERS.forEach((p, a) => CORNERS.forEach((q, b) => { if (a < b && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2.1) EDGES.push([p, q]); }));
  const tight = (p, by) => p.map(v => v * by / 1.902);
  const model = (put, at, openly) => {
    if (openly) {
      CORNERS.forEach(p => { const [x, y, z] = tight(p, 0.92); put(x, y, z, 1, at, 1, 7.5, 1); put(x, y, z, 1, at, 0.55, 15, 0); });
      EDGES.forEach(([p, q]) => row(tight(p, 0.92), tight(q, 0.92), many(22), (x, y, z) => put(x, y, z, 1, at, 0.5, 3, 0)));
      ball(many(130), (x, y, z) => put(x * 0.34, y * 0.34, z * 0.34, 1, at, 0.55, 3.4, 0));
      round(many(190), (x, y) => put(x * 1.36, y * 1.36, 0, 1.4, at, 0.42, 3, 0), 0.5, TURN - 0.18);
    } else {
      ball(many(720), (x, y, z) => put(x * 0.84, y * 0.84, z * 0.84, 1, at, 0.46, 3.6, 0));
      round(many(260), (x, y) => put(x * 1.24, y * 1.24, 0, 1.4, at, 0.62, 3.2, 0));
    }
  };

  // The program's own text, a letter to a light, in the colors of code.
  const WORDS = /(\/\/.*)|('(?:[^'\\]|\\.)*'|`[^`]*`?)|\b(const|let|return|if|else|for|new|function|while|try|catch|typeof|throw)\b|(\b\d[\d.]*\b)|([A-Za-z_$][\w$]*)|(\S)/g;
  const letters = (line, wide, each) => {
    let found; WORDS.lastIndex = 0;
    while ((found = WORDS.exec(line)) && found.index < wide) {
      const kind = found[1] ? [LILAC, 0.62] : found[2] ? [MINT, 0.8] : found[3] ? [ROSE, 0.85] : found[4] ? [WARM, 0.85] : found[5] ? [SKY, 0.8] : [INK, 0.42];
      for (let k = 0; k < found[0].length && found.index + k < wide; k++) { const code = found[0].charCodeAt(k); if (code > 32 && code < 127) each(found.index + k, code - 32, kind[0], kind[1]); }
    }
  };
  const WALL = small ? { wide: 46, rows: 60, sheets: 3 } : { wide: 92, rows: 90, sheets: 6 };

  const OPEN = { gate: [1, 1, 1, 0, 1, 0, 1, 1, 1], nice: [0, 0, 1, 1, 1, 0, 1, 1] }, LOCAL = [1, 1, 0, 0, 0, 0, 0, 1, 1];
  const LINKS = []; for (let a = 0; a < 9; a++) for (let b = a + 1; b < 9; b++) if (b - a <= 3 || (b - a === 4 && a % 2 === 0) || (b - a === 6 && a === 1)) LINKS.push([a, b, b - a === 1 ? 1.03 : 0.84 + roll() * 0.24]);
  const box = (put, at, [x0, y0, z0, x1, y1, z1], n, strong, size, tint) => {
    const X = [x0, x1], Y = [y0, y1], Z = [z0, z1], whole = 4 * (Math.abs(x1 - x0) + Math.abs(y1 - y0) + Math.abs(z1 - z0));
    [0, 1].forEach(a => [0, 1].forEach(b => [[[X[0], Y[a], Z[b]], [X[1], Y[a], Z[b]]], [[X[a], Y[0], Z[b]], [X[a], Y[1], Z[b]]], [[X[a], Y[b], Z[0]], [X[a], Y[b], Z[1]]]].forEach(([p, q]) =>
      row(p, q, Math.max(2, Math.round(many(n) * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / whole)), (x, y, z) => put(x, y, z, 1, at, strong, size, tint)))));
  };
  // Contours of LaForge-mark-white.svg, in the mark's own coordinates.
  // The outer and inner hexagons bound the frame. The other two form the glyph.
  const MARK = [
    [[0, -100], [86.6025, -50], [86.6025, 50], [0, 100], [-86.6025, 50], [-86.6025, -50]],
    [[0, -88.7511], [76.8607, -44.3756], [76.8607, 44.3756], [0, 88.7511], [-76.8607, 44.3756], [-76.8607, -44.3756]],
    [[-67.1189, -38.7511], [0, -77.5022], [22.373, -64.5852], [-44.7459, -25.834], [-44.7459, 51.6682], [-67.1189, 38.7511]],
    [[44.7459, -51.6682], [67.1189, -38.7511], [67.1189, 38.7511], [0, 77.5022], [-22.373, 64.5852], [-22.373, 38.7511], [0, 51.6682], [33.5595, 32.2926], [33.5595, 6.4585], [0, 25.834], [-22.373, 12.9171], [-22.373, -12.9171], [0, 0], [33.5595, -19.3756], [11.1865, -32.2926]]
  ];
  const inside = (shape, x, y) => { let odd = false; for (let a = 0, b = shape.length - 1; a < shape.length; b = a++) { const [ax, ay] = shape[a], [bx, by] = shape[b]; if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd; } return odd; };

  const inMark = (x, y) => inside(MARK[0], x, y) &&
    (!inside(MARK[1], x, y) || inside(MARK[2], x, y) || inside(MARK[3], x, y));

  // A ring to ride on. It leaves room round whatever rides there, so no line
  // runs through it: they go round at the same pace, `riders` of them, the
  // first at `first`, each `wide` across.
  const orbit = (put, n, pace, rx, ry, deep, late, size, tint, riders = 0, first = 0, wide = 0) => {
    for (let q = 0; q < many(n); q++) {
      const a = q / many(n) * TURN * 0.99999, off = riders ? Math.abs(((a - first) / TURN * riders % 1 + 1.5) % 1 - 0.5) / riders * TURN : 9;
      if (off * Math.hypot(rx * Math.sin(a), ry * Math.cos(a)) > wide) put(a + 10 * pace, rx, ry, 4, deep, late, size, tint);
    }
  };
  const PUFF = [[-0.58, 0, 0.38], [-0.04, -0.2, 0.52], [0.56, -0.02, 0.41]];

  const build = {
    gate: put => {
      OPEN.gate.forEach((openly, k) => {
        model(put, k, openly);
        // On your computer: a base it stands on. In the cloud: a puff over it.
        if (LOCAL[k]) [0.95, 1.5, 2.05].forEach((r, n) => round(many(90 + 40 * n), (x, z) => put(x * r, 1.62, z * r, 1, k, 0.62 - 0.17 * n, 3.4, 1 + MINT)));
        else { PUFF.forEach(([x0, y0, r], n) => round(many(90), (x, y) => { const px = x0 + x * r, py = y0 + y * r; if (py < 0.16 && !PUFF.some(([a, b, c], m) => m !== n && Math.hypot(px - a, py - b) < c)) put(px * 0.8, -1.78 + py * 0.8, 0, 1.4, k, 0.5, 3, 1); })); row([-0.76, -1.65], [0.78, -1.65], many(40), (x, y) => put(x, y, 0, 1.4, k, 0.5, 3, 1)); }
      });
      LINKS.forEach(([a, b, bow], n) => { for (let q = 0, all = many(130); q < all; q++) put((q + 0.5) / all, bow, n / LINKS.length, 3, a, b, 2.9, n % 2 ? SKY : LILAC); });
      const cols = small ? 46 : 104, lines = source.map(line => line.trim()), said = lines.filter(line => line.startsWith('//') && line.length > 40), code = lines.filter(line => /^(const|let|return|if) /.test(line) && line.length > cols * 0.6);
      for (let k = 0; k < 28; k++) letters(k % 3 ? code[k * 3 % code.length] : said[27 - k], cols, (x, glyph, tint, strong) => put((x + 0.5) / cols * 2 - 1, k / 28, strong, 6, tint, k, 38, glyph));
      motes(put, 3400);
    },
    wall: (put, keep) => {
      // The first sheet is the one you read, so it keeps every letter.
      for (let sheet = 0; sheet < WALL.sheets; sheet++) for (let line = 0; line < WALL.rows; line++) {
        const text = source[(line + sheet * WALL.rows) % source.length], set = sheet ? put : keep;
        letters(text, WALL.wide, (x, glyph, hue, strong) => set(x, line, sheet, 1, hue, strong, 0, glyph));
        // Its number, in the margin.
        String(line + 1 + sheet * WALL.rows).padStart(4).split('').forEach((digit, k) => { if (digit !== ' ') set(k - 6, line, sheet, 1, INK, 0.3, 0, digit.charCodeAt(0) - 32); });
      }
      motes(put, 5000);
    },
    nice: put => {
      const rows = 46;
      for (let line = 0; line < rows; line++) {
        const lat = (line + 0.5) / rows * Math.PI - Math.PI / 2, all = Math.round(Math.cos(lat) * (small ? 78 : 118)), text = source.filter(one => one.trim().length > 50)[line * 2] || source[30];
        for (let q = 0; q < all; q++) { const a = q / all * TURN, code = text.trim().charCodeAt(q % text.trim().length) - 32; if (code > 0 && code < 95) put(Math.cos(lat) * Math.cos(a), Math.sin(lat), Math.cos(lat) * Math.sin(a), 2, 0, line, small ? 6.4 : 9, code); }
      }
      OPEN.nice.forEach((openly, k) => model(put, k + 1, openly));
      orbit(put, 1500, 0, 268, 172, 118, 0, 3, INK, 8, -TURN / 4, 31); orbit(put, 1000, 1, 158, 110, 100, 2.47, 2.9, LILAC, 3, 0.9, 17); orbit(put, 1300, 2, 322, 206, 138, 0.36, 2.7, SKY);
      for (let k = 1; k < 9; k++) for (let q = 0; q < many(150); q++) put((q + 0.5) / many(150), 1, k / 9, 3, 0, k, 2.8, k % 2 ? LILAC : SKY);
      // The project's files, on the inner orbit.
      for (let k = 0; k < 3; k++) {
        [[[-1, -1.3], [0.5, -1.3]], [[0.5, -1.3], [1, -0.8]], [[1, -0.8], [1, 1.3]], [[1, 1.3], [-1, 1.3]], [[-1, 1.3], [-1, -1.3]]].forEach(([p, q]) => row(p, q, many(34), (x, y) => put(x, y, 0, 1.4, 9 + k, 0.7, 2.8, 0)));
        [-0.55, 0, 0.55].forEach(y => row([-0.6, y], [0.55, y], many(16), (x, y1) => put(x, y1, 0, 1.4, 9 + k, 0.6, 2.6, 1)));
      }
      motes(put, 5200);
    },
    ways: put => {
      // Your computer.
      const D = 0.13;
      box(put, 0, [-1, -0.92, -D, 1, 0.36, -D * 0.4], 1700, 0.62, 3, 0);
      box(put, 0, [-0.9, -0.82, 0, 0.9, 0.26, 0], 1000, 0.4, 2.8, 0);
      [0.62, 0.9, 0.46, 0.74, 0.3].forEach((wide, k) => row([-0.78 + (k % 3) * 0.12, -0.64 + k * 0.17, 0], [-0.78 + (k % 3) * 0.12 + wide * 1.2, -0.64 + k * 0.17, 0], many(64), (x, y, z) => put(x, y, z, 1, 0, 0.95, 4, k === 0 ? 1 : k === 2 ? 1 + LILAC : 0)));
      const deck = (x, q) => [x * (1 + 0.1 * q), 0.42 + q * 0.3, -D + q * 1.1];
      [0, 1].forEach(q => row(deck(-1, q), deck(1, q), many(170), (x, y, z) => put(x, y, z, 1, 0, 0.7, 3.2, 0))); [-1, 1].forEach(x => row(deck(x, 0), deck(x, 1), many(110), (a, y, z) => put(a, y, z, 1, 0, 0.7, 3.2, 0)));
      for (let r = 0; r < 4; r++) for (let k = 0; k < 13; k++) row(deck(-0.88 + k * 0.145, 0.12 + r * 0.14), deck(-0.88 + k * 0.145 + 0.1, 0.12 + r * 0.14), many(9), (x, y, z) => put(x, y, z, 1, 0, 0.75, 3, 0));
      // Your key, lying across.
      const aslant = (x, y, z, strong, size) => put(x * 0.78 + y * 0.63, -x * 0.63 + y * 0.78, z, 1, 1, strong, size, 0);
      for (let q = 0; q < many(2300); q++) { const a = roll() * TURN, b = roll() * TURN; aslant(-0.6 + Math.cos(a) * (0.4 + 0.1 * Math.cos(b)), Math.sin(a) * (0.4 + 0.1 * Math.cos(b)), 0.1 * Math.sin(b), 0.6, 3.3); }
      for (let q = 0; q < many(1500); q++) { const a = q * 2.399963, x = mix(-0.12, 1.1, q / many(1500)); aslant(x, Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0.62, 3.2); }
      [[0.56, 0.34], [0.84, 0.44]].forEach(([x, long]) => { for (let q = 0; q < many(420); q++) { const side = Math.floor(roll() * 4), y = mix(0.07, long, roll()), c = roll() * 2 - 1; aslant(x + 0.08 + (side < 2 ? side * 2 - 1 : c) * 0.08, y, (side < 2 ? c : side * 2 - 5) * 0.07, 0.62, 3.2); } });
      // Any server.
      for (let k = 0; k < 4; k++) {
        const y = -0.86 + k * 0.45; box(put, 2, [-0.84, y, -0.5, 0.84, y + 0.36, 0.5], 900, 0.55, 3, 0);
        for (let q = 0; q < 5; q++) round(many(16), (x, y1) => put(-0.62 + q * 0.17 + x * 0.045, y + 0.18 + y1 * 0.045, 0.52, 1, 2, 1, 3.6, q < 2 ? 1 + MINT : 1));
        [0.1, 0.18, 0.26].forEach(d => row([0.22, y + d, 0.51], [0.7, y + d, 0.51], many(26), (x, y1, z) => put(x, y1, z, 1, 2, 0.6, 2.8, 0)));
      }
      // The cloud.
      const PUFFS = [[-0.56, 0.12, 0, 0.42], [-0.12, -0.24, 0, 0.56], [0.44, -0.04, 0.05, 0.46], [0.12, 0.18, 0.22, 0.42], [-0.2, 0.2, -0.2, 0.4]];
      PUFFS.forEach(([cx, cy, cz, r], k) => ball(many(1150), (x, y, z) => { const p = [cx + x * r, cy + y * r, cz + z * r]; if (p[1] > 0.4 || PUFFS.some(([a, b, c, s], n) => n !== k && Math.hypot(p[0] - a, p[1] - b, p[2] - c) < s * 0.97)) return; put(p[0], p[1], p[2], 1, 3, 0.52, 3.4, 0); }));
      round(many(420), (x, z) => put(x * 0.86, 0.4, z * 0.44, 1, 3, 0.55, 3.2, 0));
      // Your chat: the model's own weights, inside a ring.
      const cube = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => [x * 0.5, y * 0.5, z * 0.5])));
      cube.forEach((p, a) => { put(p[0], p[1], p[2], 1, 4, 1, 11, 1); cube.forEach((q, b) => { if (a < b) row(p, q, many(46), (x, y, z) => put(x, y, z, 1, 4, 0.36, 2.9, 0)); }); });
      [1.12, 1.22, 1.42].forEach((r, k) => round(many(360 - k * 60), (x, y) => put(x * r, y * r, 0, 1.4, 4, [0.75, 0.5, 0.26][k], 3.4 - k * 0.3, k ? 0 : 1)));
      for (let k = 0; k < 4; k++) for (let lane = 0; lane < 3; lane++) for (let q = 0; q < many(240); q++) put((q + 0.5) / many(240), 1 + (lane - 1) * 0.012, k * 0.23 + lane * 0.07, 3, k, 4, 3, [MINT, SKY, LILAC, WARM][k]);
      motes(put, 6000);
    },
    desk: put => {
      const R = 26, side = (n, each) => {
        // Once round a window with round corners, by how far along it is.
        for (let q = 0; q < n; q++) {
          const at = (q + 0.5) / n, way = at * 4, k = Math.floor(way), u = way - k;
          const [a, b] = [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]][k], [nx, ny] = [[0, -1], [1, 0], [0, 1], [-1, 0]][k];
          if (u < 0.88) { const v = u / 0.88; each(mix(a[0], b[0], v), mix(a[1], b[1], v), 0, nx, ny, at); }
          else { const t = (u - 0.88) / 0.12 * Math.PI / 2, c = Math.cos(t), s = Math.sin(t), [mx, my] = [[1, 0], [0, 1], [-1, 0], [0, -1]][k]; each(b[0], b[1], 1, nx * c + mx * s, ny * c + my * s, at); }
        }
      };
      [[12, 0.95, 2600], [15, 0.6, 2000], [24, 0.42, 1600], [26, 0.3, 1200]].forEach(([out, strong, n]) => side(many(n), (mx, my, _, nx, ny, at) => put(mx, my, out > 20 ? -10 : 0, 1, mx * (out - R) + nx * R, my * (out - R) + ny * R, strong, at)));
      // Five rows of keys, and the plate they sit in.
      const WIDE = [14, 14, 13, 12, 9];
      WIDE.forEach((n, r) => { for (let k = 0; k < n; k++) {
        const w = 1.76 / n, x0 = -0.88 + k * w + 0.012, x1 = x0 + w - 0.024, y0 = 0.07 + r * 0.125, y1 = y0 + 0.098, id = r * 20 + k;
        [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]].forEach(([p, q], e) => row(p, q, many(e % 2 ? 9 : 26), (x, y) => put(x, y, 0, 2, id, 0.5, 2.8, 0)));
        for (let q = 0; q < many(26); q++) put(mix(x0, x1, 0.1 + 0.8 * roll()), mix(y0, y1, 0.15 + 0.7 * roll()), 0, 2, id, 0.16, 3.2, 0);
      } });
      [[[-1, 0], [1, 0]], [[1, 0], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, 0]]].forEach(([p, q], e) => row(p, q, many(e % 2 ? 380 : 900), (x, y) => put(x, y, 0, 2, -1, 0.75, 3.2, 0)));
      [[[-0.26, 0.74], [0.26, 0.74]], [[0.26, 0.74], [0.26, 0.95]], [[0.26, 0.95], [-0.26, 0.95]], [[-0.26, 0.95], [-0.26, 0.74]]].forEach(([p, q], e) => row(p, q, many(e % 2 ? 90 : 260), (x, y) => put(x, y, 0, 2, -1, 0.5, 2.8, 0)));
      for (let q = 0; q < many(7000); q++) put(roll(), roll(), roll(), 3, 0, 0, 0, 0);
      motes(put, 6000);
    },
    ring: put => {
      ball(many(1500), (x, y, z) => put(x, y, z, 1, 0, 0.6, 3.4, 0));
      ball(many(420), (x, y, z) => put(x * 0.6, y * 0.6, z * 0.6, 1, 0, 0.6, 3.6, 1));
      [1.3, 1.46].forEach((r, k) => round(many(320), (x, y) => put(x * r, y * r, 0, 1.4, 0, k ? 0.3 : 0.75, 3.1, k ? 0 : 1)));
      // Each app stands in a ring of its own: sixteen beads, and a fine line.
      for (let k = 1; k < 18; k++) {
        round(16, (x, y, a) => put(x, y, 0, 1.4, k, 0.95, 6.5, Math.round(a / TURN * 16) % 4 ? 0 : 1));
        round(many(150), (x, y) => put(x, y, 0, 1.4, k, 0.34, 2.9, 0)); round(many(110), (x, y) => put(x * 1.3, y * 1.3, 0, 1.4, k, 0.2, 2.8, 0));
        for (let q = 0; q < many(90); q++) put((q + 0.5) / many(90), 1, k / 18, 3, 0, k, 2.6, SKY);
      }
      orbit(put, 2600, 2, 1, 1, 0.42, 0, 3, INK, 17, -TURN / 4, small ? 0.17 : 0.1); orbit(put, 1100, 1, 0.52, 0.5, 0.36, 0.5, 2.8, LILAC); orbit(put, 900, 0, 0.36, 0.42, 0.26, 2.4, 2.8, SKY); orbit(put, 2200, 1, 1.24, 1.26, 0.6, 0.1, 2.6, SKY);
      motes(put, 7000);
    },
    mark: put => {
      const deep = (x, y) => 0.62 * Math.sin(Math.atan2(y, x) * 3 + 0.6) + (roll() - 0.5) * 0.5, area = many(24000);
      for (let n = 0; n < area;) { const x = roll() * 200 - 100, y = roll() * 200 - 100; if (inMark(x, y)) { put(x / 100, y / 100, deep(x, y), 1, 0, 0.36, 3.8, 0); n++; } }
      const whole = MARK.flatMap(shape => shape.map((p, k) => [p, shape[(k + 1) % shape.length]])), length = whole.reduce((sum, [p, q]) => sum + Math.hypot(p[0] - q[0], p[1] - q[1]), 0);
      whole.forEach(([p, q]) => row(p, q, Math.round(many(13000) * Math.hypot(p[0] - q[0], p[1] - q[1]) / length), (x, y) => put(x / 100, y / 100, deep(x, y), 1, 0, 0.95, 3.6, 0)));
      motes(put, 9000);
    },
  };
  // Which way of telling each picture uses.
  const TELLS = { gate: 'net', wall: 'wall', nice: 'net', ways: 'net', desk: 'desk', ring: 'net', world: 'world', tide: 'tide', mark: 'mark', embers: 'embers' };
  const made = {}, nothing = () => made.none || (made.none = upload(new Float32Array(COUNT * 8)));
  const lightsOf = scene => made[scene] || (made[scene] = build[scene] ? upload(sow(build[scene])) : nothing());
  let numbers;

  // The letters, drawn once: the typeface the page sets its code in.
  const texture = (image, smooth) => {
    const one = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, one);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(way => gl.texParameteri(gl.TEXTURE_2D, way, gl.CLAMP_TO_EDGE));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
    return one;
  };
  let type = null;
  const cast = () => {
    const sheet = document.createElement('canvas'); sheet.width = 1024; sheet.height = 512;
    const ink = sheet.getContext('2d'); ink.fillStyle = '#fff'; ink.font = '600 46px "Geist Mono", ui-monospace, Menlo, monospace'; ink.textAlign = 'center'; ink.textBaseline = 'middle';
    for (let n = 1; n < 95; n++) ink.fillText(String.fromCharCode(32 + n), (n % 16) * 64 + 32, Math.floor(n / 16) * 64 + 34);
    if (type) gl.deleteTexture(type); type = texture(sheet, true);
  };
  // The apps' own logos, from the sheet their names use.
  let logos = null; const sheet = new Image();
  sheet.onload = () => { const drawn = document.createElement('canvas'); drawn.width = 17 * 96; drawn.height = 96; drawn.getContext('2d').drawImage(sheet, 0, 0, 17 * 96, 96); logos = texture(drawn, false); };

  // 3. Where everything on the page is

  // The rows stand still for a while as the page scrolls past them, so
  // everything is measured where it lies on the page, and where it stands on
  // the screen follows from how far the page has scrolled.
  const sky = document.createElement('div'), rule = document.createElement('i');
  sky.className = 'sky-hold'; rule.className = 'sky-rule'; sky.append(canvas, rule);
  let width = 1, height = 1, full = 1, page = 1, least = 1, ratio = 1, eye = 1, end = 0, stacked = false;
  const HEAD_ROOM = 64;
  // What each picture's lights keep clear of.
  const QUIET = { gate: ['h1', '.lead', '.actions'], wall: ['.feature-copy'], nice: ['.feature-copy', '.log', '.map-key'], ways: ['.feature-copy'], desk: ['.feature-copy', '.term'], ring: ['.feature-copy'], world: ['.feature-copy', '.themes-stage'], tide: ['h2', '.plans'], mark: ['h2', '.timeline', '.actions'], embers: ['.foot-cols', '.foot-base'] };
  const FRAMED = { '.themes-stage': 40 };

  // A row's parts stand in the middle of the screen, or one under the other
  // where the page is one column wide. Where that is too much for one screen
  // the words go by first and what they are about stands alone, and what is
  // too tall even for that goes by as well.
  function stand(stop) {
    const row = stop.el, set = (el, name, value) => el.style.setProperty(name, `${Math.round(value)}px`);
    stop.stay = 0; if (!row.classList.contains('feature')) return;
    const [words, thing] = row.children, pile = stacked || row.id === 'nice', said = words.offsetHeight, gap = pile ? Math.min(34, page * 0.03) : 0;
    const map = stacked && thing.querySelector('.graph-map'), more = map ? thing.offsetHeight - map.offsetHeight : 0;
    let top = HEAD_ROOM + Math.max(8, page * (stacked ? 0.025 : 0.055)), fits = true, halts = false;
    if (map || pile && thing.matches('.pic, .themes-stage')) {
      const room = page - top - said - gap - more - page * 0.035, alone = page - HEAD_ROOM - more - 20; fits = room > (map ? 300 : 170);
      set(map || thing, '--room', map ? (fits ? room : alone > 230 ? alone : 9999) : Math.max(170, Math.min(room, width * 1.25, page * 0.62)));
    }
    const tall = thing.offsetHeight, spare = page - top - said - gap - tall;
    if (pile) { fits = fits && spare > -4; top += Math.max(0, spare * (stacked || page > width ? 0.35 : 0.2)); } else fits = Math.max(said, tall) < page - HEAD_ROOM;
    halts = !fits && stacked && thing.matches('.graph, .term') && HEAD_ROOM + tall + 12 < page;
    [words, thing].forEach((part, n) => {
      const high = n ? tall : said, rest = halts ? HEAD_ROOM + (page - HEAD_ROOM - tall) * 0.4 : pile ? (n ? top + said + gap : top) : HEAD_ROOM / 2 + (page - high) / 2;
      set(part, '--rest', rest); set(part, '--under', page - rest - high); if (n) set(row, '--tall', page - rest);
    });
    row.classList.toggle('halts', halts); row.classList.toggle('flows', !fits && !halts);
    if (fits) stop.stay = row.offsetHeight - page; else if (halts) stop.stay = parseFloat(getComputedStyle(row).gridTemplateRows.split(' ').pop()) - parseFloat(row.style.getPropertyValue('--tall'));
  }
  // The part of a row that an element stands still in, if it does.
  const standing = (stop, el) => stop.stay && [...stop.el.children].find(part => part.contains(el) && getComputedStyle(part).position === 'sticky');
  function measure() {
    const was = width; width = canvas.clientWidth; full = canvas.clientHeight; height = full - (parseFloat(getComputedStyle(canvas).getPropertyValue('--below')) || 0); eye = height * 1.5;
    // In a new tab Safari sometimes goes on taking the whole screen for the
    // page, its own bars included. Then the least that stood open at this
    // width is right.
    least = width === was ? Math.min(least, root.clientHeight) : root.clientHeight; page = rule.clientHeight; if (page > root.clientHeight + 8) page = least;
    stacked = window.matchMedia('(max-width: 900px)').matches;
    // Sharp, but never more dots than a large screen can fill in time.
    ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(7e6 / (width * full)));
    const w = Math.round(width * ratio), h = Math.round(full * ratio); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    stops.forEach(stand);
    const down = window.scrollY; end = Math.max(1, root.scrollHeight - window.innerHeight);
    stops.forEach(stop => {
      stop.top = stop.el.getBoundingClientRect().top + down; stop.high = stop.el.offsetHeight; stop.from = stop.top + (stop.stay ? stop.high - page - stop.stay : 0);
      const lies = (el, less = 0) => {
        const r = el.getBoundingClientRect(), part = standing(stop, el);
        const top = part ? stop.from + parseFloat(part.style.getPropertyValue('--rest')) + r.top - part.getBoundingClientRect().top : r.top + down;
        return { x: r.left + r.width / 2, y: top + r.height / 2, w: r.width / 2 - less, h: r.height / 2 - less, from: stop.from, stay: part ? stop.stay : 0 };
      };
      stop.at = lies(stop.spot); stop.quiet = QUIET[stop.scene].flatMap(name => [...stop.el.querySelectorAll(name)].slice(0, 1).map(el => ({ ...lies(el, FRAMED[name] || 0), sharp: name === '.term' })));
    });
    // From where to where on the page each picture stands whole.
    stops.forEach((stop, n) => {
      const { scene, top, high, at } = stop, before = stops[n - 1];
      const [arrive, release] = scene === 'gate' ? [0, page * 0.06] : stop.stay ? [stop.from, stop.from + stop.stay] : scene === 'tide' ? [top, top + Math.max(page * 0.1, high - page * 1.2)] : scene === 'mark' ? [top - page * 0.02, top + page * 0.2] : scene === 'embers' ? [end, end] : [at.y - page * 0.7, at.y - page * 0.24];
      stop.arrive = before ? Math.max(arrive, before.release + page * 0.2) : arrive; stop.release = Math.max(stop.arrive, release);
    });
    const last = stops[stops.length - 1], before = stops[stops.length - 2];
    last.arrive = last.release = end; before.release = Math.min(before.release, end - page * 0.3); before.arrive = Math.min(before.arrive, before.release);
  }
  // Where something that lies on the page is on the screen, from its middle.
  const seen = (at, down) => ({ x: at.x - width / 2, y: at.y - down + Math.max(0, Math.min(at.stay, down - at.from)) - height / 2, w: at.w, h: at.h });
  const onScreen = p => { const near = eye / Math.max(eye - p[2], eye * 0.05); return [width / 2 + p[0] * near - 34 * leanX * (near - 1), height / 2 + p[1] * near - 22 * leanY * (near - 1), near]; };

  // 4. What moves

  let sparks = [], pools = [], tiles = [];
  const spark = (p, size, tint, strong) => sparks.push(p[0], p[1], p[2], size, tint[0], tint[1], tint[2], strong);
  const CORNER = [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]];
  const flat = (list, p, size, tint, last) => CORNER.forEach(uv => list.push(p[0], p[1], p[2], size, tint[0], tint[1], tint[2], last, uv[0], uv[1]));
  const pool = (p, size, tint, strong, squash = 1) => { if (strong > 0.004) flat(pools, p, size, tint.map(v => v * strong), squash); };
  const bend = ([P, C, Q], q) => [0, 1, 2].map(n => (1 - q) * (1 - q) * P[n] + 2 * (1 - q) * q * C[n] + q * q * Q[n]);
  const gapOf = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
  const nodeAt = (o, k) => [o.node[k * 4], o.node[k * 4 + 1], o.node[k * 4 + 2]];
  // The way between two things, the same one the lights on it were given.
  const way = (o, a, b, bow = 1) => {
    const P = nodeAt(o, a), Q = nodeAt(o, b), mid = P.map((v, n) => (v + Q[n]) / 2 - o.hub[n]), far = Math.hypot(...mid) + 0.001, want = (gapOf(P, o.hub) + gapOf(Q, o.hub)) / 2 * bow;
    return [P, mid.map((v, n) => o.hub[n] + v / far * (2 * want - far)), Q];
  };
  // Work on its way: a head of light with a tail. `q` runs a little past 1
  // while the tail comes in.
  const comet = (path, q, tint, size, strong) => {
    for (let k = 0; k < 14; k++) {
      const on = q - k * 0.024; if (on < 0 || on > 1) continue; const p = bend(path, on < 0.5 ? 2 * on * on : 1 - Math.pow(2 - 2 * on, 2) / 2);
      if (!k) { spark(p, size * 2.6, tint, 0.85 * strong); spark(p, size, TINTS[INK], strong); pool(p, size * 3.4, tint, 0.24 * strong); } else spark(p, size * (0.85 - k * 0.045), tint, 0.75 * (1 - k / 14) * strong);
    }
  };
  // A ring that opens where something arrived.
  const ripple = (p, size, tint, q, strong) => { if (q > 0 && q < 1) for (let k = 0; k < 44; k++) { const a = k / 44 * TURN, r = size * (1 + 1.7 * (1 - Math.pow(1 - q, 3))); spark([p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r, p[2]], 4.4, tint, 0.8 * (1 - q) * strong); } };

  const fresh = () => ({ seat: [0, 0, 0, 0], node: new Float32Array(72), heat: new Float32Array(72), hub: [0, 0, 0, 0], more: [0, 0, 0, 0], wall: [0, 0, 1, 1], read: [0, 0, 0, 1], shade: [1, 1, 1, 1], slab: [1, 1, 1, 1], kind: 0, lead: [0, 0, 0] });
  const put = (o, k, x, y, z, r, hot = 0, tint = 0, turn = 0, tip = 0) => { o.node.set([x, y, z, r], k * 4); o.heat.set([hot, tint, turn, tip], k * 4); };
  const ease = (from, to, gap, pace) => from + (to - from) * (1 - Math.exp(-gap / pace));

  // The names of the four places, which their lights carry.
  const tags = ['Your computer', 'Your keys', 'Any server', 'Hosted'].map(name => { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = name; return tag; });
  const graph = document.querySelector('[data-graph]'), models = [...graph.querySelectorAll('[data-node]')], core = graph.querySelector('.core-name');
  const term = document.querySelector('.term'), passed = term.querySelector('.t-ok'), stage = document.querySelector('[data-themes]'), apps = [...document.querySelectorAll('[data-apps]')];
  const picks = [...document.querySelectorAll('[data-theme-pick]')];
  const TINT_OF = [MINT, SKY, LILAC, WARM];

  // Each picture's own business: where its things stand, what its light is
  // doing, and where the light that leads is while you are here. `live` is
  // how much of the picture is there.
  const hits = new Float32Array(18), posts = [];
  let posted = 0, pump = 0, puffs = 0;
  const reader = { line: 1, letter: 0, at: 1, wait: 0 }, themed = { was: 0, is: 0, since: -1e9, turn: 0 }, named = { app: -1 };
  const SCENES = {
    gate(o, stop, down, now, gap, live) {
      const words = stop.quiet, box = seen(stop.at, 0), u = Math.max(0.5, Math.min(1.2, width / 1200)), through = clamp(down / page), tight = width < 620;
      const under = words[words.length - 1], foot = under.y + under.h - height / 2, floor = page - height / 2;
      // Round the headline where there is room, and under it on a phone.
      const crown = tight ? foot + 74 : HEAD_ROOM + 88 * u - height / 2, sole = tight ? floor - 60 : page > width ? mix(foot, floor, 0.9) : Math.min(floor - 74 * u, foot + 120 * u), mid = tight ? (crown + sole) / 2 : box.y, wide = tight ? width * 0.385 : Math.min(width * 0.415, 680), r = (tight ? 17 : 31 * u);
      o.hub = [0, mid - 10, 0, 0];
      for (let k = 0; k < 9; k++) {
        hits[k] *= Math.exp(-gap / 520);
        const a = (214 - k * 31) * Math.PI / 180, c = Math.cos(a), n = Math.sin(a), z = (Math.pow(Math.abs(k - 4) / 4, 1.25) * 560 - 430) * u, even = (eye - z) / eye;
        const x = Math.sign(c) * Math.pow(Math.abs(c), 0.77) * wide, y = mid - Math.sign(n) * Math.pow(Math.abs(n), 0.77) * (n > 0 ? mid - crown : sole - mid);
        // As the page scrolls you go through it.
        put(o, k, x * even, (y - down * 0.2) * even, z + through * eye * 0.95, r * (tight ? 1 : 1.05), hits[k], OPEN.gate[k] ? SKY : LILAC, now * 0.0004 + k * 1.7, 0.35);
        pool(nodeAt(o, k), r * (3.2 + 1.6 * hits[k]), TINTS[OPEN.gate[k] ? SKY : LILAC], (0.2 + 0.34 * hits[k]) * live * (1 - through));
        if (LOCAL[k]) pool([o.node[k * 4], o.node[k * 4 + 1] + r * 1.62, o.node[k * 4 + 2]], r * 2.6, TINTS[MINT], 0.2 * live * (1 - through), 0.3);
      }
      o.more = [Math.max(foot + 60, floor * 0.7), (small ? 23 : 52) * 16.4, now * 0.000018 + down * 0.00035, 0];
      // Light passes between them, and each one it reaches lights up.
      if (now - posted > 760 && live > 0.5) { posted = now; const link = LINKS[Math.floor(Math.random() * LINKS.length)]; posts.push({ link, back: Math.random() < 0.5, since: now }); }
      for (let n = posts.length - 1; n >= 0; n--) {
        const { link: [a, b, bow], back, since } = posts[n], path = way(o, a, b, bow), q = (now - since) / 1500, to = back ? a : b;
        comet(back ? path.reverse() : path, q, TINTS[LOCAL[back ? b : a] ? MINT : OPEN.gate[back ? b : a] ? SKY : LILAC], 9 * Math.max(0.7, u), live * (1 - through)); if (q >= 1 && !posts[n].in) { posts[n].in = true; hits[to] = 1; } if (q > 1.4) posts.splice(n, 1);
      }
      // The light that leads goes from model to model, over the top and back.
      const run = now / 1500 % 16, k = Math.floor(run), from = k < 8 ? k : 16 - k, to = k < 8 ? k + 1 : 15 - k, q = ramp(run - k, 0.12, 0.9); if (q > 0.96) hits[to] = Math.max(hits[to], 0.85);
      const p = bend(way(o, from, to, 1.05), q); return [p[0], p[1], p[2] + 24];
    },
    wall(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), step = stacked ? Math.max(7.4, Math.min(10, width / 48)) : Math.max(10, Math.min(14.5, box.w / 27)), yaw = stacked ? 0.16 : 0.3, tip = -0.06;
      o.seat = [box.x - box.w * (stacked ? 0.97 : 0.86), box.y - box.h * (stacked ? 0.1 : 0.12), 0, 0]; o.wall = [yaw, tip, step, step * 1.86];
      // It reads a line at the pace you would, then goes on to the next.
      if (live < 0.1) Object.assign(reader, { line: 1, letter: 0, at: 1, wait: 0 });
      const line = source[reader.line] || '', long = Math.min(line.length, WALL.wide), first = line.length - line.trimStart().length;
      if (live > 0.6) { if (reader.letter < long) reader.letter = Math.max(first, reader.letter + gap * 0.034); else if ((reader.wait += gap) > (long ? 260 : 40)) { reader.line = (reader.line + 1) % WALL.rows; reader.letter = 0; reader.wait = 0; } }
      reader.at = Math.abs(reader.line - reader.at) > 3 ? reader.line : ease(reader.at, reader.line, gap, 130);
      o.read = [reader.at, 0, reader.letter, WALL.rows]; o.shade = [WALL.wide * (stacked ? 1.4 : 1), box.h * (stacked ? 1.25 : 2) / (step * 1.86), step * 2.32, 0];
      const x = (reader.letter + 0.4) * step, z = 58, c = Math.cos(yaw), n = Math.sin(yaw), z1 = z * Math.cos(tip); return [o.seat[0] + x * c - z1 * n, o.seat[1] + step * 0.95, x * n + z1 * c];
    },
    nice(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), u = Math.max(0.05, Math.min(box.w / 350, box.h / 260)), map = graph.light || { heat: {}, on: {}, packets: [], beat: -1e9 }, beat = wave(now - map.beat, 150, 420), turn = now * 0.000026, R = 62 * u;
      o.seat = [box.x, box.y, u, 1]; o.hub = [box.x, box.y, 0, 0];
      put(o, 0, box.x, box.y, 0, R * 1.32, beat, 0, now * 0.0001);
      models.forEach((el, n) => {
        const id = el.dataset.node, a = n * TURN / 8 - Math.PI / 2 + turn, hot = map.heat[id] = ease(map.heat[id] || 0, map.on[id] ? 1 : 0, gap, 170), local = el.classList.contains('local'), tint = local ? MINT : n % 2 ? SKY : LILAC;
        put(o, n + 1, box.x + Math.cos(a) * 268 * u, box.y + Math.sin(a) * 172 * u, (Math.sin(a) * 118 + 62 * hot) * u, 19 * u * (1 + 0.25 * hot), hot, tint, now * 0.0006 + n, 0.4);
        const p = nodeAt(o, n + 1); pool(p, (56 + 46 * hot) * u, TINTS[tint], (0.3 + 0.4 * hot) * live);
        // Its name goes with it, on the outside: above it over the top, below it elsewhere. Beside a small map there is room for it too.
        const [x, y, near] = onScreen(p), over = Math.sin(a) < -0.55, half = el.offsetWidth / 2 + 3, left = box.x - box.w + width / 2, high = box.y - box.h + height / 2;
        const c = Math.cos(a), reach = stacked ? Math.max(0, left - 10) : Math.max(10, Math.min(240 - box.w, left - 24)), lx = Math.max(half - reach, Math.min(box.w * 2 - half + reach, x - left + c * half * (0.55 + 0.9 * (1 - Math.abs(c))))), ly = y - high + (over ? -1 : 1) * (27 * u + 12 + 10 * clamp((Math.abs(Math.sin(a)) - 0.8) / 0.18)) * near;
        el.style.transform = `translate(${lx.toFixed(1)}px,${ly.toFixed(1)}px) translate(-50%,-50%) scale(${Math.max(0.9, Math.min(1.12, near)).toFixed(3)})`; el.style.opacity = ((0.72 + 0.28 * (Math.sin(a) * 0.5 + 0.5)) * live).toFixed(2);
      });
      core.style.opacity = live.toFixed(2);
      for (let k = 0; k < 3; k++) { const a = k * TURN / 3 + 0.9 - now * 0.000062; put(o, 9 + k, box.x + Math.cos(a) * 158 * u, box.y + Math.sin(a) * 110 * u, (Math.cos(a) * 62 - Math.sin(a) * 78) * u, 10 * u, beat, WARM); pool(nodeAt(o, 9 + k), (26 + 20 * beat) * u, TINTS[WARM], (0.24 + 0.3 * beat) * live); }
      pool([box.x, box.y, 0], (330 + 60 * beat) * u, TINTS[LILAC], (0.2 + 0.12 * beat) * live);
      // The same conversation the page writes beside it.
      let lead = null; o.touch = [];
      map.packets = map.packets.filter(one => now - one.start < one.dur * 1.6);
      map.packets.forEach(one => {
        const id = one.to || one.from, n = models.findIndex(el => el.dataset.node === id) + 1, path = way(o, 0, n), q = (now - one.start) / one.dur, P = nodeAt(o, n), long = gapOf(P, o.hub), edge = P.map((v, k) => o.hub[k] + (v - o.hub[k]) / long * R * 1.1), mid = P.map((v, k) => (v + edge[k]) / 2);
        const line = [edge, [mid[0] - (P[1] - box.y) * 0.16, mid[1] + (P[0] - box.x) * 0.16, mid[2] + 60 * u], P]; if (one.from) line.reverse();
        comet(line, q, TINTS[LILAC], 13 * u + 3, live); if (q < 1.1) lead = bend(line, ramp(q, 0, 1));
        o.touch.push((P[0] - box.x) / long, (P[1] - box.y) / long, live * wave(now - one.start - (one.to ? 0 : one.dur * 0.86), 90, 460), 0);
      });
      ripple([box.x, box.y, 0], R * 1.1, TINTS[LILAC], (now - map.beat) / 1300, live);
      o.core = [box.x, box.y, 0, R, live, beat];
      const a = now * 0.0007; return lead || [box.x + Math.cos(a) * 205 * u, box.y + Math.sin(a) * 126 * u, Math.sin(a) * 96 * u];
    },
    ways(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), wide = stacked ? box.w * 0.68 : Math.min(box.w * 0.82, 360), high = stacked ? box.h * 0.6 : Math.min(page * 0.27, 250), r = Math.min(wide * 0.34, high * 0.42, 86), turn = now / 5600 % 1 * 4, busy = Math.floor(turn), q = turn - busy;
      o.hub = [box.x, box.y, 0, 0];
      for (let k = 0; k < 4; k++) {
        const hot = k === busy ? ramp(q, 0.26, 0.4) * ramp(q, 1, 0.8) : 0, side = k % 2 ? 1 : -1, level = k < 2 ? -1 : 1, z = 40 * hot - 20;
        put(o, k, box.x + side * wide, box.y + level * high - r * 0.12, z, r * [0.95, 0.92, 0.92, 1.02][k], hot, TINT_OF[k], Math.sin(now * 0.0005 + k * 2) * 0.3 - side * [0.42, 0.2, 0.42, 0.2][k], [-0.42, 0.12, -0.3, -0.2][k]);
        pool(nodeAt(o, k), r * (2.6 + 0.9 * hot), TINTS[TINT_OF[k]], (0.2 + 0.24 * hot) * live);
        const [x, y] = onScreen([o.node[k * 4], o.node[k * 4 + 1] + r * [1.3, 1.2, 1.24, 1][k] + 12, z]);
        tags[k].style.transform = `translate(${(x - (box.x - box.w + width / 2)).toFixed(1)}px,${(y - (box.y - box.h + height / 2)).toFixed(1)}px) translate(-50%,-50%)`; tags[k].style.opacity = ((0.72 + 0.28 * hot) * live).toFixed(2);
      }
      const asked = ramp(q, 0.02, 0.3), back = ramp(q, 0.46, 0.8), glad = wave((q - 0.8) * 1400, 90, 260);
      put(o, 4, box.x, box.y, 0, r * 0.66, glad, LILAC, now * 0.0005, 0.5); pool(o.hub, r * (3.6 + glad), TINTS[glad > 0.05 ? TINT_OF[busy] : LILAC], (0.26 + 0.3 * glad) * live);
      const path = way(o, 4, busy); if (q > 0.44) for (let k = 0; k < 3; k++) comet([...path].reverse(), (q - 0.46 - k * 0.07) / 0.3, TINTS[TINT_OF[busy]], 9, live);
      ripple(nodeAt(o, busy), r * 1.1, TINTS[TINT_OF[busy]], (q - 0.28) / 0.3, live);
      return bend(path, asked * (1 - back)).map((v, n) => v + (n === 2 ? 20 : 0));
    },
    desk(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), move = passed.getAnimations && passed.getAnimations()[0], ms = move && term.classList.contains('is-in') ? move.currentTime || 0 : 0;
      const typing = ms > 60 && ms < 900 || ms > 2150 && ms < 2800 ? 1 : ms > 2900 && ms < 4600 ? 0.16 : 0.05, done = ramp(ms, 4700, 5000);
      o.seat = [box.x, box.y, 0, 0]; o.slab = [box.w, box.h, stacked ? 190 : 320, 34]; o.more = [typing, ease(o.more[1], done, gap, 160), 0, 0];
      const lit = TINTS[LILAC].map((v, n) => mix(v, TINTS[MINT][n], o.more[1]));
      pool([box.x, box.y, -60], box.w * 1.9, lit, (0.11 + 0.09 * o.more[1]) * live, 0.75); pool([box.x, box.y + box.h + 60, 90], box.w * 1.1, TINTS[SKY], 0.2 * live, 0.22);
      // Round the edge of the screen, at the same pace as the light in it.
      const run = (now / 1000 * 0.09 % 1) * 4, k = Math.floor(run), q = run - k, [a, b] = [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]][k];
      return [box.x + mix(a[0], b[0], q) * (box.w + 12), box.y + mix(a[1], b[1], q) * (box.h + 12), 10];
    },
    ring(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), wide = stacked ? box.w * 0.84 : Math.min(box.w * 0.94, 470), high = stacked ? box.h * 0.7 : Math.min(wide * 0.62, page * 0.31), turn = now / 2300, n = Math.floor(turn), q = turn - n, busy = 1 + n * 5 % 17, size = stacked ? 13 : 21, spin = now * 0.00002;
      o.seat = [box.x, box.y, wide, high / wide]; o.hub = [box.x, box.y, 0, 0]; const glad = wave((q - 0.86) * 2300, 90, 300);
      put(o, 0, box.x, box.y, 0, wide * 0.13, glad, LILAC, now * 0.0004, 0.4); pool(o.hub, wide * (0.5 + 0.12 * glad), TINTS[LILAC], (0.26 + 0.3 * glad) * live);
      for (let k = 1; k < 18; k++) {
        const a = (k - 1) / 17 * TURN - Math.PI / 2 + spin, hot = k === busy ? ramp(q, 0.2, 0.34) * ramp(q, 0.98, 0.84) : 0, deep = Math.sin(a), out = 1 - 0.1 * hot, tint = [SKY, LILAC, ROSE, MINT, WARM][k % 5];
        // The one at work comes forward.
        put(o, k, box.x + Math.cos(a) * wide * out, box.y + deep * high * out, deep * wide * 0.42 + hot * 130, size * 1.62, hot, tint); const p = nodeAt(o, k);
        pool(p, size * (3 + 1.6 * hot), TINTS[tint], (0.14 + 0.5 * hot) * live); if (logos) flat(tiles, [p[0], p[1], p[2] + 1], size, [k - 1, live * (0.62 + 0.38 * Math.max(hot, 0.5 + 0.5 * deep)), 0], 0);
      }
      // Its name lights in the list beside it.
      const app = live > 0.6 && q > 0.2 && q < 0.95 ? busy - 1 : -1; if (app !== named.app) { apps.forEach(list => { if (list.children[named.app]) list.children[named.app].classList.remove('at-work'); if (list.children[app]) list.children[app].classList.add('at-work'); }); named.app = app; }
      const path = way(o, 0, busy); ripple(nodeAt(o, busy), size * 1.7, TINTS[INK], (q - 0.3) / 0.3, live); if (q > 0.5) comet([...path].reverse(), (q - 0.52) / 0.32, TINTS[[SKY, LILAC, ROSE, MINT, WARM][busy % 5]], 9, live);
      return bend(path, ramp(q, 0.02, 0.34) * (1 - ramp(q, 0.5, 0.86)) * 0.8).map((v, k) => v + (k === 2 ? 26 : 0));
    },
    world(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), a = now * 0.0006; o.seat = [box.x, box.y, 0, 0]; o.kind = themed.is;
      return [box.x + Math.cos(a) * box.w * 1.12, box.y + Math.sin(a) * box.w * 0.9, Math.sin(a * 0.7) * 160];
    },
    tide(o, stop, down, now) {
      const x = Math.sin(now * 0.00021) * width * 0.36, y = page * (stacked || page < 560 ? 0.42 : 0.3) - (height - page) / 2;
      // The water starts a little under the prices, so on a tall screen it tilts toward you.
      const shore = stop.at.y + stop.at.h - stop.arrive + 56 - height / 2, tilt = Math.max(0, Math.min(0.5, (y - shore * (1 + 1400 / eye)) / 1400));
      o.seat = [0, y, tilt, 0]; o.more = [x, 1, 0, 0]; const z = 30 - 1100 * tilt; return [x, y + z * tilt - (stacked ? 24 : 58) - Math.sin(now * 0.0011) * 9, z];
    },
    mark(o, stop, down, now, gap, live) {
      const box = seen(stop.at, down), high = Math.min(page * 0.4, 380), a = now * 0.00045, from = 1 - ramp(down, stop.arrive - page * 0.62, stop.arrive + page * 0.03), past = ramp(down, stop.release, stop.release + page * 0.5);
      o.seat = [box.x, box.y - box.h - high * 0.58, high * 0.5, 0]; o.more = [2.3 * from * from - 0.9 * past + leanX * 0.34 + Math.sin(now * 0.0004) * 0.035, leanY * 0.2 + 0.5 * from, 0, 0];
      pool([o.seat[0], o.seat[1], -40], high * 0.95, TINTS[LILAC], 0.26 * live);
      // It goes along the mark's own edge.
      const shape = MARK[0], run = a % 1 * shape.length, k = Math.floor(run), [x0, y0] = shape[k], [x1, y1] = shape[(k + 1) % shape.length]; return [o.seat[0] + mix(x0, x1, run - k) / 100 * o.seat[2], o.seat[1] + mix(y0, y1, run - k) / 100 * o.seat[2], 0];
    },
    embers(o, stop, down, now, gap, live) {
      // An iPhone shows a dark strip under the end of the page, so there the coals lie a little higher and go dark toward it.
      const y = root.scrollHeight - Math.max(down, end) + Math.max(0, down - end) - height / 2 - (full > height ? 40 : 0); o.seat = [0, Math.min(y, height / 2 + 200), 0, 0];
      pool([0, o.seat[1] + 40, 0], Math.min(width * 0.62, 700) * (1 + 0.16 * pump), [1, 0.46, 0.24], (0.3 + 0.5 * pump) * live, 0.4);
      return [Math.sin(now * 0.0007) * 26, o.seat[1] - 30 - 12 * Math.sin(now * 0.0013) - pump * 60, 30];
    },
  };

  // 5. The flight itself

  const sides = {}, sideOf = scene => sides[scene] || (sides[scene] = fresh());
  let at = -1, last = 0, age = 0, veil = 1, born = -1, frame = 0, still = 0, scrolled = -1;
  let leanX = 0, leanY = 0, aimX = 0, aimY = 0;
  const lamp = { x: 0, y: 0, on: 0, want: 0 }, trail = [], struck = [], early = [];
  let told = {}, dot = null, flow = null;
  const light = { p: null };

  // Which two pictures the page is between, and how far on.
  function travel(down, gap) {
    if (at < 0 || Math.abs(down - at) > page * 1.3) { if (at >= 0) { veil = 0; light.p = null; } at = down; }
    at = ease(at, down, gap, 90); if (Math.abs(down - at) < 0.1) at = down;
    let k = stops.length - 1; while (k > 0 && at < stops[k].arrive) k--;
    const here = stops[k], next = stops[k + 1];
    if (next && at > here.release) return [k, k + 1, clamp((at - here.release) / Math.max(1, next.arrive - here.release))];
    // Standing at a picture. The next one's program is first used here, while nothing moves.
    const late = at > (here.arrive + here.release) / 2; return next && (late || !k) ? [k, k + 1, 0] : [k - 1, k, 1];
  }

  // Where the pictures come too slowly, three of them are timed to their last
  // light. If it's the lights that take long, half of them stay away, and then
  // half of those. If not, they all stay: a phone that saves its battery draws
  // thirty pictures a second, however few lights there are. Once, when there
  // is time for them again, the last to leave come back.
  let level = 0, shown = 1, slow = 0, quick = 0, pace = 16, spare = true, timed = [];
  function ration(gap) {
    // The wait for a timed picture doesn't count in the pace it is compared with.
    if (!timed.length) pace = ease(pace, Math.min(gap, 250), gap, 500);
    if (gap > 27) { slow = Math.min(slow + 1, 60); quick = 0; } else { if (slow > 0) slow = Math.max(0, slow - 0.34); quick++; }
    if (timed.length > 2) { if (Math.min(...timed) > pace * 0.45) { level++; slow = 0; } else slow = -300; timed = []; }
    else if (level && spare && quick > 900) { level--; spare = false; }
    shown = ease(shown, LEVELS[level], gap, 400);
  }

  // The rule that leads the lights: from where the light was, past you, to where it is going.
  const swing = (k, P, Q) => { const side = k % 2 ? 1 : -1; return [(P[0] + Q[0]) / 2 + side * width * 0.3, (P[1] + Q[1]) / 2 - height * 0.04, eye * 0.34]; };

  function draw(now, gap) {
    const down = window.scrollY, tick = now / 1000; let [a, b, t] = travel(down, gap);
    age += gap; veil = ease(veil, 1, gap, 260); leanX = ease(leanX, aimX, gap, 300); leanY = ease(leanY, aimY, gap, 300); lamp.on = ease(lamp.on, lamp.want, gap, 200);
    // The page opens on the forge: its sparks fly up and become the gate.
    let from = stops[a].scene, to = stops[b].scene, pair = `${from}>${to}`, A = stops[a], B = stops[b];
    if (born < 0) born = !a && !t ? now : 0;
    const opening = born ? (now - born) / 2600 : 1;
    if (opening < 1 && !a && t < 0.02) { from = 'embers'; to = 'gate'; A = stops[stops.length - 1]; B = stops[0]; t = ramp(opening, 0.06, 1); } else if (opening < 1) born = 0;
    // Scrolling on while the themes stand there brings the next one. A new theme changes the whole
    // page if you are there to see it, and waits for you if you are not.
    const world = stops.find(stop => stop.scene === 'world'), on = world.stay ? clamp((down - world.from) / world.stay) * picks.length : 0, stands = B.scene === 'world' && t > 0.985 || A.scene === 'world' && t < 0.015;
    if (Math.abs(on - themed.turn - 0.5) > 0.58) { const turn = Math.min(picks.length - 1, Math.floor(on)); if (stands && turn !== themed.turn && stage.step) stage.step(turn > themed.turn ? 1 : -1); themed.turn = turn; }
    const want = Math.max(0, picks.findIndex(chip => chip.getAttribute('aria-pressed') === 'true'));
    if (themed.is !== want && now - themed.since > 1250) { if (stands) Object.assign(themed, { was: themed.is, is: want, since: now }); else if (A.scene !== 'world' && (B.scene !== 'world' || t < 0.05)) themed.is = themed.was = want; }
    const change = stands ? clamp((now - themed.since) / 1200) : 1;

    sparks = []; pools = []; tiles = [];
    const one = sideOf(from), two = sideOf(to), here = [1 - ramp(t, 0, 0.42), ramp(t, 0.6, 0.98)];
    [[one, A, here[0]], [two, B, here[1]]].forEach(([side, stop, live], n) => {
      side.core = null; const lead = SCENES[stop.scene](side, stop, down, now, gap, live * veil);
      // The light has a little weight, so it never jumps from one errand to the next.
      const seat = [side.seat[0] || side.hub[0], side.seat[1] || side.hub[1], 0], near = lead.map((v, k) => v - seat[k]); side.near = side.near && gap < 60 ? side.near.map((v, k) => ease(v, near[k], gap, 90)) : near; side.lead = side.near.map((v, k) => v + seat[k]);
    });
    let P = one.lead, Q = two.lead, go = t;
    if (change < 1) { from = to = 'world'; const w = sideOf('world'); one.kind = two.kind = themed.is; P = Q = w.lead; go = change; }
    const path = [P, change < 1 ? [sideOf('world').seat[0], sideOf('world').seat[1], eye * 0.5] : opening < 1 && from === 'embers' ? [0, height * 0.06, 0] : swing(b, P, Q), Q];
    const ahead = ramp(t, 0, 0.82), lead = change < 1 ? P : bend(path, ahead);
    light.p = light.p ? light.p.map((v, n) => ease(v, lead[n], gap, 34)) : lead;

    // The light, and the tail it draws behind it.
    trail.unshift([...light.p, now]); while (trail.length > 60 || trail.length && now - trail[trail.length - 1][3] > 620) trail.pop();
    if (trail.length > 1 && gapOf(trail[0], trail[1]) > width * 0.4) trail.length = 1;
    const calm = to === 'wall' && t === 1 || from === 'wall' && !t ? 0.5 : 1, high = opening < 1 ? ramp(opening, 0, 0.1) : 1;
    trail.forEach((p, n) => { if (!n) return; const old = (now - p[3]) / 620; spark(p, (12 - 9 * old) * calm, TINTS[old < 0.4 ? INK : LILAC], 0.62 * (1 - old) * (1 - old) * veil); });
    pool(light.p, 118 * calm, TINTS[LILAC], 0.5 * veil * high); pool(light.p, 44 * calm, TINTS[INK], 0.4 * veil * high); spark(light.p, 34 * calm, TINTS[INK], veil * high); spark(light.p, 14 * calm, TINTS[INK], veil * high);

    // Strike the page and sparks fly, as they would from an anvil.
    for (let n = struck.length - 1; n >= 0; n--) {
      const bit = struck[n], q = (now - bit.since) / bit.long, fade = 1 - q; if (q >= 1) { struck.splice(n, 1); continue; }
      if (!bit.fast) { const p = [bit.x, bit.y, 0]; pool(p, 60 + 90 * q, TINTS[WARM], 0.9 * fade * fade); spark(p, 46 * fade, TINTS[INK], fade); continue; }
      for (let k = 0; k < 5; k++) { const t = q * bit.long / 1000 - k * 0.012; if (t > 0) spark([bit.x + Math.cos(bit.way) * bit.fast * t, bit.y + Math.sin(bit.way) * bit.fast * t + 760 * t * t, bit.deep * t], (10 - 5 * q) * (1 - k * 0.13), TINTS[q < 0.2 ? INK : q < 0.65 ? WARM : ROSE], fade * (1 - k * 0.19)); }
    }
    pump = ease(pump, Math.min(1, puffs), gap, puffs > pump ? 90 : 520); puffs = ease(puffs, 0, gap, 420);

    // On to the screen.
    const quiet = [A, B].flatMap((stop, n) => opening < 1 && !n || stop.scene === 'embers' && B !== stop ? [] : stop.quiet.map(box => { const p = seen(box, down); return [p.x + width / 2, p.y + height / 2, p.w, box.sharp ? -p.h : p.h]; })).filter(p => p[1] + Math.abs(p[3]) > -80 && p[1] - Math.abs(p[3]) < height + 80).slice(0, 6), hush = new Float32Array(24).fill(-9999); quiet.forEach((p, n) => hush.set(p, n * 4)); for (let n = quiet.length; n < 6; n++) hush.set([-9999, -9999, 1, 1], n * 4);
    const count = Math.round(COUNT * LEVELS[level]), [lx, ly, near] = onScreen(light.p), values = { view: [width, height], full, lean: [leanX, leanY], dpr: ratio, time: tick, go, span: 0.62, girth: Math.min(width, height) * 0.2, count, pump, veil, hush, lamp: [lamp.x, lamp.y, lamp.on * 1.5, stacked ? 90 : 150], lead: [lx, ly, near], path: new Float32Array(path.flat()), letters: 0, logos: 0 };
    [['A', one], ['B', two]].forEach(([name, side]) => ['seat', 'node', 'heat', 'hub', 'more', 'wall', 'read', 'shade', 'slab', 'kind'].forEach(key => { values[key + name] = side[key]; }));
    if (change < 1) { values.kindA = themed.was; values.kindB = themed.is; const w = sideOf('world'); values.seatA = values.seatB = w.seat; }
    const timing = slow > 40 && level < 2 && performance.now();
    // A program's first drawing takes longest, so each is used once, on a
    // single dot that is wiped at once, before you get to its picture.
    const first = early.shift(); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    if (first) { gl.viewport(0, 0, 1, 1); gl.bindTexture(gl.TEXTURE_2D, type); first(); }
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    told = values;
    const stream = (program, list, parts, stride, shape) => { if (!list.length) return; const ready = use(program, values); clear(); gl.bindBuffer(gl.ARRAY_BUFFER, flow || (flow = gl.createBuffer())); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW); lay(ready, flow, stride, parts); gl.drawArrays(shape, 0, list.length * 4 / stride); };
    const FLAT = [['at0', 4, 0], ['at1', 4, 16], ['uv', 2, 32]];
    stream(flats.pool(), pools, FLAT, 40, gl.TRIANGLES);
    [one, two].forEach(side => { if (!side.core || side.core[4] < 0.004) return; const [x, y, z, r, live, beat] = side.core, list = []; values.hit = new Float32Array(16); values.hit.set(side.touch.slice(-16)); flat(list, [x, y, z], r * 1.9, [live, beat, 0], 1); stream(flats.core(), list, FLAT, 40, gl.TRIANGLES); });
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, type);
    shed(from, to, Math.round(COUNT * shown));
    if (tiles.length) { gl.bindTexture(gl.TEXTURE_2D, logos); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); stream(flats.logo(), tiles, FLAT, 40, gl.TRIANGLES); gl.blendFunc(gl.ONE, gl.ONE); }
    stream(flats.spark(), sparks, [['at0', 4, 0], ['at1', 4, 16]], 32, gl.POINTS);
    // Asking for a dot of it waits until all of it is drawn.
    if (timing) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); timed.push(performance.now() - timing); }
  }

  // All the lights, on their way from one picture to the other.
  function shed(from, to, count) {
    const ready = use(lights(TELLS[from], TELLS[to]), told); clear();
    lay(ready, lightsOf(from), 32, [['a0', 4, 0], ['a1', 4, 16]]); lay(ready, lightsOf(to), 32, [['b0', 4, 0], ['b1', 4, 16]]); lay(ready, numbers, 20, [['s', 4, 0], ['i', 1, 16]]);
    gl.drawArrays(gl.POINTS, 0, count);
  }
  const once = program => () => { const ready = use(program, told), list = new Float32Array(30); clear(); lay(ready, dot || (dot = upload(list)), 40, [['at0', 4, 0], ['at1', 4, 16], ['uv', 2, 32]]); gl.drawArrays(gl.TRIANGLES, 0, 3); };

  function run(now) {
    frame = 0; if (document.hidden || !wanted()) { last = 0; return; }
    if (window.scrollY !== scrolled) { scrolled = window.scrollY; still = now; }
    // Nothing needs more than sixty pictures a second while the page stands still.
    if (last && now - still > 1200 && now - last < 12) { frame = requestAnimationFrame(run); return; }
    if (last) ration(now - last);
    try { draw(now, last ? Math.max(1, Math.min(160, now - last)) : 16); } catch (error) { console.warn(error); return stop(); }
    last = now; frame = requestAnimationFrame(run);
  }
  const begin = () => { if (!frame) { last = 0; frame = requestAnimationFrame(run); } };
  function stop() { cancelAnimationFrame(frame); frame = 0; sky.remove(); if (wanted()) land(); }

  // 6. Off we go

  main.before(sky); document.querySelector('#models .pic').append(...tags); measure();
  try {
    const list = new Float32Array(COUNT * 5); for (let n = 0; n < COUNT; n++) list.set([roll(), roll(), roll(), roll(), n], n * 5); numbers = upload(list);
    cast(); measure(); scrolled = window.scrollY; const [a, b] = travel(scrolled, 16); [stops[a], stops[b]].forEach(one => lightsOf(one.scene)); lights(TELLS[stops[a].scene], TELLS[stops[b].scene]); if (!a) lights('embers', 'net'); flats.spark(); flats.pool();
    begin(); requestAnimationFrame(() => canvas.classList.add('on'));
  } catch (error) { console.warn(error); return stop(); }
  sheet.src = '/assets/app-logos-2.svg';

  // What lies ahead is made ready a piece at a time while the page rests.
  const idle = window.requestIdleCallback ? job => window.requestIdleCallback(job, { timeout: 900 }) : job => setTimeout(job, 90);
  const chores = stops.slice(1).flatMap((one, n) => [() => lights(TELLS[stops[n].scene], TELLS[one.scene]), () => lightsOf(one.scene)]); chores.push(() => lights('world', 'world'), () => flats.core(), () => flats.logo());
  chores.push(() => { early.push(...stops.slice(1).map((one, n) => () => shed(stops[n].scene, one.scene, 1)), () => shed('world', 'world', 1), once(flats.core()), once(flats.logo())); });
  const prepare = () => { const job = chores.shift(); if (!job || !wanted()) return; try { job(); } catch (error) { console.warn(error); return stop(); } idle(prepare); };
  setTimeout(() => idle(prepare), 900);

  const listen = (on, names, act) => names.split(' ').forEach(name => on.addEventListener(name, act, { passive: true }));
  const again = () => { if (wanted()) { measure(); begin(); } };
  new ResizeObserver(again).observe(main); new ResizeObserver(again).observe(canvas);
  // Turn a tablet or change the window and every row has a new height, so
  // you are put back where you were: at which stop, and how far past it.
  // An iPhone moves the page itself while it turns, so the place is held for
  // a moment, or until you move on.
  const momentOf = y => { let k = stops.length - 1; while (k && y < stops[k].arrive) k--; const { arrive, release } = stops[k], next = stops[k + 1]; return next && y > release ? [k, 1, (y - release) / Math.max(1, next.arrive - release)] : [k, clamp((y - arrive) / Math.max(1, release - arrive)), 0]; };
  const placeOf = ([k, through, on]) => { const { arrive, release } = stops[k]; return mix(arrive, release, through) + (on ? (stops[k + 1].arrive - release) * on : 0); };
  let held = null, turns = 0, parked = null;
  const hold = (moment, until, turn) => {
    if (turn !== turns || !wanted()) return; const y = Math.min(placeOf(moment), end); if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, behavior: 'instant' });
    if (performance.now() < until) requestAnimationFrame(() => hold(moment, until, turn)); else held = null;
  };
  listen(window, 'pointerdown wheel keydown touchstart', () => { turns++; held = parked = null; });
  listen(window, 'resize', () => {
    if (!wanted()) return; if (Math.abs(canvas.clientWidth - width) + Math.abs(canvas.clientHeight - full) < 1) return again();
    held = held || momentOf(at); measure(); at = placeOf(held); begin(); hold(held, performance.now() + 900, ++turns);
  });
  // A link reached with the keyboard brings its whole row to a stand. When you
  // come back to this tab the last one gets its focus back, and nothing moves.
  listen(window, 'blur', () => { parked = document.activeElement; });
  main.addEventListener('focusin', event => {
    const stop = stops.find(one => one.el.contains(event.target)); if (event.target === parked || !wanted() || !stop || !standing(stop, event.target) || !event.target.matches(':focus-visible')) return;
    if (window.scrollY < stop.from - 2 || window.scrollY > stop.from + stop.stay) window.scrollTo({ top: stop.from + 2, behavior: 'instant' });
  });
  if (document.fonts) { document.fonts.load('600 46px "Geist Mono"').then(() => { cast(); again(); }, () => {}); document.fonts.ready.then(again); }
  listen(window, 'scroll', begin); listen(document, 'visibilitychange', begin);
  // A mouse leans the picture and is a lamp in it. On a phone the lamp is your finger.
  const shine = (x, y) => { Object.assign(lamp, { x, y, want: 1 }); };
  listen(window, 'pointermove', event => { if (event.pointerType === 'touch') return; aimX = clamp(event.clientX / width) - 0.5; aimY = clamp(event.clientY / window.innerHeight) - 0.5; shine(event.clientX, event.clientY); });
  listen(root, 'pointerleave', () => { aimX = aimY = lamp.want = 0; });
  listen(window, 'touchstart touchmove', event => shine(event.touches[0].clientX, event.touches[0].clientY)); listen(window, 'touchend touchcancel', () => { lamp.want = 0; });
  listen(window, 'click', event => {
    if (!event.clientX && !event.clientY) return; const since = performance.now();
    struck.push({ x: event.clientX - width / 2, y: event.clientY - height / 2, since, long: 340 });
    for (let n = 0; n < 34; n++) struck.push({ ...struck[struck.length - 1 - n], way: -Math.PI / 2 + (Math.random() - 0.5) * 2.9, fast: 150 + 620 * Math.random() * Math.random(), deep: (Math.random() - 0.3) * 420, long: 420 + 640 * Math.random() });
  });
  // At the end of the page there is nowhere further to scroll, so pulling works the bellows.
  listen(window, 'wheel', event => { if (event.deltaY > 0 && window.scrollY >= end - 2) puffs = Math.min(1.25, puffs + Math.min(120, event.deltaY * (event.deltaMode ? 30 : 1)) / 700); });
  listen(window, 'scroll', () => { const past = window.scrollY - end; if (past > 4) puffs = Math.max(puffs, Math.min(1.2, past / 110)); });
  // Less motion, asked for while the page is open.
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => { if (event.matches) stop(); });
  canvas.addEventListener('webglcontextlost', stop);
};
flight();
