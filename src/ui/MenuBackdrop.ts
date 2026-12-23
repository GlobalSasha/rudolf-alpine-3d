const TAU = Math.PI * 2;
const random = (max = 1) => Math.random() * max;

// Bake the soft edges once, including the out-of-focus foreground snow.
function sprite(rgb: string, core = 0.05) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const ctx = tile.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, `rgba(${rgb},1)`);
  gradient.addColorStop(core, `rgba(${rgb},.8)`);
  gradient.addColorStop((1 + core) / 2, `rgba(${rgb},.23)`);
  gradient.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return tile;
}

const eaves = [[.583,.425],[.644,.39],[.762,.14],[.92,.34],[1,.385]];
const bulbs = eaves.slice(1).flatMap(([x,y], i) => {
  const [a,b] = eaves[i];
  const count = Math.ceil(Math.hypot(x-a, (y-b)*9/16)*65);
  return Array.from({length: count}, (_, j) => [a+(x-a)*j/count, b+(y-b)*j/count]);
});
const windows = [[.788,.318,.058],[.862,.35,.027],[.869,.57,.047],[.954,.566,.033],[.826,.552,.029]];
const chimneys = [[.678,.18],[.892,.095]];
const ribbons = ['26,145,255','26,255,177','94,247,255'];

export class MenuBackdrop {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly snow = sprite('238,250,255', .42);
  private readonly mist = sprite('204,223,255', .21);
  private readonly gold = sprite('255,168,45');
  private readonly red = sprite('255,34,12');
  private readonly ice = sprite('95,216,255');
  private readonly flakes = Array.from({length: 144}, (_, i) => ({
    x: random(), y: random(), phase: random(TAU), layer: i % 8 < 4 ? 0 : i % 8 < 7 ? 1 : 2,
    size: .65 + random(.7),
  }));
  private readonly sparks: {x:number; y:number; vx:number; vy:number; life:number}[] = [];
  private width = 1;
  private height = 1;
  private frame = 0;
  private last = 0;
  private time = 0;
  private nextStar = 3;
  private starX = .48;
  private targetX = 0;
  private targetY = 0;
  private dx = 0;
  private dy = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly bgEl?: HTMLElement | null) {
    this.ctx = canvas.getContext('2d')!;
  }

  start() {
    if (this.frame) return;
    this.resize();
    if (this.reduced) return;
    this.last = performance.now();
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', this.pointer);
    this.canvas.parentElement?.addEventListener('click', this.extraBurst);
    this.frame = requestAnimationFrame(this.loop);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.sparks.length = 0;
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.pointer);
    this.canvas.parentElement?.removeEventListener('click', this.extraBurst);
  }

  dispose() { this.stop(); }

  private readonly extraBurst = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('.ny-seg-btn, summary')) {
      this.triggerSparkleBurst(event.clientX, event.clientY);
    }
  };

  triggerSparkleBurst(x: number, y: number) {
    if (!this.frame) return;
    if (!x && !y && document.activeElement) {
      const rect = document.activeElement.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
    for (let i = 0; i < 26; i++) {
      const a = TAU * (i + random()) / 26;
      const speed = 85 + random(310);
      this.sparks.push({x,y,vx: Math.cos(a)*speed, vy: Math.sin(a)*speed-45, life: .38+random(.32)});
    }
    if (this.sparks.length > 78) this.sparks.splice(0, this.sparks.length-78);
  }

  private readonly pointer = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.targetX = 1 - 2*e.clientX/this.width;
    this.targetY = 1 - 2*e.clientY/this.height;
  };

  private readonly resize = () => {
    this.width = this.canvas.clientWidth || innerWidth;
    this.height = this.canvas.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(this.width*dpr);
    this.canvas.height = Math.round(this.height*dpr);
    this.ctx.setTransform(dpr,0,0,dpr,0,0);
  };

  private readonly loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    if (now-this.last < 24) return;
    const dt = Math.min(.06,(now-this.last)/1000);
    this.last = now;
    this.time += dt;
    const t = this.time;
    const ease = 1-Math.exp(-4*dt);
    const w = this.width, h = this.height;
    this.dx += (w*(this.targetX*.011 + .004*Math.sin(t*.51))-this.dx)*ease;
    this.dy += (h*(this.targetY*.011 + .005*Math.sin(t*.67))-this.dy)*ease;
    // Match object-fit: cover and the CSS object-position before camera motion.
    const scale = 1.04 + .004*Math.sin(t*.42);
    const iw = Math.max(w,h*16/9)*scale, ih = iw*9/16;
    const left = (w*scale-iw)*(w<h ? .72 : .5) + w*(1-scale)/2 + this.dx;
    const top = (h*scale-ih)*.42 + h*(1-scale)/2 + this.dy;
    if (this.bgEl) this.bgEl.style.transform = `translate3d(${this.dx}px,${this.dy}px,0) scale(${scale})`;
    const c = this.ctx;
    c.clearRect(0,0,w,h);
    c.save();
    c.translate(left,top);
    c.scale(iw,ih);
    this.sky(t);
    this.chalet(t);
    c.restore();
    this.particles(dt,t);
  };

  private sky(t: number) {
    const c = this.ctx;
    c.globalCompositeOperation = 'lighter';
    ribbons.forEach((rgb,i) => {
      const phase = t*.48+i*1.6;
      const grad = c.createLinearGradient(0,.01,0,.29);
      grad.addColorStop(0,`rgba(${rgb},0)`);
      grad.addColorStop(.64,`rgba(${rgb},.18)`);
      grad.addColorStop(1,`rgba(${rgb},0)`);
      c.fillStyle = grad;
      c.globalAlpha = .68+.29*Math.sin(phase);
      c.beginPath();
      c.moveTo(.12,.03);
      c.bezierCurveTo(.34,.02+.06*Math.sin(phase),.5,.26+.05*Math.cos(phase),.66,.025);
      c.bezierCurveTo(.51,.43+.05*Math.sin(phase),.31,.1+.09*Math.cos(phase),.12,.03);
      c.fill();
    });
    const age = (t-this.nextStar)/.86;
    if (age > 1) {
      this.nextStar = t+5+random(8);
      this.starX = .32+random(.26);
    } else if (age >= 0) {
      const x = this.starX-age*.21, y = .018+age*.18;
      const tail = c.createLinearGradient(x,y,x+.084,y-.072);
      tail.addColorStop(0,'white');
      tail.addColorStop(1,'rgba(118,220,255,0)');
      c.globalAlpha = Math.sin(age*Math.PI);
      c.strokeStyle = tail;
      c.lineWidth = .0015;
      c.beginPath();
      c.moveTo(x,y);
      c.lineTo(x+.084,y-.072);
      c.stroke();
      this.glow(this.ice,x,y,.009);
    }
  }

  private glow(tile: HTMLCanvasElement,x: number,y: number,r: number) {
    this.ctx.drawImage(tile,x-r,y-r*16/9,r*2,r*32/9);
  }

  private chalet(t: number) {
    const c = this.ctx;
    windows.forEach(([x,y,r],i) => {
      c.globalAlpha = .29+.13*Math.sin(t*1.7+i)+.04*Math.sin(t*5+i);
      this.glow(this.gold,x,y,r);
    });
    bulbs.forEach(([x,y],i) => {
      c.globalAlpha = .35+.31*Math.cos(t*2.7-i*.76);
      this.glow(this.gold,x,y,.009);
    });
    c.globalAlpha = .48+.26*Math.sin(t*2.3);
    this.glow(this.red,.691,.519,.038);
    c.globalCompositeOperation = 'source-over';
    chimneys.forEach(([x,y],j) => {
      for (let i=0;i<8;i++) {
        const p = (t*.18+i/8+j*.42)%1;
        c.globalAlpha = .105*Math.sin(Math.PI*p);
        this.glow(this.mist,x+p*(.036+.012*Math.sin(7*p-t+j)),y-p*.165,.009+p*.034);
      }
    });
  }

  private twinkle(x: number,y: number,r: number,gold: boolean) {
    const c = this.ctx;
    c.drawImage(gold ? this.gold : this.ice,x-r*2,y-r*2,r*4,r*4);
    c.fillStyle = gold ? '#fff2b0' : '#f1ffff';
    c.beginPath();
    c.moveTo(x,y-r);
    c.quadraticCurveTo(x,y,x+r*.8,y);
    c.quadraticCurveTo(x,y,x,y+r);
    c.quadraticCurveTo(x,y,x-r*.8,y);
    c.quadraticCurveTo(x,y,x,y-r);
    c.fill();
  }

  private particles(dt: number,t: number) {
    const c = this.ctx, w = this.width, h = this.height;
    const count = Math.min(144,Math.round(52+w*h/13000));
    for (let i=0;i<count;i++) {
      const f = this.flakes[i], depth = f.layer+1;
      const spark = i%6 === 0;
      const speed = spark ? -9 : depth*depth*6+8;
      f.y = (f.y+dt*speed*f.size/(h+60)+1)%1;
      const x = f.x*w+Math.sin(t*.64+f.phase)*depth*6+this.dx*depth;
      const y = f.y*(h+60)-30+this.dy*depth;
      c.globalAlpha = (x<w*.4 ? .35 : 1)*(.5+.32*Math.sin(t*1.9+f.phase));
      if (spark) this.twinkle(x,y,3.8*f.size,i%12===0);
      else {
        const r = depth*depth*.45*f.size+.9;
        c.drawImage(this.snow,x-r,y-r,r*2,r*2);
      }
    }
    for (let i=this.sparks.length-1;i>=0;i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life<=0) { this.sparks.splice(i,1); continue; }
      s.x += s.vx*dt;
      s.y += s.vy*dt;
      s.vy += 360*dt;
      c.globalAlpha = Math.min(1,s.life*4);
      this.twinkle(s.x,s.y,12*s.life,i%2===0);
    }
    c.globalAlpha = 1;
  }
}
