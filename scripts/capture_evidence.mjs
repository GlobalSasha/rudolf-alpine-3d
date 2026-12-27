import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/aleksandrhvastunov/.npm/_npx/31e32ef8478fbf80/node_modules/playwright/index.mjs');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4187';
const OUT = process.env.OUT_DIR || '/Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/evidence';
fs.mkdirSync(OUT, { recursive: true });

const CAMERAS = [
  { id: '1_hero_closeup', query: 'scene=yard&weather=sun&cam=hero_closeup&hidehud=1' },
  { id: '2_chalet_interior', query: 'scene=chalet&weather=sun&cam=chalet_interior&hidehud=1' },
  { id: '3_village_square', query: 'scene=yard&weather=sun&cam=village_square&hidehud=1' },
  { id: '4_pub_closeup', query: 'scene=yard&weather=sun&cam=pub_closeup&hidehud=1' },
  { id: '5_slope_day', query: 'scene=slope&track=sunnegga&gear=ski&weather=sun&cam=slope_day&hidehud=1' },
  { id: '6_slope_night', query: 'scene=slope&track=aurora_night&gear=ski&weather=sun&cam=slope_night&hidehud=1' },
];

const ACES_ONLY = process.env.ACES_ONLY === '1';

const JOBS = [
  ...CAMERAS.map((c) => ({ name: `aces_${c.id}.png`, query: `${c.query}&tonemap=aces` })),
  ...(ACES_ONLY ? [] : CAMERAS.map((c) => ({ name: `agx_${c.id}.png`, query: `${c.query}&tonemap=agx&env=1.05` }))),
  { name: 'lookdev_clay_village.png', query: 'scene=yard&weather=sun&cam=village_square&hidehud=1&lookdev=clay' },
  { name: 'lookdev_shiny_hero.png', query: 'scene=yard&weather=sun&cam=hero_closeup&hidehud=1&lookdev=shiny' },
  { name: 'lookdev_shiny_pub.png', query: 'scene=yard&weather=sun&cam=pub_closeup&hidehud=1&lookdev=shiny' },
  { name: 'lookdev_rough_pub.png', query: 'scene=yard&weather=sun&cam=pub_closeup&hidehud=1&lookdev=roughness' },
  { name: 'lookdev_rough_chalet.png', query: 'scene=chalet&weather=sun&cam=chalet_interior&hidehud=1&lookdev=roughness' },
];

async function waitLoaded(page, timeoutMs = 45000) {
  await page.waitForSelector('#game-canvas', { state: 'attached', timeout: 45000 });
  await page.waitForFunction(() => {
    const ov = document.getElementById('loading-overlay');
    if (!ov) return true;
    return ov.classList.contains('loading-done') || getComputedStyle(ov).opacity === '0' || getComputedStyle(ov).display === 'none';
  }, { timeout: timeoutMs }).catch(() => {});
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const report = { base: BASE, out: OUT, errors: [], shots: {} };

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.errors.push(m.text()); });
  page.on('pageerror', (e) => report.errors.push('pageerror: ' + e.message));

  for (const job of JOBS) {
    await page.goto(`${BASE}/?${job.query}`, { waitUntil: 'domcontentloaded' });
    await waitLoaded(page);
    await page.waitForTimeout(1600);
    const metrics = await page.evaluate(async () => {
      const dts = [];
      let last = performance.now();
      await new Promise((resolve) => {
        let i = 0;
        function tick(now) {
          if (i > 0) dts.push(now - last);
          last = now;
          i++;
          if (i > 12) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      const avg = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
      return { frameAvgMs: +avg.toFixed(2), glErr: gl ? gl.getError() : -1 };
    });
    const outPath = path.join(OUT, job.name);
    await page.screenshot({ path: outPath });
    report.shots[job.name] = metrics;
  }

  await ctx.close();
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
