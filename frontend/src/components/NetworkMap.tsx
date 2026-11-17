import React, { useState } from 'react';
import './NetworkMap.css';

interface Device {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  status: 'online' | 'offline' | 'compromised' | 'partial-compromise' | 'degraded';
}

const NetworkMap: React.FC<{ 
  selectedDevice: string | null; 
  onSelectDevice: (id: string) => void; 
}> = ({ selectedDevice, onSelectDevice }) => {
  const [devices] = useState<Device[]>([
    { id: 'firewall', name: 'Firewall', type: 'security', x: 200, y: 150, status: 'online' },
    { id: 'webserver', name: 'Web Server', type: 'application', x: 400, y: 150, status: 'online' },
    { id: 'logserver', name: 'Logging Server', type: 'monitoring', x: 300, y: 300, status: 'online' },
    { id: 'dnsserver', name: 'DNS Server', type: 'infrastructure', x: 150, y: 300, status: 'online' },
    { id: 'databaseserver', name: 'Database Server', type: 'application', x: 450, y: 300, status: 'degraded' },
    { id: 'mailserver', name: 'Mail Server', type: 'application', x: 100, y: 200, status: 'offline' },
    { id: 'ids', name: 'Intrusion Detection System', type: 'security', x: 350, y: 200, status: 'online' },
    { id: 'proxyserver', name: 'Proxy Server', type: 'application', x: 250, y: 100, status: 'partial-compromise' },
    { id: 'authserver', name: 'Authentication Server', type: 'infrastructure', x: 100, y: 350, status: 'compromised' }
  ]);

  const handleDeviceClick = (id: string) => {
    onSelectDevice(id);
  };

  // Function to get status color
  const getStatusColor = (status: Device['status']) => {
    switch (status) {
      case 'online': return '#4caf50';
      case 'offline': return '#f44336';
      case 'compromised': return '#ff9800';
      case 'partial-compromise': return '#ff9800';
      case 'degraded': return '#ffc107';
      default: return '#9e9e9e';
    }
  };

  return (
    <div className="network-map">
      <h2>Network Topology</h2>
      
      {/* SVG for the network map */}
      <svg width="600" height="400" className="network-svg">
        {/* Connections between devices */}
        <line x1="250" y1="175" x2="350" y2="175" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="350" y1="175" x2="300" y2="325" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="250" y1="175" x2="200" y2="150" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="400" y1="150" x2="350" y2="200" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="100" y1="200" x2="150" y2="300" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="450" y1="300" x2="400" y2="150" stroke="#9e9e9e" strokeWidth="2" />
        <line x1="100" y1="350" x2="150" y2="300" stroke="#9e9e9e" strokeWidth="2" />
        
        {/* Device representations */}
        {devices.map(device => (
          <g key={device.id}>
            <circle
              cx={device.x}
              cy={device.y}
              r="40"
              fill={getStatusColor(device.status)}
              stroke="#333"
              strokeWidth="2"
              className={`device-circle ${selectedDevice === device.id ? 'selected' : ''}`}
              onClick={() => handleDeviceClick(device.id)}
            />
            <text
              x={device.x}
              y={device.y + 5}
              textAnchor="middle"
              fill="white"
              fontSize="12"
              fontWeight="bold"
            >
              {device.name.substring(0, 3)}
            </text>
          </g>
        ))}
      </svg>

      <div className="legend">
        <div className="legend-item">
          <div className="status-indicator online"></div>
          <span>Online</span>
        </div>
        <div className="legend-item">
          <div className="status-indicator offline"></div>
          <span>Offline</span>
        </div>
        <div className="legend-item">
          <div className="status-indicator compromised"></div>
          <span>Compromised</span>
        </div>
        <div className="legend-item">
          <div className="status-indicator partial-compromise"></div>
          <span>Partial Compromise</span>
        </div>
        <div className="legend-item">
          <div className="status-indicator degraded"></div>
          <span>Degraded</span>
        </div>
      </div>
    </div>
  );
};

export default NetworkMap;