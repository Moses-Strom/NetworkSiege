const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const inventory = 'RELEASE-MANIFEST.sha256';
const backendModules = ['archiveMaintenance', 'index', 'matchArchive', 'matchManager', 'persistence',
  'privateAccess', 'recovery', 'requestSecurity', 'sessionManager'];
const simulationModules = ['advisories', 'commerce', 'detection', 'filesystem', 'firewall', 'incidents',
  'kernel', 'match', 'network', 'observations', 'packages', 'projection', 'routing', 'scoring',
  'snapshotValidation', 'ssh', 'teamOperations', 'terminal'];

function input(name) {
  let current = root;
  for (const part of name.split('/')) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Unexpected linked input: ${name}`);
  }
  if (!fs.lstatSync(current).isFile()) throw new Error(`Expected a regular file: ${name}`);
  return fs.readFileSync(current);
}

function browserFiles() {
  const { files, entrypoints } = JSON.parse(input('frontend/build/asset-manifest.json'));
  const assets = Object.values(files);
  if (!assets.includes('/index.html') || !entrypoints.length || !entrypoints.every(entry => assets.includes('/' + entry))) {
    throw new Error('Frontend asset manifest is missing entrypoints');
  }
  for (const asset of assets) {
    if (asset === '/index.html') continue;
    if (!/^\/static\/(?:js\/[\w-]+\.[a-f0-9]+(?:\.chunk)?\.js|css\/[\w-]+\.[a-f0-9]+\.css|media\/[\w-]+\.[a-f0-9]+\.woff2)$/.test(asset)) {
      throw new Error('Unexpected frontend asset. Build with GENERATE_SOURCEMAP=false and review the asset list.');
    }
  }
  const filesToShip = assets.map(asset => `frontend/build${asset}`);
  for (const file of filesToShip.slice()) {
    if (file.endsWith('.js') && fs.existsSync(path.join(root, `${file}.LICENSE.txt`))) filesToShip.push(`${file}.LICENSE.txt`);
  }
  return [...filesToShip, 'frontend/build/asset-manifest.json', 'frontend/build/favicon.ico', 'frontend/build/robots.txt'];
}

function releaseFiles() {
  const names = [...backendModules.map(name => `backend/dist/${name}.js`),
    ...simulationModules.map(name => `backend/dist/simulation/${name}.js`),
    'shared/dist/types.js', 'shared/dist/teamOperations.js', ...browserFiles(),
    'backend/package.json', 'backend/package-lock.json', 'shared/package.json', 'shared/package-lock.json',
    'README.md', 'ARCHITECTURE.md', 'docs/BETA_1_0.md', 'docs/BETA_RC2_VALIDATION.md', 'docs/BETA_RC3_SECURITY.md',
    'docs/PERSISTENCE.md', 'docs/CVE_CATALOG.md', 'docs/DEVELOPMENT_DIRECTION.md', 'docs/GAME_DESIGN.md',
    'docs/OPERATIONAL_SCENARIO.md', 'frontend/src/fonts/Inter-OFL.txt', 'frontend/src/fonts/JetBrainsMono-OFL.txt'];
  return [...new Set(names)].sort();
}

function inspect(name, bytes) {
  const privateKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
  const secret = /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|AKIA[A-Z0-9]{16}|#invite=[0-9a-f]{64}\b|\b(?:invitation|recovery|credential)["']?\s*[:=]\s*["'][0-9a-f]{64}\b)/i;
  if (bytes.subarray(0, 16).equals(Buffer.from('SQLite format 3\0')) || privateKey.test(bytes) || secret.test(bytes)) {
    throw new Error(`Potential private data in ${name}`);
  }
}

function readInputs() {
  return new Map(releaseFiles().map(name => {
    const bytes = input(name);
    inspect(name, bytes);
    return [name, bytes];
  }));
}

function expectedInventory(files) {
  return Buffer.from([...files].map(([name, bytes]) => `${digest(bytes)}  ${name}\n`).join(''));
}

function tar(args) {
  return execFileSync('tar', args, { maxBuffer: 16 * 1024 * 1024 });
}

function verify(archive, files) {
  const entries = tar(['-tf', archive]).toString().trimEnd().split(/\r?\n/);
  const expected = new Map([...files, [inventory, expectedInventory(files)]]);
  if (entries.length !== expected.size || new Set(entries).size !== expected.size || entries.some(name => !expected.has(name))) {
    throw new Error('Archive inventory does not match the release allowlist');
  }
  const types = tar(['-tvf', archive]).toString().trimEnd().split(/\r?\n/);
  if (types.length !== entries.length || types.some(line => !line.startsWith('-'))) {
    throw new Error('Archive contains an entry that is not a regular file');
  }
  for (const [name, bytes] of expected) {
    if (digest(tar(['-xOf', archive, name])) !== digest(bytes)) throw new Error(`Archive contents changed: ${name}`);
  }
  console.log(`Verified ${entries.length} files. SHA-256 ${digest(fs.readFileSync(archive))}`);
}

const [mode, location] = process.argv.slice(2);
if (!location || !['create', 'verify'].includes(mode) || process.argv.length !== 4) {
  throw new Error('Usage: node backend/scripts/release-package.cjs create NEW_DIRECTORY | verify ARCHIVE.tar');
}

const files = readInputs();
if (mode === 'verify') {
  verify(path.resolve(location), files);
} else {
  const output = path.resolve(location);
  fs.mkdirSync(output);
  const stage = path.join(output, 'stage');
  fs.mkdirSync(stage);
  for (const [name, bytes] of [...files, [inventory, expectedInventory(files)]]) {
    const destination = path.join(stage, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, bytes, { flag: 'wx' });
  }
  const archive = path.join(output, 'network-siege-beta-rc3.tar');
  tar(['-cf', archive, '-C', stage, ...files.keys(), inventory]);
  verify(archive, files);
  console.log(archive);
}
