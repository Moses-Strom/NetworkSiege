import type { Role, SimulationSnapshot } from '../../../shared';
import { operator } from './filesystem';
import { SimulationMatch } from './match';
import { collector, enterpriseAdmin, enterpriseEmployee, external, portal, workstation } from './network';
import { guidanceFor, trafficGuidance } from './observations';
import { objectiveTarget } from './objectives';
import { adjudicateCompetition10 } from './competition10';
import { kernelAdvisory } from './kernel';
import { calculateScore } from './scoring';
import { contains } from './routing';
import { enterpriseMaintenance } from './scoring';
import { operationEvidence } from './teamOperations';
import { terminalCommandNames } from './terminal';

export function projectSimulation(match: SimulationMatch, roomId: string, playerId: string, role: Role): SimulationSnapshot {
  const { network, phase } = match;
  const ended = phase === 'ended';
  const blue = role === 'blue';
  const red = role === 'red';
  const details = blue || ended;
  const stagedObjectives = match.stagedObjectives;
  const target = stagedObjectives && objectiveTarget(match.difficulty);
  const observations = match.operational && !ended && (red || blue) ? match.playerObservations(playerId) : undefined;
  const hosts = [...network.hosts.values()].filter(({ id }) => match.operational
    ? ended || ((blue || red) && match.knows(playerId, role, id))
    : details || id === 'web-01');
  const terminalSessions = match.operational && !ended && (blue || red)
    ? match.terminalViews(playerId, hosts.map(({ id }) => id).filter((id) => red ? id === workstation : id !== workstation))
    : undefined;
  const remote = new Set(red ? terminalSessions?.map(({ host }) => host) : []);
  const visibleIds = new Set(hosts.map(({ id }) => id));
  const devices: SimulationSnapshot['devices'] = hosts.map((host) => {
    const services = [...network.services.values()].filter((unit) => unit.deviceId === host.id)
      .filter((unit) => details || unit.id === portal)
      .map((unit) => {
        const required = details && match.operational && network.required.find(({ id }) => id === unit.id);
        const dependencies = details ? unit.dependencies.flatMap((id) => {
          const dependency = network.services.get(id);
          return dependency && visibleIds.has(dependency.deviceId) ? [{ deviceId: dependency.deviceId, unit: dependency.unit }] : [];
        }) : [];
        return {
          unit: unit.unit, port: unit.port, running: unit.startedAt !== null,
          available: required ? network.requiredAvailable(required.from, unit.id)
            : network.available(details ? host.id : external, unit.id),
          ...(dependencies.length > 0 && { dependencies }),
        };
      });
    const status = !host.online ? 'offline' : services.some((unit) => !unit.available) ? 'degraded' : 'operational';
    const exposure = observations?.exposures.find(({ deviceId }) => deviceId === host.id);
    const category = host.id === workstation ? 'workstation' : details
      ? host.id === 'dns-01' ? 'dns' : host.id === 'soc-01' ? 'monitoring' : host.id === 'edge-01' ? 'router'
        : [enterpriseAdmin, enterpriseEmployee].includes(host.id) ? 'workstation' : 'linux-server'
      : remote.has(host.id) ? 'linux-server' : undefined;
    const interfaces = network.editableRouting && red && !ended && host.id !== workstation
      ? [...new Set([
        ...(exposure?.targetAddress ? [exposure.targetAddress] : []),
        ...(observations?.probes.flatMap((probe) =>
          probe.to === host.id && probe.targetAddress ? [probe.targetAddress] : []) ?? []),
      ])].map((address) => ({ name: 'Observed', address,
        segment: network.segments.find(({ cidr }) => contains(cidr, address))?.id ?? '' }))
      : host.interfaces.map(({ secondary, ...iface }) => iface);
    return {
      id: host.id, name: host.id, interfaces,
      ...(blue && !ended && network.editableRouting && { routeTable: network.routeStatus(host) }),
      status: match.operational && red && !ended && host.id !== workstation ? 'unknown' : status,
      ...(category && { category }),
      ...(details && { os: host.os.name, services }),
      ...(!details && remote.has(host.id) && { os: host.os.name }),
      ...(exposure && { exposure: { at: exposure.at, from: exposure.from, targetAddress: exposure.targetAddress, endpoints: exposure.endpoints } }),
      ...(!ended && (blue || (match.operational && red && host.id === workstation)) &&
        { terminal: match.operational ? match.console(playerId, host.id) : { user: operator.name, cwd: match.cwd(playerId, host.id) } }),
      ...(match.operational && blue && !ended && {
        firewall: host.firewall.status(true), forwarding: network.forwardingStatus(host.id),
        ...(match.trafficEnabled && { trafficSensor: network.trafficSensorStatus(host.id) }),
      })
    };
  });
  const links: SimulationSnapshot['links'] = [];
  if (!match.operational || ended) {
    for (const [index, host] of hosts.entries()) {
      for (const target of hosts.slice(index + 1)) {
        links.push({ from: host.id, to: target.id, probe: 'ICMP',
          reachable: network.reachable(host.id, target) && network.reachable(target.id, host) });
      }
    }
  }
  if ((!match.operational || details) && hosts.some(({ id }) => id === 'web-01')) {
    links.push({ from: external, to: 'web-01', probe: 'HTTP', reachable: network.available(external, portal) });
  }
  for (const probe of observations?.probes ?? []) {
    if (visibleIds.has(probe.from) && visibleIds.has(probe.to)) links.push(probe);
  }
  const required = match.availability.status(network);
  const evidence = match.competition10;
  const adjudication = ended && evidence && evidence.activeAccessAtDeadline !== undefined && target && stagedObjectives
    ? adjudicateCompetition10({ ...evidence, activeAccessAtDeadline: evidence.activeAccessAtDeadline },
      [...match.incidents.map(({ definition, outcome }) => ({ id: definition.id, outcome })), ...stagedObjectives.views()],
      target, required)
    : undefined;
  const competition = match.competition;
  const competitionScore = competition?.getScore(ended);
  const scoring = competitionScore ?? calculateScore(required, match.operational ? 0 : match.incidents.filter(({ recovered }) => recovered).length,
    match.incidents.filter(({ outcome }) => outcome === 'completed').length,
    match.incidents.filter(({ outcome }) => outcome === 'exhausted').length);
  const collectorAvailable = network.available(network.routedScenario ? enterpriseAdmin : 'soc-01', collector);
  const events = match.events.filter((event) => ended ||
    (blue && !event.private && (event.deviceId === null || event.collected)) ||
    (!blue && event.kind === 'phase'))
    .map(({ id, at, deviceId, unit, kind, severity, message, private: hidden, collected, team }, index): SimulationSnapshot['events'][number] => ({
      id: ended ? id : index + 1, at, deviceId, unit, kind, severity, message,
      ...(ended && { observation: hidden ? 'debrief' : deviceId === null ? 'match' : collected ? 'central' : 'local' }),
      ...(ended && team && { team }),
    }));
  const activeIncident = match.incidents.some(({ outcome, recovered }) =>
    (outcome === 'pending' || outcome === 'completed') && !recovered);
  const detectionAlerts = blue && !ended ? match.detectionAlerts() : undefined;
  const portalProgress = red && !ended ? match.portalProgress(playerId) : undefined;
  const kernel = blue ? network.kernels.get('web-01') : undefined;
  const guidance = match.guided && !ended
    ? guidanceFor(match.difficulty, role, observations?.steps ?? [], blue && match.guidanceRecoveryVerified,
      network.routedScenario ? undefined : network.inventory('web-01')?.verified, kernel && {
        installed: kernel.defaultKernel === kernelAdvisory.fixed,
        active: kernel.running === kernelAdvisory.fixed && kernel.deadline === undefined,
        verified: kernel.verified,
      }) : undefined;
  if (guidance && blue && network.enterprise) {
    guidance.push(
      { text: 'Verify that each configured journal forwarder can reach the collector',
        done: [...network.hosts.keys()].filter((id) => id !== workstation).every((id) => network.forwardingStatus(id) === 'connected') },
      { text: 'Install and verify the tracked Ubuntu and Rocky security updates',
        done: Object.keys(enterpriseMaintenance).every((id) => !!network.inventory(id)?.verified) },
    );
  }
  if (guidance && blue && network.commerce) {
    guidance.push({
      text: match.difficulty === 'beginner' ? 'Inspect storefront, checkout, and notification health from an operations workstation'
        : 'Review customer workflow health',
      done: observations?.steps.includes('commerce') ?? false,
    });
    if (match.difficulty === 'beginner') guidance.push({
      text: 'Verify the security update with checkout working', done: !!network.inventory('web-01')?.verified,
    });
  }
  if (guidance && portalProgress) {
    guidance.push({
      text: match.difficulty === 'beginner' ? 'Read your workstation brief and investigate the public service response' :
        'Compare service observations with available access paths',
      done: portalProgress.investigated,
    });
  }
  if (guidance && match.trafficEnabled) guidance.push(trafficGuidance(role, match.difficulty, observations?.steps ?? []));
  return {
    ...(red && observations?.traffic?.length && { observedTraffic: observations.traffic }),
    roomId, scenario: network.commerce ? 'E-commerce Infrastructure' : network.enterprise ? 'Corporate Enterprise' :
      match.statefulPortal ? 'Small Business Portal · Stateful Access' :
      network.kernels.size ? 'Small Business Portal · Kernel Maintenance' : 'Small Business Portal',
    phase, role, serverNow: match.now,
    phaseEndsAt: phase === 'preparation' ? match.preparationEndsAt : match.endsAt,
    matchEndsAt: match.endsAt, devices, links, events,
    ...(terminalSessions && { terminalSessions }),
    ...(!ended && (red || blue) && { terminalCommands: terminalCommandNames }),
    segments: network.segments.filter(({ id }) => match.operational
      ? devices.some(({ interfaces }) => interfaces.some(({ segment }) => segment === id)) || links.some(({ from }) => from === id)
      : details || id !== 'operations').map((segment) => ({ ...segment })),
    requiredServices: match.operational && !ended
      ? (blue ? required.map((service, index) => hosts.some((host) => service.id.startsWith(host.id + '/'))
          ? service : { ...service, id: 'required-' + index })
        : required.filter(({ id }) => id === portal).map((service) => ({ ...service, id: 'public-portal' })))
      : details ? required : required.filter(({ id }) => id === portal),
    ...(match.operational && { operational: true }),
    ...(evidence && { competitionVersion: 10 }),
    ...(red && !ended && match.operational && {
      assignedObjective: match.assignedObjective, objectiveNotice: match.objectiveNotice
    }),
    ...(blue && !ended && { monitoringOnline: collectorAvailable }),
    ...(blue && !ended && match.trafficEnabled && { monitoredTraffic: match.monitoredTraffic() }),
    ...(ended && match.trafficEnabled && { trafficMetrics: match.trafficMetrics() }),
    ...(detectionAlerts && { detectionAlerts }),
    ...(guidance && { guidance }),
    ...(portalProgress && { portalProgress }),
    ...(ended ? { score: scoring.score } : blue ? { score: { blue: scoring.score.blue } } :
      red ? { score: { red: scoring.score.red } } : {}),
    ...(competition && (ended || blue || red) && {
      scoreHistory: competition.history(ended, role, (id) => match.incidents.find(({ definition }) => definition.id === id)!.definition.title)
    }),
    ...(competition && ended && { availabilityHistory: competition.availabilityHistory() }),
    ...(competition && (blue || red) && { teamNotes: match.getNotes(role) }),
    ...(competition && (blue || red) && {
      teamOperations: match.operations.view(role),
      ...(!ended && { teamEvidence: operationEvidence(match, playerId, role) }),
    }),
    ...((red || ended) && {
      ...(target && { objectiveTarget: target }),
      objectives: [...match.incidents.map(({ definition, outcome, resolvesAt }, index) => ({
        id: definition.id, title: definition.title, description: match.operational && !network.routedScenario && !match.usesAccessRules ? [
          'Keep a required portal unit stopped through the response window.',
          'Maintain a virtual remote session through the response window.',
          'Keep the portal in maintenance mode through the response window.'
        ][index] : definition.description, outcome,
        ...(outcome === 'pending' && { resolvesAt })
      })), ...(stagedObjectives?.views() ?? [])]
    }),
    ...(blue && !ended && !match.operational && match.difficulty === 'normal' && {
      ...(activeIncident && { alert: 'Unexpected activity detected. Review your virtual systems.' }),
      guidance: [
        { text: 'Keep all required services reachable', done: required.every(({ available }) => available) },
        { text: 'Keep central journal collection available', done: collectorAvailable },
        { text: 'Verify an incident recovery', done: match.incidents.some(({ recovered }) => recovered) }
      ]
    }),
    ...(ended && {
      ...(match.portalMetrics && { portalMetrics: match.portalMetrics }),
      debrief: {
        ...(adjudication && { competition10: adjudication.result }),
        winner: adjudication ? adjudication.winner : target ? (match.incidents.filter(({ outcome }) => outcome === 'completed').length +
          stagedObjectives!.views().filter(({ outcome }) => outcome === 'completed').length >= target ? 'red' : 'blue') :
          match.integratedAccessRules ? (match.incidents[0].outcome === 'completed' ? 'red' : 'blue') : scoring.winner,
        availabilityPoints: scoring.availabilityPoints, recoveryPoints: scoring.recoveryPoints,
        objectivePoints: scoring.objectivePoints, timelineTruncated: match.timelineTruncated,
        ...(match.operational && { preventionPoints: scoring.preventionPoints }),
        ...(competitionScore && { disruptionPoints: competitionScore.disruptionPoints })
      }
    })
  };
}
