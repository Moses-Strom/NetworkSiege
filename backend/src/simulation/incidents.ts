import type { IncidentId, ObjectiveView } from '../../../shared';
import { external, internalApp, portal, VirtualNetwork, workstation } from './network';
import { shopApp, shopMail, shopServices } from './commerce';

interface IncidentDefinition {
  id: IncidentId;
  title: string;
  description: string;
  deviceId: string;
  unit: string;
}

interface ExerciseIncidentDefinition extends IncidentDefinition {
  observation: string;
  canApply: (network: VirtualNetwork) => boolean;
  apply: (network: VirtualNetwork, now: number) => void;
  recovered: (network: VirtualNetwork) => boolean;
}

export const portalAccessObjective: IncidentDefinition = {
  id: 'account-activity',
  title: 'Sustain access to the internal review',
  description: 'Investigate public service information, then demonstrate that a restricted virtual session can read an internal review through the response window.',
  deviceId: 'web-01',
  unit: 'sshd',
};

// These exercise events directly toggle fictional state. They model observable
// consequences and recovery without modeling an intrusion procedure.
export const incidentCatalog: readonly ExerciseIncidentDefinition[] = [
  {
    id: 'web-disruption', title: 'Portal interruption',
    description: 'Simulate an unplanned portal service stop. The objective holds while the unit stays stopped.',
    deviceId: 'web-01', unit: 'nginx', observation: 'nginx stopped unexpectedly',
    canApply: (net) => net.allowsScenarioChange() && net.available(external, portal),
    apply: (net) => { net.service(portal).startedAt = null; },
    recovered: (net) => net.service(portal).startedAt !== null
  },
  {
    id: 'account-activity', title: 'Unexpected account activity',
    description: 'Inject a fictional session notice. The objective holds until Operations clears the session.',
    deviceId: 'web-01', unit: 'sshd', observation: 'Unexpected session recorded for the virtual operator account',
    canApply: (net) => net.available('soc-01', 'web-01/sshd'),
    apply: (net) => { net.unexpectedActivity = true; },
    recovered: (net) => !net.unexpectedActivity
  },
  {
    id: 'config-drift', title: 'Portal configuration drift',
    description: 'Apply a fictional maintenance profile when the exercise change channel permits it.',
    deviceId: 'web-01', unit: 'nginx', observation: 'Unexpected portal profile applied: maintenance',
    canApply: (net) => net.allowsScenarioChange() && net.available(external, portal),
    apply: (net, now) => {
      net.portalProfile = 'maintenance';
      net.writePortalConfig(now);
    },
    recovered: (net) => net.portalProfile === 'approved'
  }
];

export const enterpriseIncidents: readonly ExerciseIncidentDefinition[] = [
  {
    id: 'web-disruption', title: 'Intranet continuity exercise',
    description: 'Observe the employee intranet, then request the fictional continuity exercise. The objective holds while the intranet unit stays stopped.',
    deviceId: 'internal-01', unit: 'intranet', observation: 'Continuity exercise stopped the intranet unit',
    canApply: (net) => net.available(workstation, internalApp),
    apply: (net) => { net.service(internalApp).startedAt = null; },
    recovered: (net) => net.requiredAvailable('employee-01', internalApp),
  },
  {
    id: 'account-activity', title: 'Directory account review',
    description: 'Observe the portal and request a synthetic directory session for Blue to review.',
    deviceId: 'directory-01', unit: 'directory', observation: 'Exercise session flagged for directory account review',
    canApply: (net) => net.available(workstation, portal) && !net.unexpectedActivity,
    apply: (net) => { net.unexpectedActivity = true; },
    recovered: (net) => !net.unexpectedActivity,
  },
  {
    id: 'config-drift', title: 'Portal change control exercise',
    description: 'Observe the portal and request its fictional maintenance profile while the exercise channel is open.',
    deviceId: 'web-01', unit: 'nginx', observation: 'Exercise changed the portal to its maintenance profile',
    canApply: (net) => net.available(workstation, portal) && net.portalAccess === 'standard',
    apply: (net, now) => { net.portalProfile = 'maintenance'; net.writePortalConfig(now); },
    recovered: (net) => net.requiredAvailable('employee-01', portal),
  },
];

export const commerceIncidents: readonly ExerciseIncidentDefinition[] = [
  {
    id: 'web-disruption', title: 'Checkout continuity drill',
    description: 'Verify the storefront responds, then request a checkout drill. The synthetic checkout unit pauses while the catalog stays open.',
    deviceId: 'web-01', unit: 'checkout', observation: 'Continuity drill paused checkout intake',
    canApply: (network) => network.commerce!.acceptingOrders(network),
    apply: (network) => { network.service(shopServices.checkout).startedAt = null; },
    recovered: (network) => network.commerce!.acceptingOrders(network),
  },
  {
    id: 'account-activity', title: 'Notification continuity drill',
    description: 'Verify the storefront responds, then request a notification drill. Synthetic orders can still commit while delivery is paused.',
    deviceId: shopMail, unit: 'order-notify', observation: 'Continuity drill paused order notification delivery',
    canApply: (network) => network.available(shopApp, shopServices.notifications),
    apply: (network) => { network.service(shopServices.notifications).startedAt = null; },
    recovered: (network) => network.available(shopApp, shopServices.notifications),
  },
  {
    id: 'config-drift', title: 'Storefront maintenance drill',
    description: 'Verify the storefront responds, then request a scheduled maintenance drill. The fictional storefront enters its maintenance profile.',
    deviceId: 'web-01', unit: 'nginx', observation: 'Continuity drill activated the storefront maintenance profile',
    canApply: (network) => network.requiredAvailable(external, portal),
    apply: (network, now) => { network.portalProfile = 'maintenance'; network.writePortalConfig(now); },
    recovered: (network) => network.requiredAvailable(external, portal),
  },
];

export interface IncidentState {
  definition: IncidentDefinition | ExerciseIncidentDefinition;
  outcome: ObjectiveView['outcome'];
  resolvesAt?: number;
  recovered: boolean;
}
