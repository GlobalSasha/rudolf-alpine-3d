import type { TrackDefinition, TrackId } from '../core/Contracts';

type Scene = 'town' | 'sun' | 'forest' | 'ice' | 'rock' | 'park' | 'summit';
// Art direction: skyline, key light, rider position, camera bank and shadow palette.
const shots: Record<TrackId, [Scene, number, number, number, number, string]> = {
  sunnegga: ['sun', 356, 141, 223, -0.07, '#1965a9'],
  vallee_blanche: ['sun', 176, 412, 310, 0.06, '#4485be'],
  arlberg: ['forest', 345, 192, 238, -0.05, '#695a92'],
  bellunese: ['forest', 190, 369, 305, 0.08, '#a35f68'],
  saslong: ['forest', 295, 154, 198, -0.11, '#453f73'],
  matterhorn: ['ice', 349, 387, 220, -0.08, '#155888'],
  eiger: ['rock', 226, 151, 313, 0.08, '#3a425e'],
  le_tunnel: ['rock', 330, 398, 200, -0.12, '#584560'],
  streif: ['park', 362, 174, 231, -0.11, '#2e5186'],
  lauberhorn: ['park', 159, 391, 317, 0.05, '#367eaa'],
  mausefalle: ['park', 267, 424, 190, 0.14, '#564771'],
  bellevarde: ['park', 396, 114, 282, -0.15, '#243758'],
  starspire: ['town', 280, 312, 264, -0.05, '#2c3262'],
  aiguille_midi: ['summit', 232, 179, 314, 0.09, '#225188'],
  golden_valley: ['forest', 295, 430, 248, -0.06, '#5c6b94'],
  taiga_glade: ['forest', 260, 210, 268, 0.04, '#4e6178'],
};
const cache = new Map<TrackId, string>();

export function trackCover(track: TrackDefinition): string {
  const prior = cache.get(track.id);
  if (prior) return prior;
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 240;
  const context = canvas.getContext('2d');
  if (!context) return '';
  const c = context;
  const [scene, peak, sun, hero, bank, shadow] = shots[track.id];
  const forest = scene === 'forest';
  const cave = scene === 'ice' || scene === 'rock' || scene === 'summit';
  const jump = scene === 'park' || scene === 'summit';
  const warm = forest || scene === 'rock' || track.id === 'mausefalle';
  const light = warm ? '#ffdaae' : '#faffff';
  let seed = track.seed;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  type Paint = string | CanvasGradient;
  function fade(y: number, end: number, ...colors: string[]) {
    const g = c.createLinearGradient(0, y, 0, end);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  function glow(x: number, y: number, r: number, color: string) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + '00');
    c.fillStyle = g;
    c.fillRect(x-r, y-r, 2*r, 2*r);
  }
  function poly(color: Paint, ...xy: number[]) {
    c.beginPath();
    for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i], xy[i+1]);
    c.fillStyle = color;
    c.fill();
  }
  function line(color: Paint, width: number, path: string) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke(new Path2D(path));
  }
  function dot(x: number, y: number, radius: number, color: Paint) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, radius, 0, 2*Math.PI);
    c.fill();
  }

  function townScene() {
    // Deep indigo twilight with warm peach-gold alpenglow sunset behind castle spires
    c.fillStyle = fade(0, 148, '#141c44', '#394c88', '#e6a07e');
    c.fillRect(0, 0, 560, 240);
    glow(410, 82, 130, '#ffb46899');
    for (let i = 0; i < 110; i++) dot(rnd() * 560, rnd() * 92, rnd() ** 3 + 0.25, '#fffde8');
    // Distant alpine mountains
    for (let x = -25; x < 610; x += 78) {
      const y = 58 + rnd() * 36;
      poly('#2e3c6b', x - 110, 148, x, y, x + 102, 148);
      poly('#8db5ea', x - 110, 148, x, y, x + 32, y + 30, x + 4, y + 12, x - 18, y + 38, x - 9, y + 18);
    }
    // Fairytale Mountain Castle crowning the summit (center-top)
    function spire(x: number, baseY: number, w: number, h: number) {
      poly('#3c4466', x - w * 0.5, baseY, x - w * 0.5, baseY - h * 0.55, x + w * 0.5, baseY - h * 0.55, x + w * 0.5, baseY);
      poly('#222a49', x - w * 0.62, baseY - h * 0.54, x, baseY - h, x + w * 0.62, baseY - h * 0.54);
      glow(x, baseY - h * 0.34, w * 0.9, '#ffaa44aa');
      c.fillStyle = '#ffe588';
      c.fillRect(x - w * 0.14, baseY - h * 0.44, w * 0.28, h * 0.22);
    }
    spire(242, 114, 15, 58);
    spire(260, 112, 18, 72);
    spire(282, 112, 24, 92);
    spire(306, 113, 17, 68);
    spire(324, 115, 14, 52);
    poly('#595670', 238, 118, 238, 84, 326, 84, 326, 118);
    glow(282, 102, 58, '#ff9c3888');

    // Snow-covered mountainside + warm glowing zigzagging street ribbon
    poly(fade(112, 240, '#8baee8', '#e6f6ff', '#6c9be0'), 0, 112, 560, 114, 560, 240, 0, 240);
    const zigzag = 'M282 114 C165 130 398 148 188 172 C108 184 368 196 280 238';
    c.shadowColor = '#ffaa3b';
    c.shadowBlur = 14;
    line('#ffb24c', 11, zigzag);
    line('#fff3c4', 4, zigzag);
    c.shadowBlur = 0;

    function cottage(x: number, y: number, w: number) {
      c.save();
      c.translate(x, y);
      c.scale(w, w);
      poly('#2a284c', -1, 0, -1, -1.15, 0, -2.32, 1, -1.15, 1, 0);
      poly('#784458', -0.85, 0, -0.85, -1.18, 0, -2.08, 0.85, -1.18, 0.85, 0);
      poly('#eef6ff', -1.2, -1.08, 0, -2.55, 1.2, -1.08, 0, -2.25);
      for (const [a, b] of [[-0.48, -0.6], [0, -0.6], [0.48, -0.6], [0, -1.38]]) {
        glow(a, b, 0.56, '#ff9830b5');
        c.fillStyle = '#ffe17a';
        c.fillRect(a - 0.14, b - 0.24, 0.28, 0.46);
      }
      c.restore();
    }
    // Cascading terraced houses flanking the zigzags
    for (let x = 25; x < 540; x += 24) cottage(x, 128 + rnd() * 14, 9 + rnd() * 6);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) cottage(280 + side * (118 + 38 * i), 165 + 15 * i, 15 + 6 * i);
    }

    // Blazing Christmas Tree at the bottom Celebration Square
    const tx = 280, ty = 228;
    glow(tx, ty - 28, 48, '#ffd268aa');
    for (let t = 0; t < 4; t++) {
      const tw = 26 - t * 5;
      const topY = ty - 22 - t * 11;
      poly('#14694f', tx - tw, topY + 20, tx, topY, tx + tw, topY + 20);
    }
    for (let i = 0; i < 14; i++) {
      dot(tx + (rnd() - 0.5) * 26, ty - 10 - rnd() * 34, 2.2, i % 3 ? '#ffeb8c' : '#ff5f74');
    }
    dot(tx, ty - 58, 5, '#fff6b0');

    // Overhead festive string of lights
    line('#38245c', 1.6, 'M0 32 Q128 118 242 54');
    for (let i = 0; i < 15; i++) {
      const t = i / 14, x = 242 * t, y = 32 + 135 * t - 113 * t * t;
      glow(x, y, 9, '#ffc554b5');
      dot(x, y, 2.6, i % 3 ? '#ffed91' : '#ff6f72');
    }
  }

  if (scene === 'town') townScene();
  else alpineScene();

  function alpineScene() {
    c.fillStyle = fade(0, 153, warm ? '#564e89' : jump ? shadow : '#0561b5',
      warm ? '#ff9f87' : '#63caff', light);
    c.fillRect(0, 0, 560, 240);
    c.save();
    c.translate(280, 120);
    c.rotate(bank * 0.45);
    c.translate(-280, -120);
    const sunY = cave ? 88 : warm ? 75 : 62;
    glow(sun, sunY, 138, light);
    for (let i = 0; i < 65; i++) {
      const x = rnd()*600, y = 8+rnd()*96;
      poly('#ffffff24', x-60, y+4, x, y, x+85*rnd(), y-1, x+8, y+2);
    }

    // Broken ridgelines with long illuminated snow gullies and shaded rock strata.
    function mountain(x: number, y: number, width: number, foot: number, distant: boolean) {
      const ridge: number[] = [];
      for (let i = -36; i <= 36; i++) {
        const t = i/36;
        const h = forest && !distant ? Math.pow(Math.abs(t), 1.8) : Math.abs(t);
        ridge.push(x+t*width, y+(foot-y)*h + (i ? (rnd()-0.45)*9 + Math.sin(i*0.68)*3 : 0));
      }
      const dark = distant ? '#6496bb' : shadow;
      poly(fade(y,foot,dark,distant ? '#beddec' : '#86a9c8'), ...ridge,x+width,foot+38,x-width,foot+38);
      const dir = x > sun ? 1 : -1;
      for (let i=0; i<ridge.length-2; i+=2) {
        const a = ridge[i], b = ridge[i+1], h = foot-b+18;
        const lit = (a-x)*dir < 0;
        const dx = (a-x)*0.46 + dir*(rnd()-0.35)*h*0.45;
        const snow = lit ? light : '#b5d7f0';
        poly(lit ? snow : rnd()<0.34 ? '#19305788' : '#edfaff66',
          a,b,ridge[i+2]+0.6,ridge[i+3],a+dx*0.55+4,b+h*0.58,a+dx,foot+14,a+dx*0.48-4,b+h*0.53);
        for (let k=0;k<6;k++) {
          const f=rnd()*0.85, px=a+dx*f, py=b+h*f;
          poly(rnd()<0.46 ? dark+'aa' : snow+'aa',px,py,px+2+rnd()*6,py-2,px+dx*0.17,py+rnd()*h*0.28);
        }
      }
    }
    for (let x=-40;x<680;x+=84) mountain(x,58+rnd()*44,112,148,true);
    mountain(peak<280 ? 455 : 89,47+rnd()*28,192,162,false);
    mountain(peak,cave ? 77 + rnd()*8 : track.id === 'sunnegga' ? 32 : 34+rnd()*18,track.id === 'sunnegga' ? 117 : 175,159,false);
    c.fillStyle=fade(70,160,'#c7eaff00','#d4edffcf');
    c.fillRect(-60,70,680,100);
    glow(sun,sunY,78,light+'dc');
    dot(sun,sunY,9,'#fffff8');
    for(let i=0;i<12;i++){
      c.save(); c.translate(sun,sunY); c.rotate(i*Math.PI/6);
      poly('#fffde980',0,-2, i%3 ? 21 : 34,0,0,2); c.restore();
    }

    const horizon = jump ? 158 : 134;
    poly(fade(horizon,255,light,'#d7efff','#76afe1'),-60,horizon-22,252,horizon,620,horizon-20,620,300,-60,300);
    for(let i=-100;i<=100;i++){
      const x=268+i*6;
      line(i%2 ? '#ffffff64' : '#4579aa30',0.85,'M268 '+horizon+' Q'+(260+i*1.1)+' 185 '+x+' 282');
    }
    for (const shift of [0,6,36,39]) {
      const path='M262 '+horizon+' C435 152 67 178 '+(145+shift)+' 272';
      line('#2568a655',2.5,path); line('#ffffffbc',1,path);
    }
    function fir(x:number,y:number,h:number) {
      poly('#29588444',x-h*0.13,y,x+h*0.16,y,x+(x-sun)*h*0.005,y+h*0.13);
      for(let i=0;i<8;i++){
        const top=y-h+i*h*0.094,w=h*(0.035+i*0.021);
        const base=top+h*0.32;
        poly('#103655',x,top,x-w,base,x,base-h*0.06,x+w,base+1);
        poly(i%2 ? '#bfdcf2' : '#f5ffff',x,top,x-w,base-3,x-w*0.25,base-h*0.1,x+w*0.7,base-h*0.05);
      }
    }
    for (let i=0;i<96;i++){
      const t=i/96, side=i%2 ? 1 : -1;
      fir(280+side*(85+180*t+rnd()*66),horizon+t*57, (9+t*t*(forest ? 174 : 96))*(0.55+rnd()*0.6));
    }
    if (forest) for (let i=0;i<5;i++){
      const x=272+(i%2 ? 1 : -1)*(50+i*29),y=144+i*i*4,h=12+i*11;
      line('#15385b',2,'M'+x+' '+y+'v-'+h);
      poly(i%2 ? '#037aff' : '#ff353e',x,y-h,x+h*0.58,y-h*0.96,x+h*0.53,y-h*0.67,x,y-h*0.71);
    }
    if(cave){
      const neon=scene==='rock' ? '#ffbe50' : '#4bffff';
      const arch = 'M-60 238L-60 -55H620V242L479 146L462 106L401 49L287 35L174 62L98 99L65 188Z';
      c.fillStyle=fade(0,196,'#0b1936',shadow,'#0d2949');
      c.fill(new Path2D(arch));
      c.save(); c.clip(new Path2D(arch));
      for(let i=0;i<280;i++){
        const x=rnd()*660-50,y=rnd()*230-30;
        poly(i%3 ? '#07153062' : '#abebff44',x,y,x+12+rnd()*54,y-27,x+(280-x)*0.22,y+62*rnd());
      }
      c.restore();
      c.shadowColor=neon; c.shadowBlur=12;
      line(neon,4,'M56 178L90 95 170 54 286 27 405 42 469 101 487 142');
      c.shadowBlur=0;
      for (const x of [65,495]) glow(x,160,91,neon+'cc');
      poly(neon+'66',48,176,77,174,205,269,109,270);
    }
    c.restore();
  }

  // Keep the ramp and rail level and clear of the route inset at lower right.
  if(jump){
    poly('#2769b5',42,210,136,157,191,164,211,219,42,219);
    poly('#f5fdff',42,204,131,150,191,157,79,216,42,216);
    for(let i=0;i<3;i++){
      const x=74+i*30,y=201-i*15;
      poly(i===1?'#1371ff':'#ffb214',x-17,y-4,x+13,y-12,x+6,y+9,x-3,y+11,x+1,y-4,x-26,y+3);
    }
    line('#143860',6,'M239 207v-22M350 216v-21M223 181L365 195');
    line('#ffbe26',4,'M223 178L365 192');
  }

  // Rudolf, seen in profile against the bright valley.
  c.save();
  c.translate(hero,jump ? 119 : 151);
  c.scale(hero>280 ? -1 : 1,1);
  c.rotate(jump ? bank*3-0.18 : -0.2);
  c.lineCap='round'; c.lineJoin='round';
  const ink='#0b1933';
  const red=fade(-31,11,'#ff5533','#c41031','#670f32');
  if(!jump) {
    glow(-33,28,69,'#ffffffea');
    poly('#ffffffbb',-15,37,-143,-1,-83,32,-156,43);
  }
  line(ink,8,'M-57 28 Q-53 36 -39 36 L45 36 Q53 36 59 28');
  line('#ffe54b',2,'M-55 32 Q-50 39 -39 39 H45 L56 34');
  line(ink,14,'M-9 7L-29 16 -21 31M-3 7L20 12 16 31');
  line('#325681',4,'M-4 5L22 11 19 23M-11 5L-28 14');
  const arms = jump && bank > 0
    ? 'M-1 -15L-30 -5 -44 27M7 -13L31 -20 39 -45'
    : forest ? 'M-1 -15L-32 1 -47 23M7 -13L29 -8 52 -22'
    : cave ? 'M-1 -15L-30 -12 -51 1M7 -13L34 -4 54 -19'
    : 'M-1 -15L-30 -6 -54 -14M7 -13L32 0 51 -7';
  line(ink,13,arms);
  line('#ef3826',9,arms);
  const hands = jump && bank > 0 ? [-44,27,39,-45] : forest ? [-47,23,52,-22]
    : cave ? [-51,1,54,-19] : [-54,-14,51,-7];
  dot(hands[0],hands[1],6,ink);
  dot(hands[2],hands[3],6,ink);
  poly(red,-19,7,-13,-18,4,-28,16,-14,8,10);
  line('#ffae52',2,'M4 -23L14 -13 8 4');
  dot(9,-33,14,'#713524');
  dot(19,-28,8,'#ffc177'); dot(26,-29,4,'#ff1837');
  line(ink,10,'M6 -35L20 -35'); line('#7ff5ff',4,'M10 -37L21 -37');
  line('#522b25',3,'M1 -40L-10 -52 -11 -62M-9 -52L-18 -53 -21 -59M13 -43L21 -56 21 -62M21 -56L28 -59');
  dot(7,-45,11,'#ec1835'); dot(3,-56,4,'#fff8de');
  line('#fff6de',4,'M-4 -45L17 -43');
  line('#ff2442',6,'M-5 -41L19 -40');
  line('#ff243c',7,'M13 -22Q-6 -19 -19 -29T-50 -33L-74 -44');
  line('#fff7cf',4,'M-18 -26L-15 -31M-39 -30L-40 -35M-58 -34L-56 -39');
  for(let i=0;i<430;i++){
    const t=rnd(),x=-14-t*149,y=36-(jump?13:58)*rnd()*t+14*rnd();
    dot(x,y,rnd()*1.75,'#ffffffbd');
  }
  c.restore();
  for(let i=0;i<(jump?420:120);i++){
    const x=rnd()*560,y=rnd()*240,r=rnd()**3;
    poly('#ffffffab',x,y,x+r*(jump?13:3),y-r*3,x+r*2,y+1);
  }
  const vignette=c.createRadialGradient(280,108,112,280,108,312);
  vignette.addColorStop(0,'#061b4200'); vignette.addColorStop(1,'#061b4277');
  c.fillStyle=vignette; c.fillRect(0,0,560,240);
  const url=canvas.toDataURL('image/jpeg',0.92);
  cache.set(track.id,url);
  return url;
}
