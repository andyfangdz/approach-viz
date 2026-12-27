// Browser smoke test of the built web app.
//
// Starts `next start` on the built app and the local SQLite database (or uses
// --base-url), opens an approach scene, a TRACON scope in 2D and the same
// scope in 3D in headless Chromium (SwiftShader WebGL), and fails when a page
// throws, logs a console error (worker and shader failures are logged that
// way), gets an error response from the app, or leaves the scene unrendered.
// Live traffic and weather come from their upstream services, so a 5xx from
// those routes is reported but does not fail the run.
//
//   npx next build && npm run test:smoke:app
//
// Options:
//   --base-url <url>      Test a server that is already running instead.
//   --chromium <path>     Chromium executable (default: APPROACHVIZ_CHROMIUM_PATH,
//                         else the first of chromium / chromium-browser /
//                         google-chrome / google-chrome-stable on PATH).
//   --out <dir>           Screenshot directory (default: .tmp/app-smoke).

import { spawn, type ChildProcess } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { delimiter, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright-core';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const CHROMIUM_CANDIDATES = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable'
];
const VIEWPORT = { width: 1280, height: 800 };
const SERVER_START_TIMEOUT_MS = 60_000;
const SCENE_TIMEOUT_MS = 90_000;
// Routes whose data comes from live upstream services (the runtime, ADS-B
// Exchange, R2). Their 5xx answers mean the upstream is down, not the app.
const LIVE_DATA_ROUTES = ['/api/traffic/', '/api/weather/'];
// Only served by Vercel's own hosting.
const VERCEL_ONLY_PATHS = ['/_vercel/'];

function fail(message: string): never {
  console.error(`app smoke: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Server and browser
// ---------------------------------------------------------------------------

function isAddressInfo(address: string | AddressInfo): address is AddressInfo {
  return typeof address !== 'string';
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || !isAddressInfo(address)) reject(new Error('no port'));
        else resolvePort(address.port);
      });
    });
  });
}

async function startServer(): Promise<{ baseUrl: string; child: ChildProcess }> {
  for (const required of ['.next/BUILD_ID', 'data/approach-viz.sqlite']) {
    await access(join(REPO_ROOT, required)).catch(() =>
      fail(`${required} is missing; run npm run prepare-data and npx next build first`)
    );
  }
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    join(REPO_ROOT, 'node_modules', '.bin', 'next'),
    ['start', '-p', String(port), '-H', '127.0.0.1'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'] }
  );
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) fail(`next start exited early (${child.exitCode})`);
    const ready = await fetch(baseUrl).then(
      (response) => response.ok,
      () => false
    );
    if (ready) return { baseUrl, child };
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  child.kill();
  fail(`next start did not answer within ${SERVER_START_TIMEOUT_MS / 1000} s`);
}

async function findChromium(explicit: string | undefined): Promise<string> {
  const fromEnv = explicit ?? process.env.APPROACHVIZ_CHROMIUM_PATH;
  if (fromEnv !== undefined) {
    await access(fromEnv).catch(() => fail(`Chromium executable not found at ${fromEnv}`));
    return fromEnv;
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const name of CHROMIUM_CANDIDATES) {
      const candidate = join(dir, name);
      const found = await access(candidate).then(
        () => true,
        () => false
      );
      if (found) return candidate;
    }
  }
  fail(
    `no Chromium found; pass --chromium <path> or set APPROACHVIZ_CHROMIUM_PATH (looked for ${CHROMIUM_CANDIDATES.join(', ')} on PATH)`
  );
}

async function launchBrowser(executable: string): Promise<Browser> {
  return chromium.launch({
    executablePath: executable,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  });
}

// ---------------------------------------------------------------------------
// Page problems
// ---------------------------------------------------------------------------

interface PageReport {
  errors: string[];
  warnings: string[];
}

function watchPage(page: Page, baseUrl: string): PageReport {
  const report: PageReport = { errors: [], warnings: [] };
  const origin = new URL(baseUrl).origin;
  page.on('pageerror', (error) =>
    report.errors.push(
      `uncaught: ${error.stack || error.message || String(error) || '(no message)'}`
    )
  );
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // The browser logs every error response this way; responses are judged below.
    if (text.startsWith('Failed to load resource')) return;
    report.errors.push(`console.error: ${text}`);
  });
  page.on('response', (response) => {
    const status = response.status();
    if (status < 400) return;
    const url = new URL(response.url());
    const line = `HTTP ${status} ${url.pathname}${url.search}`;
    if (url.origin !== origin) {
      report.warnings.push(`${line} (${url.origin})`);
    } else if (VERCEL_ONLY_PATHS.some((path) => url.pathname.startsWith(path))) {
      return;
    } else if (status >= 500 && LIVE_DATA_ROUTES.some((path) => url.pathname.startsWith(path))) {
      report.warnings.push(`${line} (live upstream)`);
    } else {
      report.errors.push(line);
    }
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && !VERCEL_ONLY_PATHS.some((path) => url.pathname.startsWith(path))) {
      report.errors.push(`request failed: ${url.pathname} (${request.failure()?.errorText})`);
    }
  });
  return report;
}

// ---------------------------------------------------------------------------
// Canvas pixels
// ---------------------------------------------------------------------------

interface PixelCounts {
  /** Any channel above 40: something was drawn. */
  lit: number;
  /** Final approach tube (#00ff88, shaded). */
  final: number;
  /** Missed approach tube (#ff4444, shaded). */
  missed: number;
  /** Neutral gray/white: range rings, video map lines, labels. */
  gray: number;
}

const HIDE_OVERLAYS_CSS =
  '*:not(canvas) { visibility: hidden !important; } canvas { visibility: visible !important; }';

/** Counts pixel classes in a screenshot of the WebGL canvas alone, without DOM overlays. */
async function canvasPixels(page: Page): Promise<{ counts: PixelCounts; png: Buffer }> {
  const style = await page.addStyleTag({ content: HIDE_OVERLAYS_CSS });
  const png = await page.screenshot();
  await style.evaluate((element) => element.parentNode?.removeChild(element));
  const counts = await page.evaluate(async (base64): Promise<PixelCounts> => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2D context');
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, image.width, image.height).data;
    const result = { lit: 0, final: 0, missed: 0, gray: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      if (max > 40) result.lit += 1;
      if (g > 120 && r < 0.45 * g && b > 0.25 * g && b < 0.8 * g) result.final += 1;
      if (r > 120 && g < 0.5 * r && b < 0.5 * r) result.missed += 1;
      if (max > 70 && max - Math.min(r, g, b) < 25) result.gray += 1;
    }
    return result;
  }, png.toString('base64'));
  return { counts, png };
}

/** Polls the canvas until `ready` accepts it, then returns that frame. */
async function waitForCanvas(
  page: Page,
  description: string,
  ready: (counts: PixelCounts) => boolean
): Promise<{ counts: PixelCounts; png: Buffer }> {
  const deadline = Date.now() + SCENE_TIMEOUT_MS;
  let last = await canvasPixels(page);
  while (!ready(last.counts)) {
    if (Date.now() > deadline) {
      throw new Error(
        `${description} not rendered within ${SCENE_TIMEOUT_MS / 1000} s (pixels: ${JSON.stringify(last.counts)})`
      );
    }
    await page.waitForTimeout(1000);
    last = await canvasPixels(page);
  }
  return last;
}

/**
 * Fraction of the neutral gray pixels in `before` (range rings and video maps
 * on the scope) that are no longer gray in `after`. Moving traffic and data
 * blocks barely change it; re-projecting the maps changes most of it.
 */
async function grayMovedFraction(page: Page, before: Buffer, after: Buffer): Promise<number> {
  return page.evaluate(
    async ([a, b]) => {
      // Anonymous callbacks only: tsx wraps named functions in a helper the page lacks.
      const [first, second] = await Promise.all(
        [a, b].map(async (base64) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d');
          if (context === null) throw new Error('no 2D context');
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        })
      );
      if (first.length !== second.length) throw new Error('screenshot sizes differ');
      // Inline gray test (same as PixelCounts.gray): see the note above on named functions.
      let gray = 0;
      let moved = 0;
      for (let i = 0; i < first.length; i += 4) {
        const max1 = Math.max(first[i], first[i + 1], first[i + 2]);
        if (max1 <= 70 || max1 - Math.min(first[i], first[i + 1], first[i + 2]) >= 25) continue;
        gray += 1;
        const max2 = Math.max(second[i], second[i + 1], second[i + 2]);
        if (max2 <= 70 || max2 - Math.min(second[i], second[i + 1], second[i + 2]) >= 25)
          moved += 1;
      }
      return gray === 0 ? 0 : moved / gray;
    },
    [before.toString('base64'), after.toString('base64')]
  );
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  run: (page: Page, baseUrl: string) => Promise<PixelCounts>;
}

const MIN_PATH_PIXELS = 300;
const MIN_SCOPE_GRAY_PIXELS = 2000;
const MIN_LIT_FRACTION = 0.01;
// Share of the 2D scope's gray map pixels that must move when it switches to 3D.
const MIN_VIEW_CHANGE_FRACTION = 0.5;
const litEnough = (counts: PixelCounts) =>
  counts.lit >= MIN_LIT_FRACTION * VIEWPORT.width * VIEWPORT.height;

const SCENARIOS: Scenario[] = [
  {
    // KSBS R32-Z is a configured default that survives FAA removal through
    // its historical fixture, so this URL resolves on every CIFP cycle.
    name: 'approach-ksbs-r32z',
    async run(page, baseUrl) {
      await page.goto(`${baseUrl}/KSBS/R32-Z`);
      await page.getByText('RNAV RWY 32-Z (R32-Z)').first().waitFor();
      await page.getByText('MINIMUMS').waitFor();
      const frame = await waitForCanvas(
        page,
        'approach path and terrain',
        (counts) =>
          litEnough(counts) &&
          counts.final >= MIN_PATH_PIXELS &&
          counts.missed >= MIN_PATH_PIXELS / 3
      );
      return frame.counts;
    }
  },
  {
    name: 'tracon-n90-2d',
    async run(page, baseUrl) {
      await page.goto(`${baseUrl}/?view=tracon-2d&tracon=N90`);
      await page.getByRole('toolbar', { name: 'STARS display controls' }).waitFor();
      await page.getByLabel('System status').getByText(/ N90$/).waitFor();
      const frame = await waitForCanvas(
        page,
        'TRACON scope',
        (counts) => litEnough(counts) && counts.gray >= MIN_SCOPE_GRAY_PIXELS
      );
      return frame.counts;
    }
  },
  {
    name: 'tracon-n90-3d',
    async run(page, baseUrl) {
      await page.goto(`${baseUrl}/?view=tracon-2d&tracon=N90`);
      await page.getByRole('toolbar', { name: 'STARS display controls' }).waitFor();
      const scope = await waitForCanvas(
        page,
        'TRACON scope before switching to 3D',
        (counts) => litEnough(counts) && counts.gray >= MIN_SCOPE_GRAY_PIXELS
      );
      await page.getByRole('button', { name: /VIEW\s*3D/ }).click();
      await page.waitForURL(/view=tracon-3d/);
      // The URL alone does not prove the canvas left the 2D scope: wait for
      // the perspective view to redraw most of the frame.
      const deadline = Date.now() + SCENE_TIMEOUT_MS;
      for (;;) {
        const frame = await waitForCanvas(page, 'TRACON 3D view', litEnough);
        const changed = await grayMovedFraction(page, scope.png, frame.png);
        if (changed >= MIN_VIEW_CHANGE_FRACTION) {
          console.log(
            `tracon-n90-3d: ${(changed * 100).toFixed(1)}% of the 2D scope's map pixels moved`
          );
          return frame.counts;
        }
        if (Date.now() > deadline) {
          throw new Error(
            `TRACON 3D view still matches the 2D scope after ${SCENE_TIMEOUT_MS / 1000} s (${(changed * 100).toFixed(1)}% of the map pixels moved)`
          );
        }
        await page.waitForTimeout(1000);
      }
    }
  }
];

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'base-url': { type: 'string' },
      chromium: { type: 'string' },
      out: { type: 'string' }
    }
  });
  const outDir = resolve(values.out ?? join(REPO_ROOT, '.tmp', 'app-smoke'));
  await mkdir(outDir, { recursive: true });

  const executable = await findChromium(values.chromium);
  const server = values['base-url'] === undefined ? await startServer() : null;
  const baseUrl = values['base-url'] ?? server?.baseUrl ?? fail('no server');
  const failures: string[] = [];
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(executable);
    for (const scenario of SCENARIOS) {
      const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const report = watchPage(page, baseUrl);
      const started = Date.now();
      try {
        const counts = await scenario.run(page, baseUrl);
        // Let late worker results and requests report before judging the page.
        await page.waitForTimeout(2000);
        console.log(
          `${scenario.name}: rendered in ${((Date.now() - started) / 1000).toFixed(1)} s ${JSON.stringify(counts)}`
        );
      } catch (error) {
        report.errors.push(error instanceof Error ? error.message : String(error));
      }
      await page.screenshot({ path: join(outDir, `${scenario.name}.png`) }).catch(() => {});
      for (const warning of report.warnings) console.log(`${scenario.name}: warning: ${warning}`);
      for (const error of report.errors) failures.push(`${scenario.name}: ${error}`);
      await context.close();
    }
  } finally {
    await browser?.close();
    server?.child.kill();
  }
  console.log(`screenshots in ${outDir}`);
  if (failures.length > 0) fail(`${failures.length} problem(s):\n${failures.join('\n')}`);
  console.log('app smoke: passed');
}

await main();
