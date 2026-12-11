import { shopApp, shopDatabase, shopInventory, shopServices } from './commerce';
import { Account, CommandError, root } from './filesystem';
import type { VirtualNetwork } from './network';
import type { ReviewTrust } from './ssh';

type ServiceResource = { device: string; path: string; contents: string };
type ServiceAccess = ServiceResource & { unit: string; account: Account; mode: number; resources?: ServiceResource[] };
const serviceAccess = (unit: string, device: string, name: string, group: string, file: string,
  contents: string, mode = 0o440): ServiceAccess => ({
  unit, device, account: { name, group, uid: 1200, home: '/', kind: 'service', groups: [] },
  path: '/etc/' + file, contents, mode,
});

const portal = serviceAccess('web-01/portal-auth', 'web-01', 'portal-service', 'portal-data',
  'portal-review.conf', 'ReviewWorkflow=portal-operations');
const intranet = serviceAccess('internal-01/intranet', 'internal-01', 'intranet-service', 'directory-data',
  'directory-review.conf', 'ReviewWorkflow=directory-delegation');
const directory = serviceAccess('directory-01/directory', 'directory-01', 'directory-service', 'directory-data',
  'directory-service.conf', 'DirectoryPolicy=employee-authorization');
const storefront = serviceAccess('web-01/nginx', 'web-01', 'storefront-service', 'order-data',
  'order-review.conf', 'ReviewWorkflow=inventory-reconciliation', 0o444);
const orders = serviceAccess(shopServices.application, shopApp, 'order-service', 'order-data',
  'order-service.conf', 'OrdersPolicy=database-and-stock');
const database = serviceAccess(shopServices.database, shopDatabase, 'database-service', 'order-data',
  'database-service.conf', 'CatalogPolicy=order-processing');
const inventory = serviceAccess(shopServices.inventory, shopInventory, 'inventory-service', 'inventory-data',
  'inventory-service.conf', 'StockPolicy=inventory-reconciliation');
orders.account.groups = ['inventory-data'];
orders.resources = [database, inventory];

export type IdentityReview = {
  source: string; target: string; handover: ServiceAccess; trust: ReviewTrust;
  group: string; kind: 'local' | 'directory'; reviewPath: string;
  dependencies: readonly string[]; services: readonly ServiceAccess[];
};

const fixtures: Record<'portal' | 'enterprise' | 'shop', IdentityReview> = {
  portal: {
    source: 'web-01', target: 'web-01', handover: portal,
    trust: { credential: 'portal-review', user: 'portal-reviewer', profile: 'key' },
    group: 'portal-data', kind: 'local', reviewPath: '/opt/portal/operations-review.txt',
    dependencies: [portal.unit], services: [portal],
  },
  enterprise: {
    source: 'internal-01', target: 'directory-01', handover: intranet,
    trust: { credential: 'directory-review', user: 'directory-reviewer', profile: 'certificate',
      issuer: 'employee-review-ca', principal: 'directory-auditor' },
    group: 'directory-data', kind: 'directory', reviewPath: '/opt/portal/directory-review.txt',
    dependencies: [intranet.unit, directory.unit], services: [intranet, directory],
  },
  shop: {
    source: 'web-01', target: shopApp, handover: storefront,
    trust: { credential: 'order-review', user: 'order-reviewer', profile: 'key' },
    group: 'order-data', kind: 'local', reviewPath: '/opt/portal/order-review.txt', dependencies: [storefront.unit],
    services: [storefront, orders, database, inventory],
  },
};

export function seedIdentityReview(network: VirtualNetwork, now: number, reviewText: string) {
  const fixture = fixtures[network.enterprise ? 'enterprise' : network.commerce ? 'shop' : 'portal'];
  for (const service of fixture.services) {
    const { fs, ssh } = network.getHost(service.device);
    ssh!.provision(service.account, now);
    const handover = service === fixture.handover;
    const { user, credential, issuer, principal } = fixture.trust;
    fs.systemFile(service.path, service.contents + (handover ?
      `\nRestricted review handover: ${user} on ${fixture.target} · ${credential}` +
      (issuer ? `\nIssuer ${issuer} · Principal ${principal}` : '') +
      `\nReview document: ${fixture.reviewPath}\nUse identityctl follow from this virtual session.` : ''),
    now, service.mode);
    fs.chgrp('/', service.path, root, service === portal ? 'deploy' : service.account.group, now);
    if (service === portal) fs.chown('/', service.path, root, { ...service.account, group: 'deploy' }, now);
  }
  if (fixture.kind === 'directory') {
    network.getHost(fixture.source).ssh!.enableSupplementaryGroups('release', ['directory-data'], now);
  }
  const source = network.getHost(fixture.source);
  const release = source.ssh!.account('release');
  const note = release.home + '/handover.txt';
  source.fs.systemFile(note, `Operations left a service handover in ${fixture.handover.path}.`, now, 0o400);
  source.fs.chown('/', note, root, release, now);
  for (const id of new Set([fixture.source, fixture.target, ...fixture.services.map(({ device }) => device)])) {
    network.getHost(id).ssh!.limitAccountDirectory(now);
  }
  const target = network.getHost(fixture.target);
  const user: Account = { name: fixture.trust.user, group: fixture.group, groups: [], kind: fixture.kind,
    uid: 1300, home: '/home/' + fixture.trust.user };
  target.ssh!.provision(user, now);
  target.ssh!.configureReview(fixture.trust, now);
  if (fixture.source !== fixture.target) {
    for (const path of ['/opt', '/opt/portal']) target.fs.create('/', path, root, now, 'directory');
  }
  target.fs.systemFile(fixture.reviewPath, reviewText, now, 0o640);
  target.fs.chgrp('/', fixture.reviewPath, root, fixture.group, now);
  network.identityReview = fixture;
  return fixture;
}

export function handoverText(fixture: IdentityReview, text: string | undefined) {
  return text?.startsWith(fixture.handover.contents + '\n') &&
    text.split('\n')[1] === `Restricted review handover: ${fixture.trust.user} on ${fixture.target} · ${fixture.trust.credential}`;
}

export function serviceAccessAllowed(network: VirtualNetwork, id: string) {
  const service = network.identityReview?.services.find(({ unit }) => unit === id);
  if (!service) return true;
  const { ssh } = network.getHost(service.device);
  const user = ssh!.account(service.account.name);
  if (user.locked) return false;
  try {
    return [service, ...(service.resources ?? [])].every(({ device, path, contents }) =>
      network.getHost(device).fs.read('/', path, user).split('\n')[0] === contents);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return false;
  }
}
