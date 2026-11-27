const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');

async function run() {
  const executable = process.argv[2];
  assert.ok(executable, 'Pass the path to an installed Chrome or Edge executable');
  const folder = mkdtempSync(path.join(tmpdir(), 'siege-beta-browser-'));
  const children = [];
  function launch(command, args, options) {
    const child = spawn(command, args, options);
    const closed = new Promise((resolve) => child.once('close', resolve));
    children.push({ child, closed });
    child.on('error', (error) => console.error(error.message));
    return child;
  }

  try {
    const backend = launch(process.execPath, [path.resolve(__dirname, '../dist/index.js')], {
      env: { ...process.env, SIEGE_MODE: 'development', SIEGE_HOST: '127.0.0.1', PORT: '0',
        SIEGE_DB_PATH: path.join(folder, 'browser.sqlite'), SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [line] = await once(createInterface({ input: backend.stdout }), 'line', { signal: AbortSignal.timeout(10000) });
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
    assert.ok(url, line);
    const browser = launch(executable, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-proxy-server',
      '--disable-background-networking', `--user-data-dir=${path.join(folder, 'profile')}`],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    let index = 0;
    let incoming = '';
    const pending = new Map();
    const upgraded = new Set();
    browser.stdio[4].setEncoding('utf8').on('data', (chunk) => {
      incoming += chunk;
      let end;
      while ((end = incoming.indexOf('\0')) !== -1) {
        const message = JSON.parse(incoming.slice(0, end));
        incoming = incoming.slice(end + 1);
        pending.get(message.id)?.(message);
        if (message.method === 'Network.webSocketHandshakeResponseReceived' && message.params.response.status === 101) {
          upgraded.add(message.sessionId);
        }
      }
    });
    function send(method, params = {}, sessionId) {
      const id = ++index;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('Browser command timed out: ' + method));
        }, 10000);
        pending.set(id, (response) => {
          clearTimeout(timer);
          pending.delete(id);
          if (response.error) reject(new Error(`${method}: ${response.error.message}`));
          else resolve(response.result);
        });
        browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      });
    }

    async function open() {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { browserContextId, url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const call = (method, params) => send(method, params, sessionId);
      const evaluate = async (source) => {
        const output = await call('Runtime.evaluate', { expression: source, returnByValue: true });
        if (output.exceptionDetails) throw new Error(output.exceptionDetails.exception?.description);
        return output.result?.value;
      };
      async function wait(source, timeout = 10000) {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
          const result = await evaluate(source);
          if (result) return result;
          await delay(125);
        }
        throw new Error('Browser condition timed out: ' + source + '\n' + await evaluate('document.body.innerText.slice(0, 600)'));
      }
      const resize = (width) => call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await call('Network.enable');
      await call('Page.navigate', { url });
      const button = (name) => `Array.from(document.querySelectorAll('button')).find(b => !b.disabled && b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(name)})`;
      const click = (selector) => wait(`(() => { const target = ${selector}; if (!target || target.disabled) return false; target.click(); return true; })()`);
      const fill = (selector, value) => wait(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input || input.matches(':disabled')) return false;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
      async function view(name) {
        if (await evaluate("document.querySelector('.workspace-mobile-nav select')?.getClientRects().length")) {
          await fill('.workspace-mobile-nav select', name);
        } else await click(button(name));
      }
      async function key(key, code, keyCode) {
        for (const type of ['keyDown', 'keyUp']) {
          await call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
        }
      }
      return { call, evaluate, wait, click, fill, resize, view, key, upgraded: () => upgraded.has(sessionId),
        press: (name) => click(button(name)) };
    }

    for (const [scenario, difficulty, title] of [
      ['standard', 'beginner', 'Small Business Portal'],
      ['enterprise', 'intermediate', 'Corporate Enterprise'],
      ['commerce', 'advanced', 'E-commerce Infrastructure'],
    ]) {
      const red = await open();
      const blue = await open();
      await red.resize(1280);
      await blue.resize(390);
      await red.fill('select[name=maintenance]', scenario);
      await red.fill('select[name=difficulty]', difficulty);
      await red.fill('input[name=duration]', '1');
      await red.fill('input[name=preparation]', '8');
      await red.press('Create room');
      const code = await red.wait("document.querySelector('.room-heading code')?.textContent");
      await blue.fill('input[autocomplete=off][required]', code);
      await blue.press('Join room');
      await red.click("document.querySelector('button.team-option.red')");
      await blue.click("document.querySelector('button.team-option.blue')");
      await red.press('Mark ready');
      await blue.press('Mark ready');
      await red.press('Start match');
      await red.wait(`document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`);
      await blue.wait("document.querySelector('.workspace-phase span')?.textContent === 'Preparation'");
      await red.wait("document.querySelector('.workspace-phase span')?.textContent === 'Attack'");
      assert.ok(red.upgraded() && blue.upgraded(), 'Expected a WebSocket upgrade in each browser context');
      await red.view('Terminal');
      const input = '.terminal input:not([disabled])';
      await red.wait(`(() => { const field = document.querySelector('${input}'); if (!field) return false;
        field.focus(); return document.activeElement === field; })()`);
      assert.equal(await red.evaluate(`getComputedStyle(document.activeElement).borderBottomWidth`), '0px');
      await red.call('Input.insertText', { text: 'pwd' });
      await red.key('Enter', 'Enter', 13);
      await red.wait("document.querySelector('.terminal-output pre')?.textContent.startsWith('/')");
      await red.key('ArrowUp', 'ArrowUp', 38);
      await red.wait("document.activeElement.value === 'pwd'");
      await red.press('New tab');
      await red.wait("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Close active tab')");
      await red.press('Close active tab');
      await blue.view('Monitoring');
      await blue.wait("document.querySelector('.monitoring')?.getClientRects().length");
      await blue.view('Network');
      for (const width of [390, 820, 1280, 1920]) {
        await blue.resize(width);
        await blue.wait(`innerWidth === ${width}`);
        assert.equal(await blue.evaluate('document.documentElement.scrollWidth <= innerWidth'), true,
          `${title}: page overflows at ${width}px`);
      }
      assert.equal(await blue.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
      await blue.view('Team Operations');
      await blue.press('New task');
      await blue.fill('.ops-editor input[required]', 'Verify availability');
      await blue.press('Save task');
      await blue.wait("document.querySelector('.ops-table tbody')?.innerText.includes('Verify availability')");
      await red.wait("document.querySelector('h1')?.textContent === 'Match debrief'", 65000);
      await red.view('Match History');
      await red.press('Open debrief');
      await red.wait("document.querySelector('main')?.innerText.includes('Match debrief')");
      await red.view('Replay');
      await red.fill('.replay input[type=range]', '0');
      await red.wait("document.querySelector('.replay input[type=range]')?.value === '0'");
      await red.press('Return to room');
      await red.press('Open rematch lobby');
      await red.wait("document.querySelector('h1')?.textContent === 'Match room'");
      console.log(JSON.stringify({ scenario: title, difficulty, widths: [390, 820, 1280, 1920], browserSmoke: 'passed' }));
    }
    await send('Browser.close').catch(() => {});
  } finally {
    for (const { child } of children.reverse()) child.kill();
    await Promise.all(children.map(({ closed }) => closed));
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
