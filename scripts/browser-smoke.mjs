import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';

const pools = JSON.parse(await readFile(new URL('../core/pools.json', import.meta.url), 'utf8'));
const providerIds = ['dexscreener', 'geckoterminal', 'dexpaprika'];
let server;
let browser;
let origin;
let localData;

before(async () => {
  localData = await mkdtemp(join(tmpdir(), 'dex-pool-smoke-'));
  await writeFile(join(localData, 'disagreement-inbox-v1.json'), '{ "events": null }');
  server = spawn('dotnet', ['bin/Release/net10.0/project.dll'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, ASPNETCORE_URLS: 'http://127.0.0.1:0', SITE_URL: 'https://dex-pool-explorer.example',
      ASPNETCORE_FORWARDEDHEADERS_ENABLED: 'false', DEX_GAP_COLLECTOR_ENABLED: 'false',
      DEX_LOCAL_DATA_DIRECTORY: localData },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  origin = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('Local app did not start. Run npm run build first.')), 12_000);
    server.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      const listening = /Now listening on: (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (listening) {
        clearTimeout(timeout);
        resolve(listening[1]);
      }
    });
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error(`The app exited with code ${code}. Run npm run build first.`));
    });
  });
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_HEADLESS_SHELL || undefined });
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    server?.kill('SIGTERM');
    if (localData) await rm(localData, { recursive: true, force: true });
  }
});

test('one click opens the portfolio sample with every API unavailable', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true });
  try {
    const calls = [];
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/api/**', route => {
      calls.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 503, json: { error: 'Offline in smoke test' } });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Try a sample comparison' }).press('Enter');
    const swap = page.getByRole('region', { name: 'Recorded on-chain swap' });
    await swap.getByRole('link', { name: /BaseScan/ }).waitFor();
    assert.match(await swap.innerText(), /USDC per WETH[\s\S]+UTC[\s\S]+Block/);
    assert.ok(await page.getByText('Last successful (stale) · Out of credits', { exact: true }).isVisible());
    assert.equal(await page.getByRole('button', { name: 'Replay', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator(':focus').innerText(), 'WETH / USDC');
    await page.getByRole('link', { name: 'See cross-network gap history' }).press('Enter');
    assert.match(page.url(), /#replay-gap-history$/);
    const gapHistory = page.getByRole('region', { name: 'Gap history', exact: true });
    assert.ok(await gapHistory.getByText('24 sample snapshots', { exact: true }).isVisible());
    const gapTable = gapHistory.getByRole('table');
    assert.match(await gapTable.getByRole('row', { name: /DexPaprika/ }).innerText(), /DexPaprika\s+—\s+—/);
    const gapSlider = gapHistory.getByRole('slider', { name: 'Inspect gap snapshot' });
    assert.equal(await gapSlider.inputValue(), '23');
    const gapMarker = gapHistory.getByRole('button', { name: 'Widest gap on the history chart' });
    const widestGap = gapHistory.getByRole('status').filter({
      has: page.getByRole('heading', { name: 'Widest network gap' }),
    });
    await gapMarker.tap();
    assert.equal(await gapSlider.inputValue(), '9');
    assert.match(await widestGap.innerText(), /10:50:00 UTC · GeckoTerminal · -\$24\.00 \(-1\.6693%\)/);
    assert.ok(await widestGap.getByText('Ethereum $1,437.70 · Base $1,413.70 · Ethereum was higher').isVisible());
    await gapSlider.press('End');
    await gapHistory.getByRole('button', { name: 'Percentage gap', exact: true }).click();
    await gapHistory.getByRole('button', { name: 'Inspect widest gap' }).press('Enter');
    assert.equal(await gapSlider.inputValue(), '9');
    assert.ok(await widestGap.isVisible());
    assert.ok(await gapHistory.evaluate(element => element.scrollWidth <= element.clientWidth));
    assert.equal(await gapHistory.getByRole('button', { name: 'Inspect this gap' }).count(), 0);
    await page.getByRole('link', { name: 'See provider disagreement over time' }).click();
    const disagreement = page.getByRole('region', { name: 'Provider disagreement' });
    assert.match(page.url(), /#replay-provider-disagreement$/);
    assert.ok(await disagreement.getByText('21 of 24', { exact: true }).isVisible());
    assert.equal(await disagreement.getByRole('img').count(), 2);
    assert.ok(await disagreement.getByText('Incomplete capture', { exact: true }).isVisible());
    const slider = disagreement.getByRole('slider', { name: 'Inspect capture' });
    const marker = disagreement.getByRole('button', { name: 'Largest disagreement on the price spread chart' });
    await marker.tap();
    assert.ok(await disagreement.getByText(/GeckoTerminal reported the highest price at \$1,413\.70/).isVisible());
    assert.ok(await disagreement.getByText(/DEX Screener reported the lowest price at \$1,396\.65/).isVisible());
    assert.ok(await disagreement.getByText(/^\$17\.05 \(1\.2134%\)$/).isVisible());
    await slider.press('Home');
    assert.ok(await disagreement.getByText('0 of 1', { exact: true }).isVisible());
    await disagreement.getByRole('button', { name: 'Inspect largest disagreement' }).press('Enter');
    assert.ok(await disagreement.getByRole('heading', { name: 'Largest disagreement' }).isVisible());
    await slider.press('Home');
    for (let i = 0; i < 9; i++) await slider.press('ArrowRight');
    assert.ok(await disagreement.getByText('4 of 9', { exact: true }).isVisible());
    assert.ok(await disagreement.getByText(/^\$17\.05 · /).isVisible());
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key =>
      key.startsWith('dex-pool-explorer:') || key.startsWith('dex-network-gaps:'))), false);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('link', { name: 'See cross-network gap history' }).click();
    await gapMarker.click();
    assert.ok(await widestGap.isVisible());
    const gapCanvas = gapHistory.getByRole('img');
    await gapCanvas.hover({ position: { x: 90, y: 50 } });
    assert.equal(await gapSlider.inputValue(), '9');
    await gapCanvas.click({ position: { x: 90, y: 50 } });
    assert.equal(await gapSlider.inputValue(), '0');
    await gapHistory.getByRole('button', { name: 'Inspect widest gap' }).press('Enter');
    assert.equal(await gapSlider.inputValue(), '9');
    assert.ok(calls.every(path => path === '/api/pools/weth-usdc-005'));
    await page.getByRole('button', { name: 'Open live comparison', exact: true }).press('Enter');
    const liveHeading = page.getByRole('heading', { name: 'Cross-network comparison' });
    await liveHeading.waitFor();
    assert.equal(await page.locator(':focus').innerText(), 'Cross-network comparison');
    const navigation = page.getByRole('navigation', { name: 'Explorer view' });
    assert.ok(await navigation.evaluate(element => element.getBoundingClientRect().top === 0));
    assert.deepEqual(pageErrors, []);
  } finally {
    await page.close();
  }
});

function snapshot(pool, refreshed) {
  const capturedAt = new Date(Date.now() - (refreshed ? 0 : 10_000)).toISOString();
  const basePrice = pool.network === 'base' ? 1520 : 1500;
  return {
    pool, capturedAt,
    readings: providerIds.map((provider, index) => {
      const reading = {
        provider, fetchedAt: capturedAt, price: basePrice + index + (refreshed ? 20 : 0),
        liquidity: 10_000 + index, volume: 5_000 + index,
      };
      return refreshed && provider === 'geckoterminal' ? {
        ...reading, price: null, liquidity: null, volume: null, error: 'Rate limited', errorCode: 'rate_limited',
        retryAt: new Date(Date.now() + 60_000).toISOString(),
      } : reading;
    }),
  };
}

test('one rate-limited feed stays stale while other feeds update and evidence remains inspectable', async () => {
  const page = await browser.newPage();
  let refreshed = false;
  try {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/gap-evidence/')) return route.fulfill({ json: {
        hourStartsAt: '2026-12-20T19:00:00Z',
        geckoTerminal: { items: [], error: 'GeckoTerminal is rate limited.' },
        dexPaprika: { items: [{ close: 1520, volume: 5000 }] },
        nearestSwap: null, swapNote: 'No matching swap was returned.',
      } });
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) && item.network === url.searchParams.get('network'));
      return pool ? route.fulfill({ json: snapshot(pool, refreshed) }) : route.fulfill({ status: 503 });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Try a sample comparison' }).click();
    await page.getByRole('button', { name: 'Compare these pools live' }).press('Enter');
    const heading = page.getByRole('heading', { name: 'Cross-network comparison' });
    await heading.waitFor();
    assert.equal(await page.locator(':focus').innerText(), 'Cross-network comparison');
    assert.equal(await page.getByRole('button', { name: 'Price', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.getByText('Change pools', { exact: true }).click();
    assert.equal(await page.getByRole('region', { name: 'Left network' }).getByLabel('Preset pools').inputValue(), 'weth-usdc-030');
    assert.equal(await page.getByRole('region', { name: 'Right network' }).getByLabel('Preset pools').inputValue(), 'base-weth-usdc-030');
    const matrix = page.getByRole('table', { name: /WETH price on Ethereum and Base/ });
    await matrix.getByText('$1,500.00', { exact: true }).waitFor();
    refreshed = true;
    await page.getByRole('button', { name: 'Refresh readings', exact: true }).click();
    await matrix.getByRole('row', { name: /DEX Screener/ }).getByText('$1,520.00', { exact: true }).waitFor();
    await matrix.getByRole('row', { name: /DexPaprika/ }).getByText('$1,522.00', { exact: true }).waitFor();
    const limited = matrix.getByRole('row', { name: /GeckoTerminal/ });
    await limited.getByText(/Rate limited/).first().waitFor();
    assert.match(await limited.innerText(), /Last successful/);
    assert.match(await limited.innerText(), /\$1,501\.00/);
    await page.getByRole('button', { name: 'Inspect this gap' }).click();
    const inspection = page.getByRole('region', { name: 'Gap investigation' });
    await inspection.getByText('GeckoTerminal is rate limited.', { exact: true }).first().waitFor();
    await inspection.getByText(/\$1,520\.00 close/).first().waitFor();
    const reportLink = await inspection.getByRole('link', { name: 'Open shareable gap report' }).getAttribute('href');
    assert.match(reportLink, /^\/gap-report#report=/);
    const archive = await browser.newPage({ viewport: { width: 320, height: 740 } });
    try {
      const requests = [];
      await archive.route('**/api/**', route => {
        requests.push(route.request().url());
        return route.fulfill({ status: 503 });
      });
      await archive.goto(new URL(reportLink, origin).href);
      const readings = archive.getByRole('region', { name: 'Archived readings' });
      await readings.getByRole('button', { name: 'Show full precision' }).click();
      assert.match(await readings.getByRole('row', { name: /GeckoTerminal/ }).innerText(), /Last successful \(stale\)/);
      await archive.getByRole('region', { name: 'Archived evidence' }).getByText(/\$1,520\.00 close/).first().waitFor();
      assert.equal(requests.length, 0);
      assert.ok(await archive.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await archive.goto(new URL('/gap-report#report=broken', origin).href);
      await archive.getByRole('heading', { name: 'Gap report unavailable' }).waitFor();
    } finally {
      await archive.close();
    }

    await page.setViewportSize({ width: 320, height: 740 });
    assert.ok(await inspection.evaluate(element => element.scrollWidth <= element.clientWidth));
    const reliability = page.getByRole('region', { name: 'Provider reliability' });
    await reliability.getByText(/1 stale · 1 rate limited/).first().waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Compare networks' }).click();
    await reliability.getByText(/observation/).first().waitFor();
  } finally {
    await page.close();
  }
});

test('Trade Evidence opens its saved pool routes and shows on-chain readings', async () => {
  const page = await browser.newPage();
  const pool = pools.find(item => item.id === 'weth-usdc-005');
  try {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === `/api/pools/${pool.address}/on-chain-swap`) return route.fulfill({ json: {
        swap: {
          priceUsdcPerWeth: 1500.25, blockNumber: 26673558, blockTime: '2026-12-20T19:03:11Z',
          transactionHash: '0x903a157e70f24f78f79dd1f13ca37fb6338b2ab4100815c5b3f2ef6f0b6097d7',
        },
      } });
      if (url.pathname === `/api/pools/${pool.address}/evidence`) return route.fulfill({ json: {
        fetchedAt: '2026-12-20T19:05:00Z', windowEnd: '2026-12-20T19:00:00Z',
        candles: { items: [{ startsAt: '2026-12-20T18:00:00Z', close: 1500, volume: 10000 }] },
        dexPaprikaCandles: { items: [] }, swaps: { items: [] },
      } });
      return route.fulfill({ json: snapshot(pool, false) });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'View trade evidence' }).click();
    const evidence = page.getByRole('region', { name: 'Trade evidence' });
    await evidence.getByRole('img', { name: /Hourly WETH close prices/ }).waitFor();
    const onChain = evidence.getByRole('region', { name: 'On-chain swap' });
    await onChain.getByRole('link', { name: /Etherscan/ }).waitFor();
    assert.match(await onChain.innerText(), /1,500\.25 USDC per WETH/);
  } finally {
    await page.close();
  }
});

test('each chart animates on its first viewport entry and remembers a reopened view', async () => {
  const pool = pools.find(item => item.id === 'weth-usdc-005');
  const trackEntrances = page => page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.chartEntrances = [];
    Element.prototype.animate = function (frames, options) {
      window.chartEntrances.push(this.getAttribute('aria-label') ?? this.className);
      return animate.call(this, frames, options);
    };
  });
  const routeDemo = page => page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/evidence')) return route.fulfill({ json: {
      fetchedAt: '2026-12-20T19:05:00Z', windowEnd: '2026-12-20T19:00:00Z',
      candles: { items: [{ startsAt: '2026-12-20T18:00:00Z', close: 1500, volume: 10000 }] },
      dexPaprikaCandles: { items: [] }, swaps: { items: [] },
    } });
    const data = snapshot(pool, false);
    data.readings.forEach(item => {
      item.trades = { '5m': { buys: 4, sells: 2 }, '1h': { buys: 12, sells: 9 } };
    });
    return route.fulfill({ json: data });
  });
  const log = page => page.evaluate(() => window.chartEntrances);
  const awaitCount = (page, label, count) => page.waitForFunction(([starts, min]) =>
    window.chartEntrances.filter(item => typeof item === 'string' && item.startsWith(starts)).length >= min, [label, count], { timeout: 5000 });
  const center = async chart => {
    await chart.waitFor();
    await chart.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  };
  const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const page = await browser.newPage({ viewport: { width: 375, height: 330 } });
  try {
    await trackEntrances(page);
    await routeDemo(page);
    await page.goto(origin);
    await center(page.locator('.snapshot-chart'));
    await awaitCount(page, 'plot-fill', 3);
    await page.getByRole('button', { name: 'Buy vs. Sell' }).click();
    await center(page.locator('.trade-chart'));
    await awaitCount(page, 'trade-fill', 6);
    await page.getByRole('button', { name: '5m', exact: true }).click();
    await center(page.locator('.trade-chart'));
    await awaitCount(page, 'trade-fill', 12);
    await page.getByRole('button', { name: '1h', exact: true }).click();
    await center(page.locator('.trade-chart'));
    await settle(page);
    assert.equal((await log(page)).filter(item => item === 'trade-fill').length, 12);
    await page.getByRole('button', { name: 'Snapshot', exact: true }).click();
    await center(page.locator('.snapshot-chart'));
    await settle(page);
    assert.equal((await log(page)).filter(item => item === 'plot-fill').length, 3);

    await page.getByRole('button', { name: 'View trade evidence' }).click();
    const price = page.getByRole('img', { name: /Hourly WETH close prices/ });
    const volume = page.getByRole('img', { name: /Hourly pool volume/ });
    await center(price);
    await awaitCount(page, 'Hourly WETH close prices', 1);
    assert.ok(!(await log(page)).some(item => item.startsWith('Hourly pool volume')));
    await center(volume);
    await awaitCount(page, 'Hourly pool volume', 1);
    await page.getByRole('button', { name: 'Hide trade evidence' }).click();
    await page.getByRole('button', { name: 'View trade evidence' }).click();
    await center(price);
    await center(volume);
    await settle(page);
    assert.equal((await log(page)).filter(item => item.startsWith('Hourly')).length, 2);

    const reduced = await browser.newPage({ reducedMotion: 'reduce' });
    try {
      await trackEntrances(reduced);
      await routeDemo(reduced);
      await reduced.goto(origin);
      await center(reduced.locator('.snapshot-chart'));
      await settle(reduced);
      assert.deepEqual(await log(reduced), []);
    } finally {
      await reduced.close();
    }
  } finally {
    await page.close();
  }
});

test('changing Single Pool selections keeps the chart frame steady while new readings load', async () => {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    const original = pools.find(pool => pool.id === 'weth-usdc-005');
    let loadingPool;
    let release;
    let responseGate;
    function holdResponseFor(id) {
      loadingPool = id;
      responseGate = new Promise(resolve => { release = resolve; });
    }
    try {
      await page.route('**/api/pools/**', async route => {
        const url = new URL(route.request().url());
        const id = url.pathname.split('/').at(-1);
        const pool = pools.find(item => (item.id === id || item.address === id) &&
          item.network === url.searchParams.get('network'));
        if (!pool) return route.fulfill({ status: 503 });
        if (pool.id === loadingPool) await responseGate;
        await route.fulfill({ json: snapshot(pool, false) });
      });
      await page.goto(origin);
      const fills = page.locator('.snapshot-chart .plot-fill');
      await fills.first().waitFor();
      const chartHeight = () => page.locator('.snapshot-chart').evaluate(chart => chart.offsetHeight);
      const height = await chartHeight();
      holdResponseFor('weth-usdc-030');
      const requested = page.waitForRequest(url => url.url().includes('/api/pools/weth-usdc-030'));
      await page.getByLabel('Preset pools').selectOption(loadingPool);
      await requested;
      await page.getByText('Fetching provider readings…').waitFor();
      assert.equal(await fills.count(), 0);
      assert.equal(await chartHeight(), height);
      release();
      await fills.first().waitFor();
      assert.equal(await chartHeight(), height);

      holdResponseFor(original.id);
      await page.getByLabel('Preset pools').selectOption(original.id);
      assert.equal(await fills.count(), 3);
      assert.equal(await chartHeight(), height);
      release();

      holdResponseFor(pools.find(pool => pool.network === 'base').id);
      await page.getByRole('combobox', { name: 'Network', exact: true }).selectOption('base');
      await page.getByText('Fetching provider readings…').waitFor();
      assert.equal(await fills.count(), 0);
      assert.equal(await chartHeight(), height);
      release();
      await fills.first().waitFor();
      assert.equal(await chartHeight(), height);
    } finally {
      release?.();
      await page.close();
    }
  }
});

test('same-pool disagreement tracks size and frequency without counting stale captures', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const pool = pools.find(item => item.id === 'weth-usdc-005');
  let sample = 0;
  try {
    await page.route('**/api/**', route => {
      const current = snapshot(pool, false);
      current.capturedAt = new Date(Date.now() - (2 - sample) * 10_000).toISOString();
      current.readings = current.readings.map((reading, index) => ({
        ...reading, fetchedAt: current.capturedAt,
        price: sample === 1 && index === 1 ? 1510 : 1500,
        ...(sample === 2 && index === 1 ? { price: null, error: 'Rate limited', errorCode: 'rate_limited',
          retryAt: new Date(Date.now() + 60_000).toISOString() } : {}),
      }));
      return route.fulfill({ json: current });
    });
    await page.goto(origin);
    const chart = page.getByRole('region', { name: 'Provider disagreement' });
    await chart.getByText('0 of 1 · 0%', { exact: true }).waitFor();
    sample = 1;
    const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
    await refresh.click();
    await chart.getByText('1 of 2 · 50%', { exact: true }).waitFor();
    assert.equal(await chart.getByRole('img').count(), 2);
    await chart.getByRole('button', { name: 'USD', exact: true }).click();
    assert.ok(await chart.getByText('$10.00 · 0.6645%', { exact: true }).isVisible());
    sample = 2;
    await refresh.click();
    await chart.getByText('Incomplete capture', { exact: true }).waitFor();
    assert.ok(await chart.getByText('2 of 3', { exact: true }).isVisible());
    await chart.getByRole('combobox', { name: 'Disagreement threshold' }).selectOption({ label: '1.00%' });
    assert.ok(await chart.getByText('0 of 2 · 0%', { exact: true }).isVisible());
    await chart.getByRole('button', { name: 'Largest disagreement on the price spread chart' }).click();
    assert.ok(await chart.getByText(/GeckoTerminal reported the highest price at \$1,510\.00/).isVisible());
    assert.ok(await chart.getByText(/DEX Screener and DexPaprika reported the lowest price at \$1,500\.00/).isVisible());
    assert.ok(await chart.getByText(/^\$10\.00 \(0\.6645%\)$/).isVisible());
    assert.ok(await chart.evaluate(element => element.scrollWidth <= element.clientWidth));
  } finally {
    await page.close();
  }
});

test('Gap History marks the widest network gap for the selected unit', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true });
  const prices = [
    { ethereum: [1500, 1490, 1500], base: [1450, 1500, 1501] },
    { ethereum: [1500, 100, 1500], base: [1505, 140, 4000] },
  ];
  let sample = 0;
  try {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) &&
        item.network === url.searchParams.get('network'));
      if (!pool || !prices[sample][pool.network]) return route.fulfill({ status: 503 });

      const current = snapshot(pool, false);
      current.capturedAt = new Date(Date.now() - (1 - sample) * 10_000).toISOString();
      current.readings = current.readings.map((reading, index) => ({
        ...reading, fetchedAt: current.capturedAt, price: prices[sample][pool.network][index],
        ...(sample === 1 && pool.network === 'base' && index === 2 ? {
          error: 'Rate limited', errorCode: 'rate_limited', retryAt: new Date(Date.now() + 60_000).toISOString(),
        } : {}),
      }));
      return route.fulfill({ json: current });
    });

    await page.goto(origin);
    await page.getByRole('button', { name: 'Try a sample comparison' }).tap();
    await page.getByRole('link', { name: 'See cross-network gap history' }).tap();
    await page.getByRole('button', { name: 'Open live comparison', exact: true }).tap();
    const liveHeading = page.getByRole('heading', { name: 'Cross-network comparison' });
    await liveHeading.waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(await page.locator(':focus').innerText(), 'Cross-network comparison');
    assert.ok(await liveHeading.evaluate(heading => heading.getBoundingClientRect().top < 140));
    assert.equal(await page.getByRole('region', { name: 'Left network' }).isVisible(), false);
    await page.getByText('Change pools', { exact: true }).tap();
    const leftPicker = page.getByRole('region', { name: 'Left network' });
    const contract = leftPicker.getByRole('link', { name: /View WETH on Etherscan/ });
    assert.equal(await contract.isVisible(), false);
    await leftPicker.getByText('Token contracts', { exact: true }).press('Enter');
    assert.ok(await contract.isVisible());
    await page.getByText('Change pools', { exact: true }).tap();
    const matrix = page.getByRole('table', { name: /WETH price on Ethereum and Base/ });
    await matrix.getByText('$1,450.00', { exact: true }).waitFor();
    sample = 1;
    await page.getByRole('button', { name: 'Refresh readings', exact: true }).click();

    const history = page.getByRole('region', { name: 'Gap history', exact: true });
    const slider = history.getByRole('slider', { name: 'Inspect gap snapshot' });
    const marker = history.getByRole('button', { name: 'Widest gap on the history chart' });
    const peak = history.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Widest network gap' }) });
    await marker.tap();
    assert.equal(await slider.inputValue(), '0');
    assert.match(await peak.innerText(), /UTC · DEX Screener · -\$50\.00 \(-3\.3333%\)/);
    assert.ok(await peak.getByText('Ethereum $1,500.00 · Base $1,450.00 · Ethereum was higher').isVisible());

    await history.getByRole('button', { name: 'Percentage gap', exact: true }).click();
    await marker.press('Enter');
    assert.equal(await slider.inputValue(), '1');
    assert.match(await peak.innerText(), /UTC · GeckoTerminal · \+\$40\.00 \(\+40%\)/);
    assert.ok(await peak.getByText('Ethereum $100.00 · Base $140.00 · Base was higher').isVisible());
    await slider.press('Home');
    await history.getByRole('button', { name: 'Inspect widest gap' }).press('Enter');
    assert.equal(await slider.inputValue(), '1');
    assert.ok(await history.evaluate(element => element.scrollWidth <= element.clientWidth));
    const downloadReady = page.waitForEvent('download');
    await history.getByRole('button', { name: 'Export snapshot CSV' }).click();
    const exportFile = await downloadReady;
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    const importAction = page.getByText('Open a CSV or load the sample', { exact: true });
    const input = page.getByLabel('Comparison CSV');
    if (!await input.isVisible()) await importAction.press('Enter');
    await input.setInputFiles({
      name: exportFile.suggestedFilename(), mimeType: 'text/csv', buffer: await readFile(await exportFile.path()),
    });
    const saved = page.getByRole('region', { name: 'Saved gaps' });
    await saved.getByRole('heading', { name: 'Saved gaps' }).waitFor();
    assert.match(await saved.getByRole('row', { name: /GeckoTerminal/ }).innerText(), /\+\$40\s+\+40/);
    assert.ok(await page.getByRole('heading', { name: /WETH\s*\/\s*USDC/ }).evaluate(element => element === document.activeElement));
  } finally {
    await page.close();
  }
});

test('the real case study preserves both transaction references and opens the same pools live', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    const calls = [];
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      calls.push(url.pathname);
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) &&
        item.network === url.searchParams.get('network'));
      return pool ? route.fulfill({ json: snapshot(pool, false) }) : route.fulfill({ status: 503 });
    });
    await page.goto(origin);
    await page.getByRole('link', { name: 'Read the WETH / USDC case study' }).click();
    await page.getByRole('heading', { name: 'What the capture showed' }).waitFor();
    const evidence = page.getByRole('region', { name: 'Archived evidence' });
    assert.equal(await evidence.getByRole('link', { name: /View 0x03f7e2.*Etherscan/ }).getAttribute('href'),
      'https://etherscan.io/tx/0x03f7e23db82af380fcee606d87c39ef4e29b37576e481edd6a3169a7a73c7748');
    assert.equal(await evidence.getByRole('link', { name: /View 0xbf8789.*BaseScan/ }).getAttribute('href'),
      'https://basescan.org/tx/0xbf8789d7fb47315415bb177f28e33dd7660299b316d04f7ad41fd8d734ccb2c2');
    assert.ok(await evidence.getByText('Previous completed UTC hour', { exact: false }).first().isVisible());
    const readings = page.getByRole('region', { name: 'Archived readings' });
    await readings.getByRole('button', { name: 'Show full precision' }).click();
    assert.ok(await readings.getByText('$1549.3696742476723', { exact: true }).isVisible());
    assert.ok(calls.every(path => path === '/api/pools/weth-usdc-005'));
    const liveLink = page.getByRole('link', { name: 'Compare these pools live' });
    const params = new URL(await liveLink.getAttribute('href'), origin).searchParams;
    assert.equal(params.get('metric'), 'price');
    assert.equal(params.get('left'), 'ethereum:0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8');
    assert.equal(params.get('right'), 'base:0x6c561b446416e1a00e8e93e221854d6ea4171372');
    await liveLink.click();
    await page.getByRole('table', { name: /WETH price on Ethereum and Base/ }).getByText('$1,500.00', { exact: true }).waitFor();
  } finally {
    await page.close();
  }
});

test('the landing page opens the real incident and its exact pools live by keyboard', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 780 } });
  try {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) &&
        item.network === url.searchParams.get('network'));
      return pool ? route.fulfill({ json: snapshot(pool, false) }) : route.fulfill({ status: 503 });
    });
    await page.goto(origin);
    const sample = page.getByRole('button', { name: 'Try a sample comparison' });
    await sample.focus();
    await sample.press('Tab');
    const incident = page.getByRole('link', { name: 'Replay a historical price gap' });
    assert.ok(await incident.evaluate(element => element === document.activeElement));
    await incident.press('Enter');
    await page.waitForURL('**/disagreements#portfolio-event');
    const replay = page.getByRole('region', { name: 'Portfolio replay' });
    await page.waitForFunction(() => document.activeElement?.id === 'portfolio-event');
    assert.ok(await replay.getByRole('heading', { name: 'Incident timeline Resolved' }).isVisible());
    assert.ok(await replay.getByRole('region', { name: 'What the evidence shows' }).getByText('-$4.29 (-0.2985%)').isVisible());
    assert.ok(await replay.getByText('Base on-chain swap', { exact: true }).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.keyboard.press('Tab');
    const compare = replay.getByRole('link', { name: 'Compare these pools live' });
    assert.ok(await compare.evaluate(element => element === document.activeElement));
    await compare.press('Enter');
    await page.getByRole('table', { name: /WETH price on Ethereum and Base/ }).getByText('$1,500.00', { exact: true }).waitFor();
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get('metric'), 'price');
    assert.equal(params.get('left'), 'ethereum:0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8');
    assert.equal(params.get('right'), 'base:0x6c561b446416e1a00e8e93e221854d6ea4171372');
  } finally {
    await page.close();
  }
});

test('collected history switches windows and keeps missing readings out of the gap count', async () => {
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  const left = pools.find(pool => pool.id === 'weth-usdc-030');
  const right = pools.find(pool => pool.id === 'base-weth-usdc-030');
  const through = new Date('2026-12-20T12:06:00Z');
  const capture = (capturedAt, first, second) => ({
    capturedAt,
    left: { ...snapshot(left, false), capturedAt, readings: providerIds.map(provider => ({
      provider, price: first, fetchedAt: capturedAt,
    })) },
    right: { ...snapshot(right, false), capturedAt, readings: providerIds.map(provider => ({
      provider, price: second, fetchedAt: capturedAt, ...(second === null ? { error: 'Rate limited' } : {}),
    })) },
  });
  const first = capture('2026-12-20T12:00:00Z', 1500, 1496);
  const missing = capture('2026-12-20T12:05:00Z', 1500, null);
  const earlier = capture('2026-12-18T12:00:00Z', 1500, 1500);
  try {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/collected-gaps') {
        const week = url.searchParams.get('range') === '7d';
        return route.fulfill({ json: {
          enabled: true, intervalMinutes: 5, from: new Date(through.getTime() - (week ? 7 : 1) * 86400000),
          through, left, right, captures: week ? [earlier, first, missing] : [first, missing],
        } });
      }
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) &&
        item.network === url.searchParams.get('network'));
      return pool ? route.fulfill({ json: snapshot(pool, false) }) : route.fulfill({ status: 503 });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Compare networks', exact: true }).click();
    await page.getByRole('link', { name: 'Collected history', exact: true }).click();
    const history = page.getByRole('region', { name: 'Collected gap history', exact: true });
    await history.getByText('2 of 288 scheduled captures saved in this window.', { exact: false }).waitFor();
    const coverage = history.getByRole('table', { name: 'Price gap frequency and capture coverage by provider' });
    const row = coverage.getByRole('row', { name: /DEX Screener/ });
    assert.ok(await row.getByText('1/2', { exact: true }).isVisible());
    assert.ok(await row.getByText('1/1', { exact: true }).isVisible());
    await history.getByRole('button', { name: '7 days', exact: true }).click();
    await history.getByText('3 of 2016 scheduled captures saved in this window.', { exact: false }).waitFor();
    assert.ok(await row.getByText('2/3', { exact: true }).isVisible());
    assert.ok(await row.getByText('1/2', { exact: true }).isVisible());
    await history.getByRole('button', { name: 'Inspect widest gap', exact: true }).click();
    assert.ok(await history.getByText('Ethereum $1,500.00 · Base $1,496.00 · Ethereum was higher').isVisible());
    assert.ok(await history.evaluate(element => element.scrollWidth <= element.clientWidth));
  } finally {
    await page.close();
  }
});

test('the disagreement inbox opens a self-contained report for the exact triggering capture', async () => {
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  const left = pools.find(pool => pool.id === 'weth-usdc-030');
  const right = pools.find(pool => pool.id === 'base-weth-usdc-030');
  const capturedAt = '2026-12-20T12:10:01.1234567Z';
  const swap = { priceUsdcPerWeth: 1500.25, blockNumber: 123, blockTime: '2026-12-20T12:09:59Z', transactionHash: '0x' + 'a'.repeat(64) };
  const qualifying = [
    { capturedAt: '2026-12-20T12:00:01.123Z', ethereum: 1500, base: 1495 },
    { capturedAt: '2026-12-20T12:05:01.123Z', ethereum: 1500, base: 1493 },
    { capturedAt, ethereum: 1500, base: 1496.75,
      ethereumFetchedAt: '2026-12-20T12:10:00.9001234Z', baseFetchedAt: '2026-12-20T13:10:01.09+01:00' },
  ];
  const calls = [];
  let inboxOffline = false;
  const coverage = { from: '2026-12-19T12:15:00Z', through: '2026-12-20T12:15:00Z', scheduled: 288, saved: 4,
    providers: [{ provider: 'dexscreener', usableCaptures: 3, retainedIncidents: 1 }] };
  try {
    await page.clock.install();
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      calls.push(url.pathname);
      if (url.pathname === '/api/disagreements') {
        if (inboxOffline) return route.fulfill({ status: 503 });
        return route.fulfill({ json: {
          ready: true, enabled: true, collectionCurrent: true, threshold: .001, minimumCaptures: 3, lastCapturedAt: capturedAt,
          coverage: { day: coverage, week: { ...coverage, from: '2026-12-13T12:15:00Z', scheduled: 2016, saved: 6 } },
          left, right, events: [{
            provider: 'dexscreener', startedAt: '2026-12-20T12:00:01.123Z', dollars: -3.25,
            ethereumSwap: { checkedAt: capturedAt, swap },
            baseSwap: { checkedAt: capturedAt, swap: null },
            timeline: { qualifying, peak: qualifying[1], latestAbove: qualifying[2], interruptedAt: '2026-12-20T12:15:00Z' },
            relativeGap: -3.25 / 1500, trigger: { capturedAt,
              left: { ...snapshot(left, false), capturedAt, readings: [{ provider: 'dexscreener', price: 1500, fetchedAt: capturedAt }] },
              right: { ...snapshot(right, false), capturedAt, readings: [{ provider: 'dexscreener', price: 1496.75, fetchedAt: capturedAt }] },
            },
          }],
        } });
      }
      const id = url.pathname.split('/').at(-1);
      const pool = pools.find(item => (item.id === id || item.address === id) &&
        item.network === url.searchParams.get('network'));
      return pool ? route.fulfill({ json: snapshot(pool, false) }) : route.fulfill({ status: 503 });
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Compare networks', exact: true }).click();
    await page.getByRole('link', { name: 'Disagreement inbox', exact: true }).click();
    await page.getByRole('heading', { name: 'Disagreement inbox' }).waitFor();
    assert.ok(await page.locator('.inbox-event-gap').getByText('-$3.25 (-0.2167%)', { exact: true }).isVisible());
    const flagged = page.getByRole('region', { name: 'Flagged gaps' });
    const coveragePanel = flagged.getByRole('region', { name: 'Collection coverage' });
    assert.ok(await coveragePanel.getByText('4 of 288 scheduled captures saved', { exact: true }).isVisible());
    await coveragePanel.getByRole('button', { name: '7 days' }).click();
    assert.ok(await coveragePanel.getByText('6 of 2,016 scheduled captures saved', { exact: true }).isVisible());
    await flagged.getByRole('combobox', { name: 'Provider' }).selectOption('geckoterminal');
    assert.ok(await flagged.getByText('No incidents match these filters.').isVisible());
    await flagged.getByRole('combobox', { name: 'Provider' }).selectOption('');
    inboxOffline = true;
    await page.clock.fastForward(30_001);
    await flagged.getByText('Refresh failed. Showing the last loaded inbox and coverage.').waitFor();
    assert.ok(await coveragePanel.getByText('6 of 2,016 scheduled captures saved', { exact: true }).isVisible());
    inboxOffline = false;
    await flagged.getByRole('button', { name: 'Retry inbox' }).click();
    await flagged.getByText('Refresh failed. Showing the last loaded inbox and coverage.').waitFor({ state: 'hidden' });
    await flagged.locator('summary').filter({ hasText: 'Outcome unknown' }).click();
    assert.ok(await flagged.getByText('2.1234567 seconds before the triggering capture', { exact: true }).isVisible());
    assert.match(await flagged.getByRole('link', { name: /View on Etherscan/ }).getAttribute('href'), new RegExp(swap.transactionHash + '$'));
    assert.ok(await flagged.getByText(/Base on-chain swap · No on-chain swap was found/).isVisible());
    const timeline = flagged.getByRole('list', { name: 'Provider readings and swaps in chronological order' });
    const entries = timeline.getByRole('listitem');
    assert.equal(await entries.count(), 4);
    assert.ok(await entries.nth(2).getByText('2026-12-20 12:09:59 UTC', { exact: true }).isVisible());
    assert.ok(await entries.nth(2).getByText('1,500.25 USDC per WETH', { exact: true }).isVisible());
    assert.ok(await entries.nth(3).getByText('2026-12-20 12:10:01.1234567 UTC', { exact: true }).isVisible());
    assert.ok(await entries.nth(3).getByText('2026-12-20 12:10:00.9001234 UTC', { exact: true }).isVisible());
    assert.ok(await entries.nth(3).getByText('2026-12-20 12:10:01.09 UTC', { exact: true }).isVisible());
    assert.ok(await entries.nth(3).getByText('Base $1,496.75 USD per WETH', { exact: true }).isVisible());
    assert.ok(await timeline.getByText('Qualifying capture 2 · Peak gap', { exact: true }).isVisible());
    assert.ok(await flagged.getByText('2026-12-20 12:15:00 UTC', { exact: true }).isVisible());
    const report = page.getByRole('link', { name: /Open exact gap report for DEX Screener/ });
    const path = await report.getAttribute('href');
    assert.match(path, /^\/gap-report#report=/);
    const archive = await browser.newPage({ viewport: { width: 320, height: 780 } });
    try {
      const archiveCalls = [];
      await archive.route('**/api/**', route => {
        archiveCalls.push(route.request().url());
        return route.fulfill({ status: 503 });
      });
      await archive.goto(new URL(path, origin).href);
      const readable = archive.getByRole('region', { name: 'Archived readings' });
      await readable.getByRole('button', { name: 'Show full precision' }).click();
      const row = readable.getByRole('row', { name: 'DEX Screener' });
      assert.ok(await row.getByText('$1496.75', { exact: true }).isVisible());
      assert.equal(await row.getByText(capturedAt, { exact: true }).count(), 2);
      assert.ok(await archive.getByText(/Recorded on-chain swap · 2 seconds before capture/).isVisible());
      assert.match(await archive.getByRole('link', { name: /Etherscan/ }).getAttribute('href'), new RegExp(swap.transactionHash + '$'));
      const historical = page.getByRole('region', { name: 'Portfolio replay' });
      const historicalEntries = historical.getByRole('list', { name: 'Provider readings and swaps in chronological order' }).getByRole('listitem');
      assert.equal(await historicalEntries.count(), 7);
      assert.ok(await historical.getByText('Qualifying close 2 · Peak gap', { exact: true }).isVisible());
      assert.ok(await historical.getByText('Resolved · Within threshold', { exact: true }).isVisible());
      assert.ok(await historical.getByText('2026-12-17 23:50:00.000 UTC', { exact: true }).isVisible());
      assert.ok(await historicalEntries.nth(2).getByText('30 seconds before the flagged candle close', { exact: true }).isVisible());
      assert.ok(await historicalEntries.nth(3).getByText('1 second before the flagged candle close', { exact: true }).isVisible());
      assert.ok(await historicalEntries.nth(4).getByText('2026-12-17 23:40:00.000 UTC', { exact: true }).isVisible());
      const historicalPath = await historical.getByRole('link', { name: 'Open historical gap report' }).getAttribute('href');
      await readable.getByRole('button', { name: 'Show full precision' }).click();
      await archive.goto(new URL(historicalPath, origin).href);
      const gecko = archive.getByRole('row', { name: 'GeckoTerminal' });
      await gecko.getByText('-0.2985%', { exact: true }).waitFor({ timeout: 5000 });
      assert.ok(await archive.getByText(/Recorded on-chain swap · 30 seconds before candle close/).isVisible());
      const liveLink = await archive.getByRole('link', { name: 'Compare these pools live' }).getAttribute('href');
      const live = new URL(liveLink, origin).searchParams;
      assert.equal(live.get('left'), `ethereum:${left.address}`);
      assert.equal(live.get('right'), `base:${right.address}`);
      assert.equal(archiveCalls.length, 0);
      assert.ok(await archive.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally {
      await archive.close();
    }
    assert.ok(calls.every(path => !path.startsWith('/api/gap-evidence')));
  } finally {
    await page.close();
  }
});

test('the server preserves an unreadable inbox archive and serves coverage after startup', async () => {
  const response = await fetch(origin + '/api/disagreements');
  assert.equal(response.status, 200);
  const inbox = await response.json();
  assert.equal(inbox.ready, true);
  assert.equal(inbox.coverage.day.scheduled, 288);
  assert.equal(inbox.coverage.day.saved, 0);
  const saved = (await readdir(localData)).filter(name => name.endsWith('.unreadable'));
  assert.equal(saved.length, 1);
  assert.equal(await readFile(join(localData, saved[0]), 'utf8'), '{ "events": null }');
});

test('skip links and page navigation focus the landmark without outlining the page', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(origin);
    const main = page.locator('main');
    const active = page.locator(':focus');
    const outline = element => element.evaluate(node => getComputedStyle(node).outlineStyle);
    assert.equal(await outline(main), 'none');
    await page.keyboard.press('Tab');
    assert.equal(await active.innerText(), 'Skip to content');
    assert.equal(await outline(active), 'solid');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/#content');
    assert.equal(await active.getAttribute('id'), 'content');
    assert.equal(await outline(main), 'none');

    const about = page.locator('footer').getByRole('link', { name: 'About', exact: true });
    await about.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/about');
    assert.equal(await active.getAttribute('id'), 'content');
    assert.equal(await outline(main), 'none');
    await page.keyboard.press('Tab');
    assert.equal(await active.evaluate(node => node.closest('main')?.id), 'content');
    assert.equal(await outline(active), 'solid');
  } finally {
    await page.close();
  }
});

test('public page JSON-LD uses canonical URLs and follows in-place navigation', async () => {
  const siteUrl = 'https://dex-pool-explorer.example';
  for (const [path, type] of [['/?ref=smoke', 'WebApplication'], ['/about', 'AboutPage'], ['/privacy', 'WebPage']]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    const html = await response.text();
    const script = /<script type="application\/ld\+json" id="page-structured-data">([^<]+)<\/script>/.exec(html);
    assert.ok(script, path);
    const schema = JSON.parse(script[1]);
    assert.equal(schema['@context'], 'https://schema.org');
    assert.equal(schema['@type'], type);
    assert.equal(schema.url, siteUrl + path.split('?')[0]);
    assert.ok(html.includes(`<link rel="canonical" href="${schema.url}">`));
    assert.equal(schema.image, siteUrl + '/social/dex-pool-explorer-social-preview-v3.png');
  }
  for (const path of ['/disagreements', '/gap-report', '/missing']) {
    const response = await fetch(origin + path);
    assert.doesNotMatch(await response.text(), /page-structured-data/);
  }

  const page = await browser.newPage();
  try {
    await page.goto(origin);
    const footer = page.locator('footer');
    const schema = page.locator('#page-structured-data');
    await footer.getByRole('link', { name: 'About', exact: true }).click();
    await page.waitForURL('**/about');
    await page.waitForFunction(() => {
      const script = document.querySelector('#page-structured-data');
      return script && JSON.parse(script.textContent)['@type'] === 'AboutPage';
    }, undefined, { timeout: 5000 });
    await footer.getByRole('link', { name: 'Historical replay' }).click();
    await page.waitForURL('**/disagreements#portfolio-event');
    await schema.waitFor({ state: 'detached' });
  } finally {
    await page.close();
  }
});

test('the public API returns a retry time at the request limit while pages stay reachable', async () => {
  const request = () => fetch(origin + '/api/pools/search?network=unknown');
  let limited;
  for (let attempt = 0; attempt < 41; attempt++) {
    const response = await request();
    if (response.status === 429) {
      limited = response;
      break;
    }
    assert.equal(response.status, 400);
    await response.body?.cancel();
  }
  assert.ok(limited);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal(limited.headers.get('cache-control'), 'no-store');
  assert.match((await limited.json()).error, /demo is busy/);
  const forwarded = await fetch(origin + '/api/pools/search?network=unknown', {
    headers: { 'X-Forwarded-For': '192.0.2.10' },
  });
  assert.equal(forwarded.status, 429);
  await forwarded.body?.cancel();
  const page = await fetch(origin + '/about');
  assert.equal(page.status, 200);
  await page.body?.cancel();
});
