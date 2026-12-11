const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');

// Preloaded only in the harness's isolated production backend child.
function recordCheckpointTimings() {
  const { Persistence } = require('../dist/persistence');
  const write = Persistence.prototype.putRoom;
  const eventLoop = monitorEventLoopDelay({ resolution: 20 });
  eventLoop.enable();
  let samples = [];
  Persistence.prototype.putRoom = function (...args) {
    const started = performance.now();
    try {
      return write.apply(this, args);
    } finally {
      samples.push(performance.now() - started);
    }
  };
  process.on('message', (message) => {
    if (message === 'measure') {
      const eventLoopMs = Object.fromEntries([50, 95, 99].map((percentile) => [
        `p${percentile}`, eventLoop.count ? eventLoop.percentile(percentile) / 1e6 : null,
      ]));
      process.send({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss, peakRssKiB: process.resourceUsage().maxRSS, samples, eventLoopMs });
      eventLoop.reset();
      samples = [];
    }
  });
}

function options() {
  const limits = { matches: [3, 1, 20], perTeam: [2, 2, 4], seconds: [28, 10, 1800], interval: [650, 250, 5000], rematches: [0, 0, 5] };
  const values = Object.fromEntries(Object.entries(limits).map(([key, [value]]) => [key, value]));
  for (const argument of process.argv.slice(2)) {
    const [key, raw] = argument.replace(/^--/, '').split('=');
    const bounds = limits[key];
    const value = Number(raw);
    if (!bounds || !Number.isInteger(value) || value < bounds[1] || value > bounds[2]) {
      throw new Error('Use --matches=1..20 --perTeam=2..4 --seconds=10..1800 --interval=250..5000 --rematches=0..5');
    }
    values[key] = value;
  }
  return values;
}

function measure(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const quantile = (percent) => sorted.length ? Number(sorted[Math.ceil(sorted.length * percent) - 1].toFixed(2)) : null;
  return { samples: sorted.length, p50: quantile(0.5), p95: sorted.length >= 20 ? quantile(0.95) : null,
    p99: sorted.length >= 100 ? quantile(0.99) : null };
}

async function run() {
  const { io } = require('../../frontend/node_modules/socket.io-client');
  const settings = options();
  const temporary = mkdtempSync(path.join(tmpdir(), 'siege-team-load-'));
  const database = path.join(temporary, 'load.sqlite');
  const sockets = new Set();
  const samples = { terminal: [], mutation: [], teammateDelivery: [], checkpoints: [], roomInfoRpc: [], monitoring: [] };
  const resources = [];
  const stats = { commands: 0, mutations: 0, conflicts: 0, rejected: 0, timeouts: 0, alerts: 0,
    connectionFailures: 0, reconnectAttempts: 0, reconnectSuccesses: 0, maintenanceVerified: 0, networkRecoveries: 0,
    captures: 0, nanoSaves: 0, archives: 0 };
  const entry = path.resolve(__dirname, '../dist/index.js');
  const id = () => randomBytes(16).toString('hex');
  let backend;
  let url;

  function waitFor(emitter, name, select = () => true, { reportTimeout = false, rejectOnError = false, signal } = {}) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        if (reportTimeout) stats.timeouts++;
        reject(new Error('Timed out waiting for ' + name));
      }, 12000);
      function cleanup() {
        clearTimeout(timeout);
        emitter.off(name, receive);
        if (rejectOnError) emitter.off('error', fail);
        signal?.removeEventListener('abort', abort);
      }
      function receive(payload) {
        if (!select(payload)) return;
        cleanup();
        resolve(payload);
      }
      function fail({ message }) {
        cleanup();
        reject(new Error(message));
      }
      function abort() {
        cleanup();
        resolve(undefined);
      }
      emitter.on(name, receive);
      if (rejectOnError) emitter.on('error', fail);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  function rpc(client, action, request, reply, select) {
    const result = waitFor(client.socket, reply, select, { reportTimeout: true, rejectOnError: true });
    client.socket.emit(action, request);
    return result;
  }

  async function boot() {
    const started = performance.now();
    backend = spawn(process.execPath, ['--require', __filename, entry], {
      env: { ...process.env, SIEGE_MODE: 'development', SIEGE_HOST: '127.0.0.1', PORT: '0',
        SIEGE_DB_PATH: database, SIEGE_INVITES_FILE: undefined, SIEGE_PRIVATE_ORIGIN: undefined },
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    });
    const child = backend;
    url = await Promise.race([
      waitFor(child.stdout, 'data', (chunk) => String(chunk).includes('http://127.0.0.1:'))
        .then((chunk) => String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)[0]),
      once(child, 'exit').then(([code]) => { throw new Error('Backend exited during startup with code ' + code); }),
    ]);
    return performance.now() - started;
  }

  async function takeMetrics(stage) {
    const received = waitFor(backend, 'message', (message) => !!message.cpu);
    backend.send('measure');
    const { samples: writes, ...usage } = await received;
    samples.checkpoints.push(...writes);
    resources.push({ stage, processId: backend.pid, elapsedSeconds: Number(((performance.now() - wallStart) / 1000).toFixed(2)), ...usage,
      databaseBytes: statSync(database).size,
      walBytes: statSync(database + '-wal', { throwIfNoEntry: false })?.size ?? 0 });
  }

  async function stop() {
    for (const socket of sockets) socket.disconnect();
    sockets.clear();
    if (!backend || backend.exitCode !== null || backend.signalCode !== null) return;
    const exit = once(backend, 'exit');
    backend.kill();
    await exit;
  }

  async function connect(client = {}) {
    client.socket = io(url, { transports: ['websocket'], reconnection: false, autoConnect: false });
    sockets.add(client.socket);
    client.socket.on('error', ({ message }) => { stats.rejected++; process.stderr.write(message + '\n'); });
    client.socket.on('connect_error', () => { stats.connectionFailures++; });
    client.socket.on('simulation-snapshot', (view) => { client.view = view; });
    const connected = waitFor(client.socket, 'connect');
    client.socket.connect();
    await connected;
    if (!client.credential) Object.assign(client, await rpc(client, 'create-session', {}, 'session-created'));
    else {
      stats.reconnectAttempts++;
      const restored = waitFor(client.socket, 'simulation-snapshot');
      await rpc(client, 'reconnectPlayer', { credential: client.credential }, 'reconnect-success');
      await restored;
      stats.reconnectSuccesses++;
    }
    return client;
  }

  const request = (client, room) => ({ roomId: room.id, credential: client.credential, matchId: room.matchId });
  function roundSettings(seed, durationMinutes) {
    return { difficulty: 'beginner', durationMinutes, preparationSeconds: 5, seed };
  }

  async function ready(player, room) {
    await rpc(player, 'set-ready', { ...request(player, room), playerId: player.playerId, isReady: true }, 'room-snapshot',
      ({ players }) => players.some(({ id, isReady }) => id === player.playerId && isReady));
  }

  async function startRound(room) {
    const host = room.players[0];
    const started = waitFor(host.socket, 'simulation-snapshot');
    await rpc(host, 'start-match', request(host, room), 'room-snapshot', ({ phase }) => phase === 'preparation');
    const { matchId, matchEndsAt } = await started;
    Object.assign(room, { matchId, matchEndsAt });
  }

  async function createRoom(index) {
    const room = { id: 'load-' + index };
    room.players = await Promise.all(Array.from({ length: settings.perTeam * 2 }, () => connect()));
    const host = room.players[0];
    await rpc(host, 'create-room', { ...request(host, room), config: {
      maxRedPlayers: settings.perTeam, maxBluePlayers: settings.perTeam, maxSpectators: 0,
      ...roundSettings('local-load-' + index, Math.ceil((settings.seconds + 25) / 60)),
      scenario: 'e-commerce', ruleset: 'operational',
    } }, 'room-created');
    for (const [i, player] of room.players.entries()) {
      player.side = i < settings.perTeam ? 'red' : 'blue';
      const credentials = request(player, room);
      await rpc(player, 'join-room', { ...credentials, playerName: player.side + ' ' + i }, 'room-snapshot');
      await rpc(player, 'set-player-role', { ...credentials, playerId: player.playerId, role: player.side }, 'room-snapshot',
        ({ players }) => players.some(({ id, role }) => id === player.playerId && role === player.side));
      await ready(player, room);
    }
    await startRound(room);
    return room;
  }

  async function command(room, player, deviceId, command, editorSave) {
    const started = performance.now();
    stats.commands++;
    const answer = await rpc(player, 'simulation-action', {
      ...request(player, room), action: { kind: 'terminal', deviceId, command, ...(editorSave && { editorSave }) },
    }, 'simulation-reply', (reply) => !!reply.result);
    assert.equal(answer.result.exitCode, 0, answer.result.output);
    samples.terminal.push(performance.now() - started);
    return answer.result;
  }

  async function update(room, player, teammate, fields, record) {
    const requestId = id();
    const recordId = record?.id ?? requestId;
    const revision = (record?.revision ?? 0) + 1;
    const started = performance.now();
    stats.mutations++;
    const controller = new AbortController();
    const delivered = waitFor(teammate.socket, 'simulation-snapshot',
      (view) => view.teamOperations?.records.some((item) => item.id === recordId && item.revision >= revision),
      { reportTimeout: true, signal: controller.signal })
      .then(() => ({ elapsed: performance.now() - started }), (error) => ({ error }));
    try {
      const { teamOperation } = await rpc(player, 'simulation-action', { ...request(player, room), action: {
        kind: 'team-operation', requestId, fields, ...(record && { edit: { id: recordId, expectedRevision: record.revision } }),
      } }, 'simulation-reply', (reply) => reply.teamOperation?.requestId === requestId);
      samples.mutation.push(performance.now() - started);
      if (teamOperation.status === 'conflict') stats.conflicts++;
      else {
        const delivery = await delivered;
        if (delivery.error) throw delivery.error;
        samples.teammateDelivery.push(delivery.elapsed);
      }
      return teamOperation.record;
    } finally {
      controller.abort();
    }
  }

  const wallStart = performance.now();
  try {
    await boot();
    const rooms = await Promise.all(Array.from({ length: settings.matches }, (_, i) => createRoom(i)));
    async function checkOperations(room) {
      const blue = room.players[settings.perTeam];
      await command(room, blue, 'db-01', 'sudo systemctl stop catalog-db');
      const alert = blue.view.detectionAlerts.find(({ rule }) => rule === 'service-outages');
      assert.ok(alert, 'Expected collector evidence for virtual database outage');
      stats.alerts++;
      await command(room, blue, 'db-01', 'sudo systemctl start catalog-db');
      room.alert = 'alert/' + alert.id;
      for (const state of ['down', 'up']) {
        await command(room, blue, 'soc-01', 'sudo ip link set dev eth0 ' + state);
        assert.equal(blue.view.monitoringOnline, state === 'up');
      }
      stats.networkRecoveries++;
      for (const input of ['sudo apt update', 'sudo apt install --only-upgrade openssh-server',
        'sudo systemctl restart sshd', 'patchctl verify']) {
        await command(room, blue, 'web-01', input);
      }
      stats.maintenanceVerified++;
    }
    await Promise.all(rooms.map(checkOperations));
    console.error(`Started ${rooms.length} loopback matches with ${sockets.size} WebSocket clients.`);
    const setupCommands = stats.commands;
    const concurrentStart = performance.now();
    async function workloadWindow(seconds) {
      const until = performance.now() + seconds * 1000;
      let failure;
      await Promise.all(rooms.flatMap((room) => room.players.map(async (player, index) => {
        const sideStart = player.side === 'red' ? 0 : settings.perTeam;
        const teammate = room.players[sideStart + (index - sideStart + 1) % settings.perTeam];
        const fields = player.side === 'blue' && index === sideStart ? {
          kind: 'investigation', title: 'Database recovery', description: 'Local exercise', severity: 'High',
          notes: '', resolution: '', status: 'Investigating', assignee: player.playerId, evidenceKeys: [room.alert],
        } : {
          kind: 'task', title: 'Check exercise status ' + index, description: 'Local exercise',
          priority: 'Normal', status: 'In progress', assignee: teammate.playerId,
        };
        try {
          for (let iteration = 0; !failure && performance.now() < until; iteration++) {
            const batch = performance.now();
            await command(room, player, player.side === 'red' ? 'red-01' : 'admin-01', player.side === 'red' ? 'pwd' : 'shopctl status');
            player.record = await update(room, player, teammate, { ...fields, description: 'Checked virtual state ' + iteration }, player.record);
            if (iteration % 20 === 0) {
              const device = player.side === 'red' ? 'red-01' : 'web-01';
              if (player.side === 'red') await command(room, player, device, 'dig store.siege.test');
              await command(room, player, device, (player.side === 'blue' ? 'sudo ' : '') + 'tcpdump -i eth0 -c 3');
              stats.captures++;
              const started = performance.now();
              // The server emits the requested projection immediately after room-info.
              const monitoring = player.side === 'blue' && waitFor(player.socket, 'simulation-snapshot',
                (view) => view.matchId === room.matchId && Array.isArray(view.monitoredTraffic),
                { reportTimeout: true });
              await rpc(player, 'get-room-info', request(player, room), 'room-info');
              samples.roomInfoRpc.push(performance.now() - started);
              if (monitoring) {
                await monitoring;
                samples.monitoring.push(performance.now() - started);
              }
            }
            if (player.side === 'blue' && iteration % 40 === 0) {
              const file = '/tmp/load-notes-' + index;
              const { editor } = await command(room, player, 'web-01', 'nano ' + file);
              await command(room, player, 'web-01', 'nano', { id: editor.id, text: 'Inspection ' + iteration });
              stats.nanoSaves++;
            }
            await delay(Math.max(0, settings.interval - (performance.now() - batch)));
          }
        } catch (error) {
          failure ??= error;
        }
      })));
      if (failure) throw failure;
    }

    async function workload(seconds, stage) {
      for (let completed = 0; completed < seconds;) {
        const windowSeconds = Math.min(60, seconds - completed);
        await workloadWindow(windowSeconds);
        completed += windowSeconds;
        if (completed < seconds) await takeMetrics(stage + ' at ' + completed + 's');
      }
    }

    await workload(settings.seconds / 2, 'first process');
    const workloadBeforeRestart = performance.now() - concurrentStart;
    await takeMetrics('before restart');
    const firstHalf = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, values.length]));
    await stop();
    const restoreMs = await boot();
    const reconnectStart = performance.now();
    await Promise.all(rooms.flatMap((room) => room.players.map(async (player) => {
      await connect(player);
      assert.ok(player.view.teamOperations.records.some(({ id, revision }) =>
        id === player.record.id && revision === player.record.revision));
    })));
    const reconnectMs = performance.now() - reconnectStart;
    console.error(`Restored ${stats.reconnectSuccesses} WebSocket clients after the backend restart.`);
    const workloadAfterRestart = performance.now();
    await workload(settings.seconds / 2, 'restarted process');
    const workloadMs = workloadBeforeRestart + performance.now() - workloadAfterRestart;
    const loadCommands = stats.commands - setupCommands;
    let archivedFlows = 0;
    let forwardedFlows = 0;
    async function checkArchive(room) {
      await delay(Math.max(0, room.matchEndsAt + 200 - Date.now()));
      for (const side of ['red', 'blue']) {
        const player = room.players.find((client) => client.side === side);
        const archive = await rpc(player, 'get-historical-match', request(player, room), 'historical-match');
        assert.equal(archive.view.teamOperations.records.length, settings.perTeam);
        assert.ok(archive.view.teamOperations.records.every((record) => record.team === side));
        if (side === 'blue') {
          const traffic = archive.view.trafficMetrics;
          assert.ok(traffic?.flows > 0, 'Expected traffic metrics in the archived round');
          assert.equal(archive.view.monitoredTraffic, undefined);
          archivedFlows += traffic.flows;
          forwardedFlows += traffic.forwarded;
        }
      }
      stats.archives++;
    }
    await Promise.all(rooms.map(checkArchive));
    await takeMetrics('after archive');
    const mainLatency = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, values.length]));
    for (let round = 1; round <= settings.rematches; round++) {
      await Promise.all(rooms.map(async (room) => {
        const host = room.players[0];
        const lobby = await rpc(host, 'prepare-rematch', { ...request(host, room),
          settings: roundSettings(room.id + '-round-' + round, 1) }, 'room-snapshot',
        ({ phase, matchId }) => phase === 'lobby' && matchId !== room.matchId);
        room.matchId = lobby.matchId;
        for (const player of room.players) {
          player.record = undefined;
          await ready(player, room);
        }
        await startRound(room);
        await checkOperations(room);
      }));
      await workloadWindow(15);
      await Promise.all(rooms.map(async (room) => {
        await checkArchive(room);
        const host = room.players[0];
        const { entries } = await rpc(host, 'list-match-history', { roomId: room.id, credential: host.credential }, 'match-history');
        assert.equal(entries.length, round + 1);
      }));
      await takeMetrics('after rematch ' + round);
    }
    const finalUsage = new Map(resources.map((sample) => [sample.processId, sample]));
    const activeCpuMs = [...finalUsage.values()].reduce((sum, { cpu }) => sum + (cpu.user + cpu.system) / 1000, 0);
    const duration = (performance.now() - wallStart) / 1000;
    console.log(JSON.stringify({
      matches: rooms.length, players: rooms.length * settings.perTeam * 2, rematchesPerRoom: settings.rematches,
      elapsedSeconds: Number(duration.toFixed(2)), activeWorkloadSeconds: Number((workloadMs / 1000).toFixed(2)),
      commandThroughputPerSecond: Number((loadCommands * 1000 / workloadMs).toFixed(2)),
      latencyMs: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, measure(values.slice(0, mainLatency[name]))])),
      latencyByProcessMs: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, {
        beforeRestart: measure(values.slice(0, firstHalf[name])), afterRestart: measure(values.slice(firstHalf[name], mainLatency[name])),
      }])),
      resources,
      restoreToListenMs: Number(restoreMs.toFixed(2)), clientReconnectMs: Number(reconnectMs.toFixed(2)),
      backendCpuMs: Number(activeCpuMs.toFixed(2)),
      backendAverageCpuPercentOfOneCore: Number((activeCpuMs / (duration * 10)).toFixed(2)),
      backendPeakRssMiB: Number((Math.max(...resources.map(({ rss, peakRssKiB }) => Math.max(rss, peakRssKiB * 1024))) / 2 ** 20).toFixed(2)),
      rejectedOrTimedOutRate: (stats.rejected + stats.timeouts) / (stats.commands + stats.mutations),
      archivedFlows, forwardedFlows,
      ...stats,
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ incompleteRun: true, settings, ...stats }));
    throw error;
  } finally {
    await stop();
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main !== module) recordCheckpointTimings();
else run().catch((error) => { console.error(error); process.exitCode = 1; });
