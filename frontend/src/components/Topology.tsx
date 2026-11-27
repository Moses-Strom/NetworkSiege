import { useId, useRef, useState } from 'react';
import type { SimulationSnapshot } from '../../../shared/src/types';

type Device = SimulationSnapshot['devices'][number];
type Interface = Device['interfaces'][number];
type Endpoint = { key: string; host: Device; interfaces: Interface[] };
const rowHeight = 116;
const columnWidth = 224;

function DeviceIcon({ category }: { category: Device['category'] }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    {category === 'workstation' ? <path d="M3 4h18v12H3zM12 16v4m-4 0h8" />
      : category === 'dns' ? <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" />
      : category === 'monitoring' ? <path d="M3 4h18v16H3zM5 13h3l2-5 3 8 2-4h4" />
      : category === 'router' ? <path d="M3 9h18v9H3zM7 13h2m2 0h2m3 0h2M7 9V5m10 4V5" />
      : category === 'firewall' ? <path d="M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Zm-4 9h8m-4-4v8" />
      : <path d="M4 4h16v7H4zm0 9h16v7H4zm3 1v3m0-12v3m4 0h6m-6 9h6" />}
  </svg>;
}

export function Topology({ view, selected, select }: {
  view: SimulationSnapshot; selected: string | undefined; select: (id: string) => void;
}) {
  const heading = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined);
  const [zoom, setZoom] = useState(100);
  const segmentIds = new Set(view.segments.map(({ id }) => id));
  const endpoints = (segment: string) => view.devices.reduce<Endpoint[]>((nodes, host) => {
    const interfaces = host.interfaces.filter((iface) => segment ? iface.segment === segment : !segmentIds.has(iface.segment));
    if (interfaces.length || (!segment && !host.interfaces.length)) nodes.push({ key: `${segment}/${host.id}`, host, interfaces });
    return nodes;
  }, []);
  const groups = view.segments.map((segment) => ({
    ...segment, nodes: endpoints(segment.id),
  })).filter(({ id, nodes }) => nodes.length || view.links.some(({ from, to }) => from === id || to === id));
  const ungrouped = endpoints('');
  if (ungrouped.length) groups.push({ id: '', name: 'Other devices', cidr: '', nodes: ungrouped });
  const width = Math.max(1, groups.length) * columnWidth;
  const height = 76 + Math.max(1, ...groups.map(({ nodes }) => nodes.length)) * rowHeight;
  const points = new Map<string, { x: number; y: number }>();
  const primary = new Map<string, string>();
  const interfacePoints = new Map<string, string>();
  groups.forEach(({ id, nodes }, column) => {
    const x = (column + .5) * columnWidth;
    if (!nodes.length) points.set(id, { x, y: 108 });
    nodes.forEach(({ host, key, interfaces }, row) => {
      points.set(key, { x, y: 108 + row * rowHeight });
      for (const { address } of interfaces) interfacePoints.set(`${host.id}/${address}`, key);
      if (interfaces.includes(host.interfaces[0]) || !primary.has(host.id)) primary.set(host.id, key);
    });
  });
  const secondary = groups.reduce<Endpoint[]>((nodes, group) => {
    nodes.push(...group.nodes.filter(({ key, host }) => primary.get(host.id) !== key));
    return nodes;
  }, []);
  const minimumWidth = groups.length > 3 ? groups.length * 116 : 0;
  const styleFor = (point: { x: number; y: number }) => ({
    left: `${point.x / width * 100}%`, top: `${point.y / height * 100}%`,
  });

  function fit() {
    setZoom(100);
    if (viewport.current) {
      viewport.current.scrollLeft = 0;
      viewport.current.scrollTop = 0;
    }
  }

  return <section className="panel topology" aria-labelledby={heading}>
    <div className="topology-toolbar">
      <div><h2 id={heading}>Network topology</h2><p className="hint">{view.devices.length} {view.devices.length === 1 ? 'device' : 'devices'} in view</p></div>
      {groups.length > 0 && <div className="topology-controls" aria-label="Topology zoom">
        <button type="button" className="secondary" aria-label="Zoom out" disabled={zoom === 100}
          onClick={() => setZoom(zoom - 25)}>−</button>
        <output aria-label="Zoom level">{zoom}%</output>
        <button type="button" className="secondary" aria-label="Zoom in" disabled={zoom === 200}
          onClick={() => setZoom(zoom + 25)}>+</button>
        <button type="button" className="secondary" onClick={fit}>Fit to view</button>
      </div>}
    </div>
    {groups.length === 0 ? <p className="topology-empty">No devices are visible in this view.</p> :
      <div className="topology-viewport" ref={viewport} data-zoomed={zoom !== 100 || minimumWidth > 0}
        tabIndex={0} aria-label="Network diagram. Scroll to pan."
        onPointerDown={(event) => {
          if ((zoom === 100 && !minimumWidth) || event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('button')) return;
          const element = event.currentTarget;
          drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
          element.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX;
          event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY;
        }}
        onLostPointerCapture={() => { drag.current = undefined; }}>
        <div className="topology-canvas" style={{ width: `${zoom}%`, minWidth: minimumWidth * zoom / 100, height: Math.max(280, height) * zoom / 100 }}>
          <div className="topology-segments" style={{ gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))` }}>
            {groups.map(({ id, name, cidr }) => <div className="topology-segment" key={id}>
              <h3>{name}</h3>{cidr && <span className="mono">{cidr}</span>}
            </div>)}
          </div>
          <svg className="topology-edges" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
            {secondary.map(({ key, host }) => {
              const start = points.get(primary.get(host.id)!)!;
              const end = points.get(key)!;
              return <path key={key} d={`M ${start.x} ${start.y} L ${end.x} ${end.y}`}
                className="topology-membership" data-selected={host.id === selected} vectorEffect="non-scaling-stroke" />;
            })}
            {view.links.map(({ from, to, sourceAddress, targetAddress, probe, reachable }) => {
              const source = sourceAddress === undefined ? primary.get(from) ?? from : interfacePoints.get(`${from}/${sourceAddress}`);
              const destination = targetAddress === undefined ? primary.get(to) ?? to : interfacePoints.get(`${to}/${targetAddress}`);
              if (!source || !destination) return null;
              const start = points.get(source);
              const end = points.get(destination);
              if (!start || !end) return null;
              const bend = probe === 'HTTP' ? 60 : 0;
              const dx = end.x - start.x;
              const dy = end.y - start.y;
              const length = Math.hypot(dx, dy) || 1;
              const midX = (start.x + end.x) / 2 - bend * dy / length;
              const midY = (start.y + end.y) / 2 + bend * dx / length;
              return <path key={`${from}/${sourceAddress}/${to}/${targetAddress}/${probe}`}
                d={`M ${start.x} ${start.y} Q ${midX} ${midY} ${end.x} ${end.y}`}
                data-reachable={reachable} data-selected={from === selected || to === selected} vectorEffect="non-scaling-stroke" />;
            })}
          </svg>
          {groups.map(({ id, name, nodes }) => nodes.length ? nodes.map(({ key, host, interfaces }) => (
            <button type="button" className="topology-node" key={key} style={styleFor(points.get(key)!)}
              title={[host.name, ...interfaces.map(({ name, address }) => `${name} ${address}`), host.category, host.status].filter(Boolean).join(' · ')}
              aria-label={[host.name, ...interfaces.map(({ name, address }) => `${name} ${address}`), host.status === 'unknown' ? 'Health unknown' : host.status]
                .filter(Boolean).join(', ')}
              aria-pressed={selected === host.id} onClick={() => select(host.id)}>
              <DeviceIcon category={host.category} />
              <span><strong>{host.name}</strong><small>{interfaces[0]?.address}{interfaces.length > 1 && ` +${interfaces.length - 1}`}
                {interfaces.length > 0 && interfaces.every(({ up }) => up === false) && ' · Down'}</small></span>
              <i className="device-dot" data-state={host.status} aria-hidden="true" />
            </button>
          )) : <div className="topology-node topology-probe" key={id} style={styleFor(points.get(id)!)} aria-label={name}>
            <DeviceIcon category="workstation" /><span>{view.links.find(({ from, to }) => from === id || to === id)?.probe} probe</span>
          </div>)}
        </div>
      </div>}
    {(view.links.length > 0 || secondary.length > 0) && <div className="topology-legend">
      {view.links.length > 0 && <><span>Reachable check</span><span className="topology-unavailable">Unavailable check</span></>}
      {secondary.length > 0 && <span className="topology-membership-key">Same device across segments</span>}
    </div>}
  </section>;
}
