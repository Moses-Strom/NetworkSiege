import type { IncidentId, ObjectiveView } from '../../../shared';
import { external, portal, VirtualNetwork } from './network';

interface IncidentDefinition {
  id: IncidentId;
  title: string;
  description: string;
  deviceId: string;
  unit: string;
  observation: string;
  canApply: (network: VirtualNetwork) => boolean;
  apply: (network: VirtualNetwork, now: number) => void;
  recovered: (network: VirtualNetwork) => boolean;
}

// These exercise events directly toggle fictional state. They model observable
// consequences and recovery without modeling an intrusion procedure.
export const incidentCatalog: readonly IncidentDefinition[] = [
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

export interface IncidentState {
  definition: IncidentDefinition;
  outcome: ObjectiveView['outcome'];
  resolvesAt?: number;
  recovered: boolean;
}
