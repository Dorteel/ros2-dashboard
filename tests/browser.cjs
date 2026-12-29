const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    args: ['--disable-dev-shm-usage'],
  });
  const p = await b.newPage({ viewport: { width: 1280, height: 840 } });
  const errors = [];
  p.on('pageerror', (e) => {
    errors.push(e);
    console.error(e);
  });
  p.on('response', async (r) => {
    if (r.status() >= 400) console.log(r.url(), await r.text());
  });
  p.setDefaultTimeout(12000);
  const click = (s) => p.locator(s).first().click(),
    close = () => click('#close');
  const wait = (s) => p.locator(s).first().waitFor();
  const tab = async (t) => {
    await click('nav a[href="#' + t + '"]');
    await wait('input[aria-label="Search ' + t + '"]');
  };
  try {
    await p.goto('http://127.0.0.1:8767');
    await wait('#status:has-text("Demo"):has-text("Domain 97")');
    await wait('#feeds img:not([hidden])');
    await click('#theme');
    await click('#dark');
    await close();
    await p.reload();
    await wait('#feeds img:not([hidden])');
    assert.equal(
      await p.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(16, 19, 28)',
    );
    await click('#theme');
    await click('#reset');
    await close();
    await click('#manage');
    await click('.choice:has-text("temperature")');
    await click('#apply');
    await wait('.feed:has-text("Temperature") pre:text-matches("temperature")');
    await click('#manage');
    await click('#auto');
    await wait('#feeds .feed:nth-child(3):last-child');
    await click('.metric[href="#sensors"]');
    await wait('tbody tr');
    assert.equal(await p.locator('tbody tr').count(), 5);
    await click('tr:has-text("/scan") button');
    await wait('dialog .live');
    await click('dialog .zoom button');
    await close();
    await tab('nodes');
    await click('tr:has-text("/front_camera") button');
    await close();
    console.log('themes, feeds, filter, inspect, nodes OK');
    await tab('parameters');
    for (let value of ['0.4', '0.6']) {
      await click('tr:has-text("amplitude") button');
      await p.fill('#value', value);
      await click('#set');
      await wait('tr:has-text("amplitude"):has-text("' + value + '")');
    }
    console.log('parameter write and restore OK');
    await tab('services');
    await p.fill('.search input', 'self_check');
    await wait('tbody tr:only-child:has-text("self_check")');
    await click('tbody button');
    await click('#send');
    await wait('#response:has-text("All demo sensors ready")');
    await close();
    console.log('service OK');
    await tab('actions');
    for (const [n, status] of [
      [12, 'Canceled'],
      [4, 'Succeeded'],
    ]) {
      await click('tbody button');
      await p.waitForSelector('#payload:enabled');
      await p.fill('#payload', JSON.stringify({ order: n }));
      await click('#send');
      if (n === 12) await click('[data-cancel]');
      await wait('#goals .job:first-child:has-text("' + status + '")');
    }
    console.log('actions and cancel OK');
    await click('#launch');
    for (const [mode, name] of [
      ['run', 'talker'],
      ['launch', 'launch/topics/talker_listener_launch.py'],
    ]) {
      await click('[data-mode="' + mode + '"]');
      await p.selectOption('#package', 'demo_nodes_cpp');
      await p.selectOption('#target', name);
      await click('#start');
      await wait('#jobs .job:first-child:has-text("Running")');
      await wait('#jobs .job:first-child:has-text("Hello World")');
      await click('#jobs .job:first-child button');
      await wait('#jobs .job:first-child:has-text("Exit")');
      console.log(mode, 'OK');
    }
    await close();
    assert.deepEqual(errors, []);
    console.log('Browser passed');
  } catch (e) {
    console.error(e);
    console.log((await p.locator('body').innerText()).slice(-1200));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
