import { z } from 'zod';
import type { Account } from './filesystem';
import { CommandError, root } from './filesystem';
import { timestamp } from './snapshotValidation';
import { VirtualNetwork, workstation } from './network';
import { shopServices } from './commerce';

export const portalHost = 'web-01';
export const reviewPath = '/opt/portal/internal-review.txt';
export const accessLifetimeMs = 45_000;
const routeIds = z.enum(['support-card', 'release-card']);
export type PortalRouteId = z.infer<typeof routeIds>;

interface Weakness {
  device: string;
  identity: string;
  policy: (network: VirtualNetwork) => boolean;
  entryService: string;
  localDependencies: readonly string[];
  evidence: string;
  publication?: '/' | '/status';
  outcome: 'restricted-review';
  countermeasures: readonly string[];
}

const legacyWeaknesses: Record<PortalRouteId, Weakness> = {
  'support-card': {
    device: portalHost, identity: 'support',
    policy: (network) => network.portalAccess === 'standard',
    entryService: 'web-01/sshd',
    localDependencies: ['web-01/portal-auth'],
    evidence: 'The visitor desk advertises a temporary support grant (support-card, identity support).',
    outcome: 'restricted-review',
    countermeasures: ['Restrict the visitor desk channel', 'Disable the virtual password policy', 'Lock the support identity'],
  },
  'release-card': {
    device: portalHost, identity: 'release',
    policy: () => true,
    entryService: 'web-01/sshd',
    localDependencies: [],
    evidence: 'A release handover lists a temporary review grant (release-card, identity release).',
    outcome: 'restricted-review',
    countermeasures: ['Withdraw the virtual key authorization', 'Lock the release identity', 'Remove review file access'],
  },
};

export interface AccessRules {
  version: 1 | 2;
  lifetime: number;
  hold: number;
  review: { path: string; text: string; title: string; description: string };
  routes: Record<PortalRouteId, Weakness>;
}

export const accessRouteIds = routeIds.options;
export const legacyAccess: AccessRules = {
  version: 1, lifetime: accessLifetimeMs, hold: 20_000,
  review: { path: reviewPath, text: 'Internal review · fictional operations record',
    title: 'Sustain access to the internal review',
    description: 'Investigate public service information, then demonstrate that a restricted virtual session can read an internal review through the response window.' },
  routes: legacyWeaknesses,
};

const publisherPolicy = '/opt/portal/visitor-policy';
export function integratedAccess(scenario: 'portal' | 'enterprise' | 'shop'): AccessRules {
  const device = scenario === 'enterprise' ? 'internal-01' : portalHost;
  const labels = {
    portal: ['Portal review', 'Internal review · fictional portal operations record'],
    enterprise: ['Directory access review', 'Internal review · fictional employee directory access summary'],
    shop: ['Order continuity review', 'Internal review · fictional order and inventory continuity summary'],
  }[scenario];
  return {
    version: 2, lifetime: { portal: 90_000, enterprise: 120_000, shop: 105_000 }[scenario],
    hold: { portal: 20_000, enterprise: 25_000, shop: 25_000 }[scenario],
    review: { path: reviewPath, title: labels[0], text: labels[1],
      description: 'Use service observations to investigate a restricted operations record. Sustain verified read access through the response window.' },
    routes: {
      'support-card': {
        ...legacyWeaknesses['support-card'], publication: '/',
        policy: (network) => network.portalAccess === 'standard' &&
          readableText(network, portalHost, publisherPolicy, root) === 'PublishSupport=yes',
        localDependencies: [scenario === 'shop' ? shopServices.checkout : 'web-01/portal-auth'],
        evidence: 'Visitor handover · virtual identity support · grant label support-card.',
      },
      'release-card': {
        ...legacyWeaknesses['release-card'], device, entryService: device + '/sshd', publication: '/status',
        evidence: 'Release handover · virtual identity release · grant label release-card.',
      },
    },
  };
}

export const portalMetricsSchema = z.object({
  firstDiscoveryAt: timestamp.optional(), firstAccessAt: timestamp.optional(),
  firstVerificationAt: timestamp.optional(), firstDetectionAt: timestamp.optional(),
  firstContainmentAt: timestamp.optional(), preventionAt: timestamp.optional(), completedAt: timestamp.optional(),
  impactMs: z.number().int().nonnegative(),
  routesHardened: z.number().int().min(0).max(2).optional(),
  identity: z.object({
    observations: z.number().int().nonnegative().safe(), attempts: z.number().int().nonnegative().safe(),
    denials: z.number().int().nonnegative().safe(), sessions: z.number().int().nonnegative().safe(),
    closures: z.number().int().nonnegative().safe(), reviews: z.number().int().nonnegative().safe(),
    trustChanges: z.number().int().nonnegative().safe(), groupChanges: z.number().int().nonnegative().safe(),
    serviceDenials: z.number().int().nonnegative().safe(), serviceRecoveries: z.number().int().nonnegative().safe(),
  }).strict().optional(),
}).strict();

export const portalCapabilitySchema = z.object({
  route: z.union([routeIds, z.literal('identity-review')]), scope: z.literal('restricted-review'), createdAt: timestamp, expiresAt: timestamp,
  verifiedAt: timestamp.optional(),
}).strict();

export type PortalCapability = z.infer<typeof portalCapabilitySchema>;

const routeHistory = z.object({
  attemptedAt: timestamp.optional(), blockedAt: timestamp.optional(), grantedAt: timestamp.optional(), remediatedAt: timestamp.optional(),
}).strict();

export const portalAccessSnapshot = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  metrics: portalMetricsSchema,
  routes: z.object({ 'support-card': routeHistory, 'release-card': routeHistory }).strict(),
  reports: z.array(z.tuple([z.guid(), z.object({
    device: z.string().optional(), address: z.string().max(15), at: timestamp, routes: z.array(routeIds).max(2),
  }).strict()])),
  defenseVerifiedAt: timestamp.optional(),
}).strict();

export function publicationPath(path: '/' | '/status') {
  return path === '/' ? '/opt/portal/visitor-notice.txt' : '/opt/portal/release-status.txt';
}

export function seedAccess(network: VirtualNetwork, rules: AccessRules, now: number, releaseName?: string) {
  for (const id of new Set(Object.values(rules.routes).map(({ device }) => device))) {
    const host = network.getHost(id);
    host.ssh!.change('support', '-g', 'deploy', now);
    host.fs.systemFile(rules.review.path, rules.review.text, now, 0o640);
    host.fs.chgrp('/', rules.review.path, root, 'deploy', now);
  }
  const host = network.getHost(portalHost);
  if (rules.version === 1) {
    host.fs.systemFile(publicationPath('/'), [
      'Portal visitor desk · Review service 0.9',
      ...Object.values(rules.routes).map(({ evidence }) => evidence),
      'Review files are kept under /opt/portal.',
    ].join('\n'), now);
    return;
  }
  host.fs.systemFile(publisherPolicy, 'PublishSupport=yes', now, 0o644);
  const release = rules.routes['release-card'];
  const releaseHost = network.getHost(release.device);
  host.fs.systemFile(publicationPath('/'), [
    rules.review.title, rules.routes['support-card'].evidence,
    releaseName ? 'Related employee publication: http://' + releaseName + '/status' : 'Release handover publication: /status',
    'Operations records are kept under /opt/portal.',
  ].join('\n'), now);
  releaseHost.fs.systemFile(publicationPath('/status'), [
    'Release status', release.evidence, 'Operations records are kept under /opt/portal.',
  ].join('\n'), now);
}

export function readableText(network: VirtualNetwork, device: string, path: string, user: Account) {
  try {
    return network.getHost(device).fs.read('/', path, user);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return undefined;
  }
}

export function routeRemediated(network: VirtualNetwork, rules: AccessRules, id: PortalRouteId) {
  const route = rules.routes[id];
  const host = network.getHost(route.device);
  const user = host.ssh!.authenticate(route.identity, id);
  return !route.policy(network) || !user || readableText(network, route.device, rules.review.path, user) === undefined;
}

export function routeAvailable(network: VirtualNetwork, route: Weakness, port: number, address: string) {
  return route.policy(network) && network.service(route.entryService).port === port &&
    network.available(workstation, route.entryService, address) && dependenciesAvailable(network, route);
}

export function dependenciesAvailable(network: VirtualNetwork, route: Weakness) {
  return route.localDependencies.every((service) => network.available(route.device, service));
}

export function portalRoute(rules: AccessRules, identity: string, name: string, device: string) {
  const route = routeIds.safeParse(identity);
  return route.success && rules.routes[route.data].identity === name && rules.routes[route.data].device === device ? route.data : undefined;
}
