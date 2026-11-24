import type { RequiredServiceStatus } from '../../../shared';
import { VirtualNetwork } from './network';

export class Availability {
  private readonly availableMs = new Map<string, number>();
  private observedMs = 0;

  advance(network: VirtualNetwork, elapsedMs: number) {
    if (elapsedMs <= 0) return;
    this.observedMs += elapsedMs;
    for (const { id, from } of network.required) {
      if (network.available(from, id)) this.availableMs.set(id, (this.availableMs.get(id) ?? 0) + elapsedMs);
    }
  }

  status(network: VirtualNetwork): RequiredServiceStatus[] {
    return network.required.map(({ id, from, name }) => {
      const available = network.available(from, id);
      const availableMs = this.availableMs.get(id) ?? 0;
      return {
        id, name, available, availableMs, observedMs: this.observedMs,
        uptimePercent: this.observedMs ? Math.round(1000 * availableMs / this.observedMs) / 10 : (available ? 100 : 0)
      };
    });
  }
}

export function calculateScore(services: RequiredServiceStatus[], recoveries: number, completed: number, defended = 0) {
  const observed = services.reduce((total, service) => total + service.observedMs, 0);
  const available = services.reduce((total, service) => total + service.availableMs, 0);
  const availabilityPoints = observed ? Math.round(60 * available / observed) : 0;
  const recoveryPoints = 10 * recoveries;
  const objectivePoints = 30 * completed;
  const preventionPoints = 10 * defended;
  const blue = availabilityPoints + recoveryPoints + preventionPoints;
  const red = objectivePoints;
  const winner = blue === red ? 'tie' : blue > red ? 'blue' : 'red';
  return { score: { blue, red }, availabilityPoints, recoveryPoints, objectivePoints, preventionPoints, winner } as const;
}
