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
        const label = JSON.stringify(name);
        await wait(`(() => {
          const active = Array.from(document.querySelectorAll('.workspace-mobile-nav select'))
            .find(select => select.getClientRects().length && Array.from(select.options).some(option => option.value === ${label} && !option.disabled));
          if (active) {
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(active), 'value').set.call(active, ${label});
            active.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
          const target = ${button(name)};
          if (!target) return false;
          target.click();
          return true;
        })()`);
      }
      async function key(key, code, keyCode, modifiers = 0) {
        for (const type of ['keyDown', 'keyUp']) {
          await call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers });
        }
      }
      return { call, evaluate, wait, click, fill, resize, view, key, upgraded: () => upgraded.has(sessionId),
        press: (name) => click(button(name)) };
    }

    const scenarios = [
      ['standard', 'beginner', 'Small Business Portal'],
      ['enterprise', 'intermediate', 'Corporate Enterprise'],
      ['commerce', 'advanced', 'E-commerce Infrastructure'],
    ].filter(([scenario]) => !process.argv[3] || process.argv[3] === '--scenario=' + scenario ||
      (process.argv[3] === '--stateful-portal' && scenario === 'standard'));
    assert.ok(scenarios.length, 'Select standard, enterprise or commerce');
    for (const [scenario, difficulty, title] of scenarios) {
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
      const workflow = { standard: 'Portal authorization', enterprise: 'Employee authorization', commerce: 'Order processing' }[scenario];
      await red.wait(`document.querySelector('.objectives')?.innerText.includes(${JSON.stringify(workflow + ' inspection')})`);
      assert.equal(await blue.evaluate("document.querySelector('.objectives') === null"), true);
      {
        const brief = await red.evaluate("Array.from(document.querySelectorAll('section')).find(s => s.querySelector('h2')?.textContent === 'Workstation brief')?.innerText");
        assert.ok(brief.includes('workstation'));
        assert.doesNotMatch(brief, /siege\.test|release-card|support-card/);
      }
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
      {
        const visibleInput = "Array.from(document.querySelectorAll('.terminal input:not([disabled]):not([readonly])')).find(field => field.getClientRects().length)";
        async function terminal(client, command, expected) {
          await client.wait(`(() => { const field = ${visibleInput}; if (!field) return false;
            field.focus(); field.select(); return document.activeElement === field; })()`);
          await client.call('Input.insertText', { text: command });
          await client.wait(`(${visibleInput})?.value === ${JSON.stringify(command)}`);
          await client.key('Enter', 'Enter', 13);
          if (expected === 'editor') return client.wait("document.querySelector('.virtual-nano textarea')?.getClientRects().length");
          const matches = expected instanceof RegExp ? `${expected}.test(output) && output` :
            expected ? `output?.includes(${JSON.stringify(expected)}) && output` : "!last.querySelector('.terminal-exit')";
          return client.wait(`(() => { const last = Array.from(document.querySelectorAll('.terminal-entry')).filter(row => row.getClientRects().length).at(-1);
            const output = last?.querySelector('pre')?.textContent;
            if (!last?.querySelector('p')?.textContent.endsWith(${JSON.stringify(' ' + command)})) return false;
            return ${matches}; })()`);
        }
        const brief = await terminal(red, 'cat brief', 'Customer bookmark');
        const hostname = brief.match(/[a-z]+-[a-f0-9]+\.siege\.test/)[0];
        await terminal(red, 'help topics', 'Traffic Analysis');
        await blue.view('Terminal');
        await blue.press('web-01');
        await terminal(blue, 'nano /tmp/browser-draft', 'editor');
        await blue.fill('.virtual-nano textarea', 'Unsaved Blue inspection');
        await blue.call('Page.reload');
        await blue.view('Terminal');
        await blue.press('web-01');
        await terminal(blue, 'nano /tmp/browser-draft', 'editor');
        assert.equal(await blue.evaluate("document.querySelector('.virtual-nano textarea')?.value"), '');
        await blue.press('Restore unsaved draft');
        await blue.wait("document.querySelector('.virtual-nano textarea')?.value === 'Unsaved Blue inspection'");
        await blue.press('^X Exit');
        await blue.press('Discard and exit');
        assert.doesNotMatch(await terminal(red, 'HELP ALL', 'help nano'), /usermod\s+—|release-card|support-card/);
        await terminal(red, 'nano /tmp/browser-notes', 'editor');
        for (const width of [390, 820, 1280, 1920]) {
          await red.resize(width);
          await red.wait(`innerWidth === ${width}`);
          assert.equal(await red.evaluate('document.documentElement.scrollWidth <= innerWidth'), true,
            `${title}: Virtual nano overflows at ${width}px`);
        }
        await red.resize(1280);
        await red.fill('.virtual-nano textarea', 'Browser note');
        await red.wait("(() => { const area = document.querySelector('.virtual-nano textarea'); area?.focus(); return area && document.activeElement === area; })()");
        await red.key('o', 'KeyO', 79, 2);
        await red.wait("document.querySelector('.nano-status')?.innerText.includes('Wrote /tmp/browser-notes')");
        await red.fill('.virtual-nano textarea', 'Unsaved draft');
        await red.press('^X Exit');
        await red.press('Discard and exit');
        await terminal(red, 'cat /tmp/browser-notes', 'Browser note');
        await red.call('Page.reload');
        await red.wait(`document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`);
        await red.view('Terminal');
        await terminal(red, 'cat /tmp/browser-notes', 'Browser note');
        await terminal(red, 'help next', { beginner: 'Inspect', intermediate: 'Establish', advanced: 'disabled' }[difficulty]);
        await blue.view('Terminal');
        await blue.press('web-01');
        await terminal(blue, 'sudo portalctl restrict', '');
        await terminal(red, 'ssh -i support-card support@' + hostname, 'requires observed service evidence');
        await terminal(red, 'dig ' + hostname, 'IN  A');
        await terminal(red, 'tcpdump -i eth0 udp port 53 -c 1', 'DNS completed');
        await terminal(red, 'tcpdump -i eth0 udp dst port 53 --since 30 --summary', 'Virtual capture summary');
        await terminal(red, 'nmap ' + hostname, 'open  ssh');
        const visitor = await terminal(red, 'curl http://' + hostname, 'support-card');
        assert.doesNotMatch(visitor, /release-card/);
        await terminal(red, 'ssh -i support-card support@' + hostname, 'under current service or access policy');
        const release = visitor.match(/http:\/\/([^/\s]+)\/status/)?.[1] ?? hostname;
        const releaseHost = scenario === 'enterprise' ? 'internal-01' : 'web-01';
        const credential = scenario === 'enterprise' ? 'operations-cert' : 'operations-key';
        const adminSource = scenario === 'standard' ? 'soc-01' : 'admin-01';
        const login = `ssh -i ${credential} operator@${releaseHost}`;
        assert.doesNotMatch(await terminal(red, 'man sshctl', 'virtual administrator'), /operations-key|operations-cert|directory-operations-ca/);
        await blue.press(releaseHost);
        await terminal(blue, 'sudo sshctl trust', credential);
        await blue.press(adminSource);
        await terminal(blue, login, 'Connected');
        await blue.press(releaseHost);
        await terminal(blue, 'sudo sshctl trust revoke ' + credential, '');
        await blue.press(adminSource + ' → ' + releaseHost);
        await terminal(blue, 'hostname', releaseHost);
        await terminal(blue, 'exit', 'session closed');
        await terminal(blue, login, 'Permission denied');
        await blue.press(releaseHost);
        await terminal(blue, 'sudo sshctl trust reinstate ' + credential, '');
        await terminal(blue, 'sudo systemctl start auditd', '');
        await terminal(red, 'curl http://' + release + '/status', 'release-card');
        await terminal(red, 'nmap ' + release, 'open  ssh');
        await terminal(red, 'ssh -i release-card release@' + release, 'Connected');
        assert.doesNotMatch(await terminal(red, 'help ALL', 'help exit'), /tcpdump\s+—|sudo\s+—/);
        await terminal(red, 'tcpdump -i eth0', 'capture permission denied');
        assert.doesNotMatch(await terminal(blue, 'sudo tcpdump -i eth0 tcp port 22', '(encrypted)'), /release-card|support-card/);
        await terminal(red, 'sudo cat /etc/shadow', 'Permission denied');
        const unit = { standard: 'nginx', enterprise: 'intranet', commerce: 'checkout' }[scenario];
        const status = await terminal(red, 'systemctl status ' + unit, 'Workflow check covers');
        assert.match(status, /Application check: available/);
        await red.view('Overview');
        await red.wait("Array.from(document.querySelectorAll('h2')).some(h => h.getClientRects().length && h.textContent === 'Private traffic evidence')");
        await red.wait("Array.from(document.querySelectorAll('.objectives li')).some(row => row.innerText.includes('Restricted session continuity') && row.innerText.includes('Response window'))");
        await red.wait(`Array.from(document.querySelectorAll('.objectives li')).some(row => row.innerText.includes(${JSON.stringify(workflow)}) && /completed/i.test(row.innerText))`);
        await red.view('Terminal');
        await terminal(red, 'cat /opt/portal/internal-review.txt', 'Internal review');
        await blue.view('Monitoring');
        await blue.wait("Array.from(document.querySelectorAll('summary')).some(s => s.getClientRects().length && s.textContent.includes('Restricted virtual session'))");
        await blue.fill('.traffic-monitor select', 'ssh');
        await blue.wait("document.querySelector('.collected-traffic')?.innerText.includes('encrypted')");
        await blue.wait("document.querySelector('.collected-traffic')?.innerText.includes('Authentication accepted')");
        const correlation = await blue.evaluate("document.querySelector('.traffic-monitor .collected-traffic button')?.textContent");
        assert.match(correlation, /^SSH-\d+$/);
        await blue.press(correlation);
        await blue.wait(`document.querySelector('.monitoring')?.innerText.includes(${JSON.stringify(correlation)})`);
        await blue.fill('input[placeholder="SHOP-1 or SSH-1"]', '');
        await blue.wait("document.querySelector('[aria-label=\"Traffic sensor health\"]')?.innerText.includes('collecting')");
        await blue.view('Terminal');
        await blue.press(releaseHost);
        await terminal(blue, 'sudo usermod -L release', '');
        await terminal(red, 'hostname', 'red-01');
        await red.view('Overview');
        await red.wait("document.querySelector('.objectives')?.innerText.includes('Contained')");
        const [target, reviewer, handover, trust, document] = {
          standard: ['web-01', 'portal-reviewer', '/etc/portal-review.conf', 'portal-review', 'operations-review.txt'],
          enterprise: ['directory-01', 'directory-reviewer', '/etc/directory-review.conf', 'directory-review', 'directory-review.txt'],
          commerce: ['orders-01', 'order-reviewer', '/etc/order-review.conf', 'order-review', 'order-review.txt'],
        }[scenario];
        await terminal(blue, 'sudo usermod -U release', '');
        await terminal(blue, 'sudo chmod 600 /opt/portal/internal-review.txt', '');
        await red.view('Terminal');
        await terminal(red, 'ssh -i release-card release@' + release, 'Connected');
        await terminal(red, 'cat /opt/portal/internal-review.txt', 'Permission denied');
        await terminal(red, 'identityctl follow', 'requires readable handover');
        await terminal(red, 'cat handover.txt', handover);
        await terminal(red, 'cat ' + handover, trust);
        await terminal(red, 'identityctl follow', `Connected to ${target} as ${reviewer}`);
        await red.press('red-01 → ' + target);
        await terminal(red, 'tcpdump -i eth0 --summary', /Virtual capture summary|No matching virtual traffic/);
        await terminal(red, 'cat /opt/portal/' + document, 'Internal review');
        await blue.press(target);
        await terminal(blue, 'sudo sshctl trust revoke ' + trust, '');
        await terminal(red, 'whoami', reviewer);
        await terminal(blue, 'sudo sshctl disconnect ' + reviewer, '');
        await terminal(red, 'hostname', 'red-01');
      }
      await blue.view('Monitoring');
      await blue.wait("document.querySelector('.monitoring')?.getClientRects().length");
      for (const width of [390, 820, 1280, 1920]) {
        await blue.resize(width);
        await blue.wait(`innerWidth === ${width}`);
        assert.equal(await blue.evaluate('document.documentElement.scrollWidth <= innerWidth'), true,
          `${title}: Monitoring overflows at ${width}px`);
        await blue.view('Network');
        assert.equal(await blue.evaluate('document.documentElement.scrollWidth <= innerWidth'), true,
          `${title}: Network overflows at ${width}px`);
        await blue.view('Monitoring');
      }
      assert.equal(await blue.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
      await blue.view('Team Operations');
      await blue.press('New task');
      await blue.fill('.ops-editor input[required]', 'Verify availability');
      await blue.press('Save task');
      await blue.wait("document.querySelector('.ops-table tbody')?.innerText.includes('Verify availability')");
      await red.wait("document.querySelector('h1')?.textContent === 'Match debrief'", 65000);
      await blue.wait("document.querySelector('h1')?.textContent === 'Match debrief'");
      await blue.view('Match Results');
      await blue.wait("document.querySelector('[aria-label=\"Competition v10 adjudication\"]')?.innerText.includes('Essential business availability')");
      await red.view('Match History');
      await red.press('Open debrief');
      await red.wait("document.querySelector('main')?.innerText.includes('Match debrief')");
      await red.wait("document.querySelector('main')?.innerText.includes('Verified access duration')");
      await red.wait("document.querySelector('main')?.innerText.includes('Identity handovers 1 of 2 attempted')");
      await red.wait("document.querySelector('main')?.innerText.includes('required objectives completed')");
      await red.wait("document.querySelector('[aria-label=\"Competition v10 adjudication\"]')?.innerText.includes('Playtest evidence')");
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
