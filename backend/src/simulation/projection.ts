import type { Role, SimulationSnapshot } from '../../../shared';
import { operator } from './filesystem';
import { SimulationMatch } from './match';
import { collector, external, portal, workstation } from './network';
import { calculateScore } from './scoring';

export function projectSimulation(match: SimulationMatch, roomId: string, playerId: string, role: Role): SimulationSnapshot {
  const { network, phase } = match;
  const ended = phase === 'ended';
  const blue = role === 'blue';
  const red = role === 'red';
  const details = blue || ended;
  const hosts = [...network.hosts.values()].filter(({ id }) => match.operational
    ? ended || ((blue || red) && match.knows(playerId, role, id))
    : details || id === 'web-01');
  const devices: SimulationSnapshot['devices'] = hosts.map((host) => {
    const services = [...network.services.values()].filter((unit) => unit.deviceId === host.id)
      .filter((unit) => details || unit.id === portal)
      .map((unit) => {
        const required = details && match.operational && network.required.find(({ id }) => id === unit.id);
        return {
          unit: unit.unit, port: unit.port, running: unit.startedAt !== null,
          available: required ? network.requiredAvailable(required.from, unit.id)
            : network.available(details ? host.id : external, unit.id)
        };
      });
    const status = !host.online ? 'offline' : services.some((unit) => !unit.available) ? 'degraded' : 'operational';
    return {
      id: host.id, name: host.id, interfaces: host.interfaces.map((iface) => ({ ...iface })), status,
      ...(details && { os: host.os.name, services }),
      ...(!ended && (blue || (match.operational && red && host.id === workstation)) &&
        { terminal: match.operational ? match.console(playerId, host.id) : { user: operator.name, cwd: match.cwd(playerId, host.id) } }),
      ...(match.operational && blue && !ended && {
        firewall: host.firewall.status(true), forwarding: network.forwardingStatus(host.id)
      })
    };
  });
  const links: SimulationSnapshot['links'] = [];
  if (!match.operational || details) {
    for (const [index, host] of hosts.entries()) {
      for (const target of hosts.slice(index + 1)) {
        links.push({ from: host.id, to: target.id, probe: 'ICMP',
          reachable: network.reachable(host.id, target) && network.reachable(target.id, host) });
      }
    }
  }
  if (hosts.some(({ id }) => id === 'web-01')) {
    links.push({ from: external, to: 'web-01', probe: 'HTTP', reachable: network.available(external, portal) });
  }
  const required = match.availability.status(network);
  const competition = match.competition;
  const competitionScore = competition?.getScore(ended);
  const scoring = competitionScore ?? calculateScore(required, match.operational ? 0 : match.incidents.filter(({ recovered }) => recovered).length,
    match.incidents.filter(({ outcome }) => outcome === 'completed').length,
    match.incidents.filter(({ outcome }) => outcome === 'exhausted').length);
  const collectorAvailable = network.available('soc-01', collector);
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
  return {
    roomId, scenario: 'Small Business Portal', phase, role, serverNow: match.now,
    phaseEndsAt: phase === 'preparation' ? match.preparationEndsAt : match.endsAt,
    matchEndsAt: match.endsAt, devices, links, events,
    segments: network.segments.filter(({ id }) => match.operational
      ? hosts.some(({ interfaces }) => interfaces.some(({ segment }) => segment === id))
      : details || id !== 'operations').map((segment) => ({ ...segment })),
    requiredServices: match.operational && !ended
      ? (blue ? required.map((service, index) => hosts.some((host) => service.id.startsWith(host.id + '/'))
          ? service : { ...service, id: 'required-' + index })
        : required.filter(({ id }) => id === portal).map((service) => ({ ...service, id: 'public-portal' })))
      : details ? required : required.filter(({ id }) => id === portal),
    ...(match.operational && { operational: true }),
    ...(red && !ended && match.operational && {
      assignedObjective: match.assignedObjective, objectiveNotice: match.objectiveNotice
    }),
    ...(blue && !ended && { monitoringOnline: collectorAvailable }),
    ...(ended ? { score: scoring.score } : blue ? { score: { blue: scoring.score.blue } } :
      red ? { score: { red: scoring.score.red } } : {}),
    ...(competition && (ended || blue || red) && {
      scoreHistory: competition.history(ended, role, (id) => match.incidents.find(({ definition }) => definition.id === id)!.definition.title)
    }),
    ...(competition && ended && { availabilityHistory: competition.availabilityHistory() }),
    ...(competition && (blue || red) && { teamNotes: match.getNotes(role) }),
    ...((red || ended) && {
      objectives: match.incidents.map(({ definition, outcome, resolvesAt }, index) => ({
        id: definition.id, title: definition.title, description: match.operational ? [
          'Keep a required portal unit stopped through the response window.',
          'Maintain a virtual remote session through the response window.',
          'Keep the portal in maintenance mode through the response window.'
        ][index] : definition.description, outcome,
        ...(outcome === 'pending' && { resolvesAt })
      }))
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
      debrief: {
        winner: scoring.winner, availabilityPoints: scoring.availabilityPoints, recoveryPoints: scoring.recoveryPoints,
        objectivePoints: scoring.objectivePoints, timelineTruncated: match.timelineTruncated,
        ...(match.operational && { preventionPoints: scoring.preventionPoints }),
        ...(competitionScore && { disruptionPoints: competitionScore.disruptionPoints })
      }
    })
  };
}
