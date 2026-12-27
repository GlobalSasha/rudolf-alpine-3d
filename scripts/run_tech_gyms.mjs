import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/aleksandrhvastunov/.npm/_npx/31e32ef8478fbf80/node_modules/playwright/index.mjs');

const REPO = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4189);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.OUT_DIR || '/Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms';
fs.mkdirSync(OUT, { recursive: true });

function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
function lumLinear(rgb) {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

async function waitForServer(url, tries = 40) {
  let lastErr = '';
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = `HTTP ${res.status}`;
    } catch (e) {
      lastErr = String(e?.cause || e?.message || e);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start at ${url} (last: ${lastErr})`);
}

async function samplePngPatch(page, pngBuffer, uv) {
  const b64 = pngBuffer.toString('base64');
  return await page.evaluate(
    async ({ dataUrl, u, v }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const px = Math.max(2, Math.min(img.width - 3, Math.round(u * img.width)));
      const py = Math.max(2, Math.min(img.height - 3, Math.round(v * img.height)));
      const data = ctx.getImageData(px - 2, py - 2, 5, 5).data;
      let r = 0, g = 0, b = 0;
      const n = 25;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
      return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
    },
    { dataUrl: `data:image/png;base64,${b64}`, u: uv[0], v: uv[1] },
  );
}

// 1. Run Gym_Physics Vitest suite
console.log('[1/3] Running Gym_Physics...');
const vitestOut = execSync('npx vitest run tests/physics/gymPhysics.test.ts --reporter=verbose', {
  cwd: REPO,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});
const match = vitestOut.match(/__GYM_PHYSICS_JSON__=(.+)/);
if (!match) throw new Error('Could not find __GYM_PHYSICS_JSON__ in Vitest output');
const physicsReport = JSON.parse(match[1]);

// 2. Start Vite preview server
console.log('[2/3] Starting vite preview...');
const viteBin = path.join(REPO, 'node_modules', '.bin', 'vite');
const srv = spawn(viteBin, ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: REPO,
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', (d) => process.stdout.write(d));
srv.stderr.on('data', (d) => process.stderr.write(d));
srv.on('error', (e) => console.error('[vite preview spawn error]', e));
srv.on('exit', (code, sig) => console.log(`[vite preview exit] code=${code} sig=${sig}`));

const GYM_SHOTS = [
  { name: 'gym_shadows_chalet_65.png', query: 'scene=yard&gym=shadows&frustum=chalet&sunAngle=65' },
  { name: 'gym_shadows_chalet_30.png', query: 'scene=yard&gym=shadows&frustum=chalet&sunAngle=30' },
  { name: 'gym_shadows_chalet_10.png', query: 'scene=yard&gym=shadows&frustum=chalet&sunAngle=10' },
  { name: 'gym_shadows_slope_30.png', query: 'scene=yard&gym=shadows&frustum=slope&sunAngle=30' },
  { name: 'gym_materials_final.png', query: 'scene=yard&gym=materials&pass=final' },
  { name: 'gym_materials_albedo.png', query: 'scene=yard&gym=materials&pass=albedo' },
  { name: 'gym_materials_roughness.png', query: 'scene=yard&gym=materials&pass=roughness' },
  { name: 'gym_materials_normal.png', query: 'scene=yard&gym=materials&pass=normal' },
  { name: 'gym_lighting_sun.png', query: 'scene=yard&gym=lighting&weather=sun&night=0&nopost=0' },
  { name: 'gym_lighting_sun_nopost.png', query: 'scene=yard&gym=lighting&weather=sun&night=0&nopost=1' },
  { name: 'gym_lighting_snow.png', query: 'scene=yard&gym=lighting&weather=snow&night=0&nopost=0' },
  { name: 'gym_lighting_night.png', query: 'scene=yard&gym=lighting&weather=sun&night=1&nopost=0' },
];

const PROD_PROBES = [
  { id: 'chalet_interior', query: 'scene=chalet&weather=sun&cam=chalet_interior&hidehud=1' },
  { id: 'village_square', query: 'scene=yard&weather=sun&cam=village_square&hidehud=1' },
  { id: 'slope_day', query: 'scene=slope&track=sunnegga&gear=ski&weather=sun&cam=slope_day&hidehud=1' },
  { id: 'slope_night', query: 'scene=slope&track=aurora_night&gear=ski&weather=sun&cam=slope_night&hidehud=1' },
];

const report = {
  generatedAt: new Date().toISOString(),
  outDir: OUT,
  errors: [],
  physics: physicsReport,
  gyms: {},
  prodProbes: {},
};

let browser;
try {
  await waitForServer(`${BASE}/`);
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=metal', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.errors.push(m.text()); });
  page.on('pageerror', (e) => report.errors.push(`pageerror: ${e.message}`));

  console.log('[3/3] Capturing visual gyms and production perf probes...');
  for (const job of GYM_SHOTS) {
    await page.goto(`${BASE}/?${job.query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#game-canvas', { state: 'attached', timeout: 45000 });
    await page.waitForFunction(() => window.__TECH_GYM_METRICS__ && window.__TECH_GYM_METRICS__.ready === true, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(job.query.includes('materials') ? 1800 : 1200);
    const info = await page.evaluate(async () => {
      const dts = [];
      let last = performance.now();
      await new Promise((resolve) => {
        let i = 0;
        function tick(now) {
          if (i > 0) dts.push(now - last);
          last = now;
          i++;
          if (i > 8) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      return {
        frameAvgMs: +(dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length)).toFixed(2),
        glErr: gl ? gl.getError() : -1,
        metrics: window.__TECH_GYM_METRICS__ || null,
      };
    });
    const pngBuf = await page.screenshot({ path: path.join(OUT, job.name) });
    if (info.metrics?.gym === 'lighting') {
      const sunSrgb = await samplePngPatch(page, pngBuf, info.metrics.sunCardUV);
      const shadeSrgb = await samplePngPatch(page, pngBuf, info.metrics.shadeCardUV);
      const whiteSrgb = await samplePngPatch(page, pngBuf, info.metrics.whiteCardUV);
      const sunLin = lumLinear(sunSrgb);
      const shadeLin = lumLinear(shadeSrgb);
      const stops = shadeLin > 1e-5 ? Math.log2(sunLin / shadeLin) : null;
      info.metrics.samples = {
        sunSrgb,
        sunLinearLum: +sunLin.toFixed(4),
        shadeSrgb,
        shadeLinearLum: +shadeLin.toFixed(4),
        sunToShadeStops: stops !== null ? +stops.toFixed(2) : null,
        whiteSrgb,
        whiteLinearLum: +lumLinear(whiteSrgb).toFixed(4),
      };
    }
    report.gyms[job.name] = info;
  }

  for (const probe of PROD_PROBES) {
    await page.goto(`${BASE}/?${probe.query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#game-canvas', { state: 'attached', timeout: 45000 });
    await page.waitForFunction(() => {
      const ov = document.getElementById('loading-overlay');
      if (!ov) return true;
      return ov.classList.contains('loading-done') || getComputedStyle(ov).opacity === '0' || getComputedStyle(ov).display === 'none';
    }, { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(1600);
    const data = await page.evaluate(async () => {
      const dts = [];
      let last = performance.now();
      await new Promise((resolve) => {
        let i = 0;
        function tick(now) {
          if (i > 0) dts.push(now - last);
          last = now;
          i++;
          if (i > 20) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      dts.sort((a, b) => a - b);
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      return {
        frameAvgMs: +(dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length)).toFixed(2),
        frameP95Ms: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
        glErr: gl ? gl.getError() : -1,
        probe: typeof window.__PERF_PROBE__ === 'function' ? window.__PERF_PROBE__() : null,
      };
    });
    report.prodProbes[probe.id] = data;
  }

  await ctx.close();
} finally {
  if (browser) await browser.close();
  srv.kill();
}

const reportPath = path.join(OUT, 'report.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(`Saved report to ${reportPath}`);
console.log(JSON.stringify({ errors: report.errors, prodProbes: report.prodProbes }, null, 2));
