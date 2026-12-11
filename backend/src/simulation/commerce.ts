import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CommandError, root } from './filesystem';
import type { VirtualNetwork } from './network';
import type { TrafficContext } from './traffic';

export const shopHost = 'web-01';
export const shopApp = 'orders-01';
export const shopDatabase = 'db-01';
export const shopInventory = 'inventory-01';
export const shopMail = 'mail-01';
export const shopCustomer = 'client';
export const shopDomain = 'store.siege.test';
const shopIntervalMs = 30_000;

export function shopAttemptAt(startsAt: number, endsAt: number, id: number) {
  const attackMs = endsAt - startsAt;
  const first = attackMs > shopIntervalMs ? shopIntervalMs : Math.floor(attackMs / 2);
  return startsAt + first + (id - 1) * shopIntervalMs;
}

export const shopServices = {
  storefront: 'web-01/nginx',
  application: 'orders-01/order-api',
  database: 'db-01/catalog-db',
  inventory: 'inventory-01/stock',
  checkout: 'web-01/checkout',
  notifications: 'mail-01/order-notify',
} as const;

const fixtures = {
  [shopServices.database]: { path: '/etc/catalog-db.conf', text: 'Database=shop\nServiceAccount=order-service\nGrants=catalog:read,orders:append' },
  [shopServices.inventory]: { path: '/etc/stock.conf', text: 'Catalog=training\nStockSource=local' },
  [shopServices.application]: { path: '/etc/order-api.conf', text: 'Database=db-01\nInventory=inventory-01' },
  [shopServices.checkout]: { path: '/etc/checkout.conf', text: 'AcceptOrders=yes' },
  [shopServices.notifications]: { path: '/etc/order-notify.conf', text: 'Delivery=virtual-inbox' },
};
const configFor = (id: string) => fixtures[id as keyof typeof fixtures];
export const shopDrillSchema = z.enum(['storefront', 'checkout', 'notifications']);
export type ShopDrill = z.infer<typeof shopDrillSchema>;
const sku = z.enum(['notebook', 'desk-lamp', 'mug']);
const count = z.number().int().min(0).max(2880);
const initialStock = 1000;
const recordLimit = 32;
const orders = z.array(z.object({
  id: count.positive(), at: z.number().int().nonnegative().safe(), sku, notified: z.boolean(),
}).strict()).max(recordLimit);
const snapshot = z.object({
  attempts: count,
  committed: count,
  notifications: count,
  sold: z.tuple([count.max(initialStock), count.max(initialStock), count.max(initialStock)]),
  lastResult: z.enum(['checkout-unavailable', 'notification-unavailable', 'delivered']).optional(),
  orders,
  protectedDrills: z.array(shopDrillSchema).max(3),
}).strict();
type ShopState = z.infer<typeof snapshot>;

export class Commerce {
  private state: ShopState = { attempts: 0, committed: 0, notifications: 0, sold: [0, 0, 0], orders: [], protectedDrills: [] };
  private readonly offset: number;

  constructor(seed: string) {
    this.offset = createHash('sha256').update(seed).digest()[0];
  }

  snapshot() { return this.state; }

  restore(value: unknown, startsAt: number, endsAt: number, now: number) {
    const state = snapshot.parse(value);
    const first = shopAttemptAt(startsAt, endsAt, 1);
    const attempts = Math.max(0, 1 + Math.floor((Math.min(now, endsAt - 1) - first) / shopIntervalMs));
    if (state.attempts !== attempts || state.committed > attempts || state.notifications > state.committed ||
        state.sold.reduce((total, sold) => total + sold, 0) !== state.committed ||
        sku.options.some((product, index) => state.sold[index] < state.orders.filter(({ sku }) => sku === product).length ||
          state.sold[index] > Math.ceil(attempts / sku.options.length)) ||
        state.orders.length !== Math.min(recordLimit, state.committed) ||
        (state.lastResult === undefined) !== (attempts === 0) ||
        new Set(state.protectedDrills).size !== state.protectedDrills.length ||
        state.orders.filter(({ notified }) => notified).length > state.notifications ||
        state.orders.some((order, index) => order.id > attempts || order.at !== shopAttemptAt(startsAt, endsAt, order.id) ||
          order.sku !== this.product(order.id) || (index > 0 && order.id <= state.orders[index - 1].id))) {
      throw new Error('Invalid commerce activity');
    }
    this.state = state;
  }

  installConfig(network: VirtualNetwork, id: string, now: number) {
    const config = configFor(id);
    if (!config) throw new CommandError('No managed configuration for that service');
    network.getHost(network.service(id).deviceId).fs.systemFile(config.path, config.text, now, 0o640);
  }

  configHealthy(network: VirtualNetwork, id: string) {
    const config = configFor(id);
    if (!config) return true;
    try {
      return network.getHost(network.service(id).deviceId).fs.read('/', config.path, root).trim() === config.text;
    } catch (error) {
      if (!(error instanceof CommandError)) throw error;
      return false;
    }
  }

  acceptingOrders(network: VirtualNetwork, trace?: TrafficContext): boolean {
    const ready = !trace || network.localServiceReady(shopServices.checkout);
    return network.requiredAvailable(shopCustomer, shopServices.storefront, trace, ready) &&
      network.available(shopHost, shopServices.checkout);
  }

  private productIndex(id: number) { return (this.offset + id - 1) % sku.options.length; }

  private product(id: number) { return sku.options[this.productIndex(id)]; }

  run(network: VirtualNetwork, now: number) {
    const id = ++this.state.attempts;
    const trace = network.traffic && { at: now, transaction: id };
    const previous = this.state.lastResult;
    if (!this.acceptingOrders(network, trace)) {
      this.state.lastResult = 'checkout-unavailable';
    } else {
      const order = { id, at: now, sku: this.product(id), notified: false };
      this.state.orders.push(order);
      if (this.state.orders.length > recordLimit) this.state.orders.shift();
      this.state.sold[this.productIndex(id)]++;
      this.state.committed++;
      order.notified = network.observeService(shopApp, shopServices.notifications, trace);
      if (order.notified) this.state.notifications++;
      this.state.lastResult = order.notified ? 'delivered' : 'notification-unavailable';
    }
    return previous === this.state.lastResult ? undefined : this.state.lastResult;
  }

  isProtected(drill: ShopDrill) { return this.state.protectedDrills.includes(drill); }

  protect(drill: ShopDrill) {
    if (this.isProtected(drill)) return false;
    this.state.protectedDrills.push(drill);
    return true;
  }

  orderSummary() {
    return `Attempts: ${this.state.attempts}\nCommitted orders: ${this.state.committed}\nNotifications delivered: ${this.state.notifications}`;
  }

  orderTable() {
    return ['Order\tProduct\tNotification', ...this.state.orders.map(({ id, sku, notified }) =>
      `SHOP-${id}\t${sku}\t${notified ? 'delivered' : 'failed'}`)].join('\n');
  }

  inventoryTable() {
    return ['Product\tIn stock', ...sku.options.map((product, index) =>
      `${product}\t${initialStock - this.state.sold[index]}`)].join('\n');
  }
}
