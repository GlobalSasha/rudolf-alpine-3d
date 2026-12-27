// Automated look check: five fixed cameras, screenshots, renderer stats and per-feature pixel deltas.
// Serves the existing dist/ build, so run `npm run build` first.
// Env: PORT, BASE_URL (skip the preview server), OUT_DIR, EXTRA_RESPONSIVE=1.
// Exit code: 0 when every scene passes, 1 otherwise.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/aleksandrhvastunov/.npm/_npx/31e32ef8478fbf80/node_modules/playwright/index.mjs');

const REPO = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4195);
const BASE = (process.env.BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, '');
const OUT = path.resolve(process.env.OUT_DIR || path.join(REPO, 'LookReports/latest'));

const COMMON = 'lookcheck=1&hidehud=1&tonemap=aces';
const SCENES = [
  { id: '1_village_square', query: 'scene=yard&weather=sun&cam=village_square' },
  { id: '2_chalet_interior', query: 'scene=chalet&weather=sun&cam=chalet_interior' },
  { id: '3_slope_day', query: 'scene=slope&track=sunnegga&gear=ski&weather=sun&cam=slope_day' },
  { id: '4_slope_night', query: 'scene=slope&track=aurora_night&gear=ski&weather=sun&cam=slope_night' },
  { id: '5_starspire_town', query: 'scene=slope&track=starspire&gear=ski&weather=sun&cam=slope_day' },
];
const RESPONSIVE = [
  { id: 'mobile_portrait_390x844', width: 390, height: 844, query: 'scene=yard&weather=sun&cam=village_square&hidehud=0' },
  { id: 'mobile_landscape_844x390', width: 844, height: 390, query: 'scene=slope&track=sunnegga&gear=ski&weather=sun&hidehud=0' },
  { id: 'tablet_1024x768', width: 1024, height: 768, query: 'scene=yard&weather=sun&cam=village_square&hidehud=0' },
];

const MIN_LIGHTS_DELTA_PCT = 1.0;
const LUM_RANGE = [0.01, 0.9];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let server = null;
function killServer() {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, 'SIGKILL');
  } catch {
    // The process group is already gone.
  }
  server = null;
}
// The server is detached, so Ctrl-C would otherwise leave it holding the port.
process.on('exit', killServer);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

async function responds(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

async function startServer() {
  // Without this, a stale server on the port would be checked instead of the current build.
  if (await responds(`${BASE}/`)) throw new Error(`${BASE} is already in use; set PORT, or BASE_URL to check that server`);
  server = spawn(
    './node_modules/.bin/vite',
    ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { cwd: REPO, detached: true, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  let failure = null;
  server.on('error', (e) => { failure = e.message; });
  server.on('exit', (code) => { failure = `exited with code ${code}`; });
  for (let i = 0; i < 80; i++) {
    if (failure) throw new Error(`Preview server failed: ${failure}`);
    if (await responds(`${BASE}/`)) return;
    await sleep(250);
  }
  throw new Error(`Preview server did not respond at ${BASE} (is dist/ built?)`);
}

/** Resolves to false when the loading overlay never finished. */
async function waitLoaded(page, timeoutMs = 45000) {
  await page.waitForSelector('#game-canvas', { state: 'attached', timeout: 45000 });
  return page.waitForFunction(() => {
    const ov = document.getElementById('loading-overlay');
    if (!ov) return true;
    return ov.classList.contains('loading-done') || getComputedStyle(ov).opacity === '0' || getComputedStyle(ov).display === 'none';
  }, undefined, { timeout: timeoutMs }).then(() => true, () => false);
}

/** Opens a query in its own page, so console errors belong to exactly one scene. */
async function visit(ctx, { id, query }, inspect) {
  const errors = [];
  let data = {};
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  try {
    await page.goto(`${BASE}/?${query}`, { waitUntil: 'domcontentloaded' });
    if (!(await waitLoaded(page))) errors.push('loading overlay did not finish');
    await page.waitForTimeout(1600);
    if (inspect) data = await page.evaluate(sampleFrames);
    await page.screenshot({ path: path.join(OUT, `${id}.png`) });
    if (inspect) Object.assign(data, await page.evaluate(measureLook));
  } catch (e) {
    errors.push(`look_check: ${e.message}`);
  } finally {
    await page.close().catch(() => {});
  }
  return { id, query, errors, ...data };
}

// Runs in the page.
async function sampleFrames() {
  const deltas = [];
  await new Promise((resolve) => {
    let last = null;
    function tick(now) {
      if (last !== null) deltas.push(now - last);
      last = now;
      if (deltas.length >= 20) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  deltas.sort((a, b) => a - b);
  return {
    frameAvgMs: +(deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2),
    frameP95Ms: +deltas[Math.ceil(deltas.length * 0.95) - 1].toFixed(2),
  };
}

// Runs in the page. Fully synchronous on purpose: no game frame can advance between two samples,
// and the canvas is still readable after renderOnce() without preserveDrawingBuffer.
function measureLook() {
  const look = window.__LOOK_CHECK__;
  if (!look) return { probe: false };
  // Read before the toggles: they compile extra shader variants.
  const { mode, sceneCalls, sceneTriangles, programs, glErr } = look.getStats();

  const W = 160, H = 90;
  const canvas = document.querySelector('#game-canvas');
  const small = document.createElement('canvas');
  small.width = W;
  small.height = H;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  const sample = () => {
    look.renderOnce();
    ctx.drawImage(canvas, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H);
    for (let i = 0; i < lum.length; i++) {
      lum[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
    }
    return lum;
  };

  const baseline = sample();
  const deltaPct = (lum) => {
    let changed = 0;
    for (let i = 0; i < lum.length; i++) if (Math.abs(lum[i] - baseline[i]) > 0.008) changed++;
    return +((100 * changed) / lum.length).toFixed(2);
  };
  const without = (setter) => {
    look[setter](false);
    try {
      return deltaPct(sample());
    } finally {
      look[setter](true);
    }
  };

  return {
    probe: true,
    mode, sceneCalls, sceneTriangles, programs, glErr,
    avgLum: +(baseline.reduce((a, b) => a + b, 0) / baseline.length).toFixed(4),
    lightsDeltaPct: without('setLightsEnabled'),
    shadowsDeltaPct: without('setShadowsEnabled'),
    normalDeltaPct: without('setNormalMapsEnabled'),
    roughnessDeltaPct: without('setRoughnessMapsEnabled'),
    // Control: should be ~0. Otherwise a toggle was not restored or the render is not repeatable,
    // and the deltas above are inflated by the same amount.
    restoredDeltaPct: deltaPct(sample()),
  };
}

function judge(scene) {
  const reasons = [];
  if (scene.errors.length) reasons.push(`${scene.errors.length} error(s)`);
  if (scene.probe === false) reasons.push('window.__LOOK_CHECK__ is missing (stale dist/?)');
  if (scene.probe) {
    if (scene.glErr !== 0) reasons.push(`glErr ${scene.glErr}`);
    if (!(scene.lightsDeltaPct > MIN_LIGHTS_DELTA_PCT)) reasons.push(`lightsDeltaPct ${scene.lightsDeltaPct} <= ${MIN_LIGHTS_DELTA_PCT}`);
    if (!(scene.avgLum >= LUM_RANGE[0] && scene.avgLum <= LUM_RANGE[1])) reasons.push(`avgLum ${scene.avgLum} outside [${LUM_RANGE}]`);
  }
  return { ...scene, status: reasons.length ? 'FAIL' : 'PASS', reasons };
}

const COLUMNS = [
  'id', 'status', 'avgLum', 'lightsDeltaPct', 'shadowsDeltaPct', 'normalDeltaPct', 'roughnessDeltaPct', 'restoredDeltaPct',
  'programs', 'sceneCalls', 'sceneTriangles', 'glErr', 'frameAvgMs', 'frameP95Ms',
];
function markdownTable(scenes) {
  const row = (cells) => `| ${cells.join(' | ')} |`;
  return [
    row(COLUMNS),
    row(COLUMNS.map(() => '---')),
    ...scenes.map((s) => row(COLUMNS.map((c) => s[c] ?? '—'))),
  ].join('\n');
}

function problems(report) {
  return [...report.scenes, ...report.responsive]
    .filter((s) => s.status === 'FAIL')
    .flatMap((s) => [`- ${s.id}: ${s.reasons.join('; ')}`, ...s.errors.map((e) => `  - ${e.replace(/\s+/g, ' ')}`)])
    .join('\n');
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true });
  if (!process.env.BASE_URL) await startServer();
  const report = { generatedAt: new Date().toISOString(), base: BASE, out: OUT, status: 'FAIL', scenes: [], responsive: [] };
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--use-angle=metal', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    for (const scene of SCENES) {
      report.scenes.push(judge(await visit(ctx, { ...scene, query: `${scene.query}&${COMMON}` }, true)));
    }
    if (process.env.EXTRA_RESPONSIVE === '1') {
      for (const { width, height, ...shot } of RESPONSIVE) {
        // Touch emulation makes the game pick its mobile HUD and quality tier, as on a real device.
        const touchCtx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
        report.responsive.push(judge(await visit(touchCtx, shot, false)));
      }
    }
  } finally {
    // process.exit() below reaps Chrome if a graceful close stalls.
    if (browser) await Promise.race([browser.close().catch(() => {}), sleep(10000)]);
  }

  const passed = [...report.scenes, ...report.responsive].every((s) => s.status === 'PASS');
  report.status = passed ? 'PASS' : 'FAIL';
  const summary = [markdownTable(report.scenes), problems(report)].filter(Boolean).join('\n\n');
  const responsive = report.responsive.map((s) => `- ${s.id}.png: ${s.status}`).join('\n');
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(OUT, 'report.md'),
    [`# Look check: ${report.status}`, `${report.generatedAt} · ${BASE}`, summary, responsive].filter(Boolean).join('\n\n') + '\n',
  );
  console.log([summary, responsive, `${report.status} · ${path.join(OUT, 'report.json')}`].filter(Boolean).join('\n\n'));
  return passed ? 0 : 1;
}

let exitCode = 1;
try {
  exitCode = await run();
} catch (e) {
  console.error(`look_check failed: ${e.message}`);
} finally {
  killServer();
}
process.exit(exitCode);
