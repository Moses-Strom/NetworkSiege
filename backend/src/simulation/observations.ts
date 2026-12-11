import { z } from 'zod';
import type { MatchConfig, Role } from '../../../shared';
import { portNumber, timestamp } from './snapshotValidation';
import { captureEvidenceSchema, maxTrafficEvidence } from './traffic';

const device = z.string().min(1).max(32);
const address = z.string().max(15).optional();
const step = z.enum(['environment', 'discovery', 'exposure', 'service', 'evidence', 'commerce', 'traffic']);
export const playerObservationSchema = z.object({
  steps: z.array(step).max(step.options.length),
  traffic: z.array(captureEvidenceSchema).max(maxTrafficEvidence).optional(),
  probes: z.array(z.object({
    from: device, to: device, sourceAddress: address, targetAddress: address, probe: z.enum(['ICMP', 'HTTP']), reachable: z.boolean(), at: timestamp,
  }).strict()).max(32),
  exposures: z.array(z.object({
    deviceId: device, from: device, targetAddress: address, at: timestamp,
    endpoints: z.array(z.object({
      port: portNumber, protocol: z.enum(['http', 'dns', 'ssh', 'journal', 'auth', 'repository', 'scenario-change', 'local',
        'database', 'inventory', 'mail']),
      transport: z.enum(['tcp', 'udp']),
    }).strict()).max(32),
  }).strict()).max(16),
}).strict();

export type PlayerObservations = z.infer<typeof playerObservationSchema>;
export type GuidanceStep = z.infer<typeof step>;
export const emptyObservations = (): PlayerObservations => ({ steps: [], probes: [], exposures: [] });

export function trafficGuidance(role: Role, difficulty: MatchConfig['difficulty'], steps: readonly GuidanceStep[]) {
  return {
    text: difficulty !== 'beginner' ? 'Corroborate a virtual connection using traffic metadata' : role === 'red'
      ? 'Compare a connection from your workstation with its captured traffic' : 'Read a capture from an authorized virtual interface',
    done: steps.includes('traffic'),
  };
}

export function guidanceFor(difficulty: MatchConfig['difficulty'], role: Role, steps: GuidanceStep[], recovered: boolean,
  patchVerified?: boolean, kernel?: { installed: boolean; active: boolean; verified: boolean }) {
  if (role === 'spectator' || (difficulty !== 'beginner' && difficulty !== 'intermediate')) return;
  const beginner = difficulty === 'beginner';
  const entry = (id: GuidanceStep, text: string) => ({ text, done: steps.includes(id) });
  if (role === 'red') return beginner ? [
    entry('environment', 'Inspect your virtual workstation environment'),
    entry('discovery', 'Identify another virtual device'),
    entry('exposure', 'Observe service exposure on a virtual device'),
    entry('service', 'Verify a service responds from your current context'),
  ] : [
    entry('discovery', 'Establish what is visible from your environment'),
    entry('exposure', 'Identify relevant service exposure'),
    entry('service', 'Validate reachability at the application layer'),
  ];
  return [
    ...(beginner ? [entry('environment', 'Inspect your authorized virtual console')] : []),
    entry('service', beginner ? 'Check the health of a required service' : 'Establish a service health baseline'),
    entry('evidence', beginner ? 'Find a relevant warning or error in an authorized journal' : 'Investigate operational evidence'),
    { text: beginner ? 'Verify service health after your team resolves an incident' : 'Validate the result of a team response', done: recovered },
    ...(patchVerified === undefined ? [] : [{ text: beginner
      ? 'Review package advisories, apply the security update, and verify the running service after maintenance'
      : 'Verify security maintenance on the application server', done: patchVerified }]),
    ...(kernel ? [
      { text: beginner ? 'Review the system update. Some security fixes take effect only after reboot.' :
        'Stage the kernel security update', done: kernel.installed },
      { text: 'Activate the updated kernel and verify service recovery', done: kernel.active && kernel.verified },
    ] : []),
  ];
}
