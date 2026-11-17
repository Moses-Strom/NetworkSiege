import React, { useState } from 'react';
import './App.css';
import NetworkMap from './components/NetworkMap';
import EnhancedDevicePanel from './components/EnhancedDevicePanel';
import EventFeed from './components/EventFeed';

function App() {
  const [selectedDevice, setSelectedDevice] = useState<string | null>(null);

  // Helper function to get device by ID
  const getDeviceById = (id: string) => {
    const devices = [
      { id: 'firewall', name: 'Firewall', type: 'security', x: 200, y: 150, status: 'online' },
      { id: 'webserver', name: 'Web Server', type: 'application', x: 400, y: 150, status: 'online' },
      { id: 'logserver', name: 'Logging Server', type: 'monitoring', x: 300, y: 300, status: 'online' },
      { id: 'dnsserver', name: 'DNS Server', type: 'infrastructure', x: 150, y: 300, status: 'online' },
      { id: 'databaseserver', name: 'Database Server', type: 'application', x: 450, y: 300, status: 'degraded' },
      { id: 'mailserver', name: 'Mail Server', type: 'application', x: 100, y: 200, status: 'offline' },
      { id: 'ids', name: 'Intrusion Detection System', type: 'security', x: 350, y: 200, status: 'online' },
      { id: 'proxyserver', name: 'Proxy Server', type: 'application', x: 250, y: 100, status: 'partial-compromise' },
      { id: 'authserver', name: 'Authentication Server', type: 'infrastructure', x: 100, y: 350, status: 'compromised' }
    ];
    
    return devices.find(device => device.id === id) || null;
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>Network Siege</h1>
        <p>Red Team vs Blue Team Cybersecurity Simulation</p>
      </header>
      
      <main className="app-main">
        <div className="network-container">
          <NetworkMap 
            selectedDevice={selectedDevice} 
            onSelectDevice={setSelectedDevice} 
          />
        </div>
        
        <div className="sidebar">
          <EnhancedDevicePanel device={selectedDevice ? getDeviceById(selectedDevice) : null} />
          <EventFeed />
        </div>
      </main>
    </div>
  );
}

export default App;