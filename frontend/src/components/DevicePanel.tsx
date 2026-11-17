import React from 'react';
import './DevicePanel.css';

interface DeviceInfo {
  id: string;
  name: string;
  type: string;
  status: 'online' | 'offline' | 'compromised';
  ipAddress: string;
  services: { name: string; status: 'running' | 'stopped'; port: number }[];
  lastUpdate: string;
}

const DevicePanel: React.FC<{ deviceName: string | null }> = ({ deviceName }) => {
  // Mock data for devices
  const mockDevices: Record<string, DeviceInfo> = {
    firewall: {
      id: 'firewall',
      name: 'Firewall',
      type: 'Security',
      status: 'online',
      ipAddress: '192.168.1.10',
      services: [
        { name: 'SSH', status: 'running', port: 22 },
        { name: 'HTTP', status: 'running', port: 80 },
        { name: 'HTTPS', status: 'running', port: 443 }
      ],
      lastUpdate: '2026-11-16 14:30:22'
    },
    webserver: {
      id: 'webserver',
      name: 'Web Server',
      type: 'Application',
      status: 'online',
      ipAddress: '192.168.1.20',
      services: [
        { name: 'HTTP', status: 'running', port: 80 },
        { name: 'HTTPS', status: 'running', port: 443 },
        { name: 'FTP', status: 'stopped', port: 21 }
      ],
      lastUpdate: '2026-11-16 14:32:15'
    },
    logserver: {
      id: 'logserver',
      name: 'Logging Server',
      type: 'Monitoring',
      status: 'online',
      ipAddress: '192.168.1.30',
      services: [
        { name: 'Syslog', status: 'running', port: 514 },
        { name: 'HTTP', status: 'running', port: 8080 }
      ],
      lastUpdate: '2026-11-16 14:31:47'
    }
  };

  const selectedDevice = deviceName ? mockDevices[deviceName] : null;

  if (!selectedDevice) {
    return (
      <div className="device-panel">
        <h3>Device Information</h3>
        <p>Please select a device from the network map to view details.</p>
      </div>
    );
  }

  // Function to get status color
  const getStatusColor = (status: DeviceInfo['status']) => {
    switch (status) {
      case 'online': return '#4caf50';
      case 'offline': return '#f44336';
      case 'compromised': return '#ff9800';
      default: return '#9e9e9e';
    }
  };

  return (
    <div className="device-panel">
      <h3>Device Information</h3>
      
      <div className="device-header">
        <h4>{selectedDevice.name}</h4>
        <span 
          className={`status-badge ${selectedDevice.status}`}
          style={{ backgroundColor: getStatusColor(selectedDevice.status) }}
        >
          {selectedDevice.status.charAt(0).toUpperCase() + selectedDevice.status.slice(1)}
        </span>
      </div>

      <div className="device-details">
        <p><strong>Type:</strong> {selectedDevice.type}</p>
        <p><strong>IP Address:</strong> {selectedDevice.ipAddress}</p>
        <p><strong>Last Update:</strong> {selectedDevice.lastUpdate}</p>
        
        <h5>Services</h5>
        <div className="services-list">
          {selectedDevice.services.map((service, index) => (
            <div key={index} className={`service-item ${service.status}`}>
              <span>{service.name}</span>
              <span>Port: {service.port}</span>
              <span className={`status-text ${service.status}`}>
                {service.status.charAt(0).toUpperCase() + service.status.slice(1)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default DevicePanel;