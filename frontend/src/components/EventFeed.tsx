import React, { useState, useEffect } from 'react';
import './EventFeed.css';

interface SecurityEvent {
  id: string;
  timestamp: string;
  type: 'alert' | 'warning' | 'info' | 'critical' | 'intrusion' | 'malware' | 'compromise' | 'scan' | 'exploit' | 'data-exfil';
  device: string;
  message: string;
  severity: number;
  category?: 'network' | 'application' | 'system' | 'user' | 'security' | 'malware' | 'intrusion';
  source?: string;
  destination?: string;
  details?: {
    attackVector?: string;
    affectedSystems?: string[];
    mitigationSteps?: string[];
  };
}

const EventFeed: React.FC = () => {
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [filteredEvents, setFilteredEvents] = useState<SecurityEvent[]>([]);
  const [filterType, setFilterType] = useState<string>('all');
  const [filterSeverity, setFilterSeverity] = useState<number>(0);
  
  // Mock security events
  const mockEvents: SecurityEvent[] = [
    { id: '1', timestamp: '2026-11-16 14:30:22', type: 'alert', device: 'Web Server', message: 'Unauthorized access attempt detected', severity: 3, category: 'security' },
    { id: '2', timestamp: '2026-11-16 14:28:45', type: 'warning', device: 'Firewall', message: 'High traffic volume from external IP', severity: 2, category: 'network' },
    { id: '3', timestamp: '2026-11-16 14:25:17', type: 'info', device: 'Logging Server', message: 'New user login successful', severity: 1, category: 'user' },
    { id: '4', timestamp: '2026-11-16 14:22:33', type: 'critical', device: 'Web Server', message: 'Potential SQL injection attack', severity: 5, category: 'application' },
    { id: '5', timestamp: '2026-11-16 14:18:56', type: 'alert', device: 'Firewall', message: 'Port scanning detected', severity: 3, category: 'network' },
    { id: '6', timestamp: '2026-11-16 14:15:29', type: 'warning', device: 'Logging Server', message: 'Disk space low on /var/log', severity: 2, category: 'system' },
    { id: '7', timestamp: '2026-11-16 14:12:44', type: 'intrusion', device: 'Firewall', message: 'DDoS attack detected from multiple sources', severity: 5, category: 'network' },
    { id: '8', timestamp: '2026-11-16 14:09:17', type: 'malware', device: 'Web Server', message: 'Malicious script detected in upload directory', severity: 4, category: 'application' },
    { id: '9', timestamp: '2026-11-16 14:05:33', type: 'compromise', device: 'Web Server', message: 'Credential compromise detected in authentication logs', severity: 5, category: 'security' },
    { id: '10', timestamp: '2026-11-16 14:02:18', type: 'critical', device: 'Database Server', message: 'Unusual query patterns detected - possible data exfiltration', severity: 5, category: 'application' },
    { id: '11', timestamp: '2026-11-16 13:58:42', type: 'scan', device: 'IDS Sensor', message: 'Port scan detected from 192.168.1.100', severity: 3, category: 'intrusion', source: '192.168.1.100' },
    { id: '12', timestamp: '2026-11-16 13:55:17', type: 'exploit', device: 'Authentication Server', message: 'Successful exploitation of buffer overflow vulnerability', severity: 5, category: 'security', details: { attackVector: 'Buffer Overflow', affectedSystems: ['Auth Server'] } },
    { id: '13', timestamp: '2026-11-16 13:50:29', type: 'data-exfil', device: 'Proxy Server', message: 'Large data transfer detected to external domain', severity: 4, category: 'malware', source: 'Web Server', destination: 'external-domain.com' },
    { id: '14', timestamp: '2026-11-16 13:45:33', type: 'compromise', device: 'Database Server', message: 'SQL injection attack resulted in data compromise', severity: 5, category: 'security' },
    { id: '15', timestamp: '2026-11-16 13:40:18', type: 'intrusion', device: 'Firewall', message: 'Multiple failed login attempts from single IP', severity: 3, category: 'user' },
    // Additional events for enhanced functionality
    { id: '16', timestamp: '2026-11-16 13:35:45', type: 'compromise', device: 'Proxy Server', message: 'Proxy server compromised - malicious traffic detected', severity: 5, category: 'security' },
    { id: '17', timestamp: '2026-11-16 13:30:22', type: 'malware', device: 'DNS Server', message: 'Malware detected in DNS query logs', severity: 4, category: 'application' },
    { id: '18', timestamp: '2026-11-16 13:25:17', type: 'exploit', device: 'Authentication Server', message: 'Successful exploitation of credential stuffing attack', severity: 5, category: 'security', details: { attackVector: 'Credential Stuffing' } },
    { id: '19', timestamp: '2026-11-16 13:20:44', type: 'intrusion', device: 'IDS Sensor', message: 'Multiple successful exploitation attempts detected', severity: 5, category: 'network', source: '10.0.0.50' },
    { id: '20', timestamp: '2026-11-16 13:15:33', type: 'critical', device: 'Database Server', message: 'Data integrity check failed - possible data corruption detected', severity: 5, category: 'system' },
  ];

  useEffect(() => {
    // Initialize with mock events
    setEvents(mockEvents);
    setFilteredEvents(mockEvents);
    
    // Simulate new events being added periodically
    const interval = setInterval(() => {
      // Define different event types with their probabilities
      const eventTypeWeights: { type: SecurityEvent['type']; weight: number }[] = [
        { type: 'alert', weight: 15 },
        { type: 'warning', weight: 20 },
        { type: 'info', weight: 10 },
        { type: 'critical', weight: 8 },
        { type: 'intrusion', weight: 12 },
        { type: 'malware', weight: 10 },
        { type: 'compromise', weight: 15 },
        { type: 'scan', weight: 8 },
        { type: 'exploit', weight: 7 },
        { type: 'data-exfil', weight: 5 }
      ];

      // Generate random event based on weights
      const totalWeight = eventTypeWeights.reduce((sum, item) => sum + item.weight, 0);
      let random = Math.floor(Math.random() * totalWeight);
      
      let selectedEvent = eventTypeWeights[0];
      for (const item of eventTypeWeights) {
        if (random < item.weight) {
          selectedEvent = item;
          break;
        }
        random -= item.weight;
      }

      const newEvent: SecurityEvent = {
        id: `${Date.now()}`,
        timestamp: new Date().toLocaleString(),
        type: selectedEvent.type,
        device: ['Firewall', 'Web Server', 'Database Server', 'Logging Server', 'DNS Server', 'Proxy Server', 'Authentication Server', 'IDS Sensor'][Math.floor(Math.random() * 8)],
        message: `Generated security event of type ${selectedEvent.type} for device`,
        severity: Math.floor(Math.random() * 5) + 1,
        category: (['network', 'application', 'system', 'user', 'security', 'malware', 'intrusion'] as const)[Math.floor(Math.random() * 7)],
      };

      // Add source/destination for certain events
      if (selectedEvent.type === 'scan' || selectedEvent.type === 'intrusion') {
        newEvent.source = `192.168.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
      }
      
      if (selectedEvent.type === 'data-exfil') {
        newEvent.destination = `${['external-domain.com', 'malicious-site.net', 'exfiltration-server.org'][Math.floor(Math.random() * 3)]}`;
      }

      // Add details for exploit events
      if (selectedEvent.type === 'exploit') {
        newEvent.details = {
          attackVector: ['Buffer Overflow', 'SQL Injection', 'XSS Attack', 'DDoS', 'Credential Stuffing'][Math.floor(Math.random() * 5)],
          affectedSystems: [`Device-${Math.floor(Math.random() * 100)}`]
        };
      }

      setEvents(prev => [newEvent, ...prev.slice(0, 49)]);
      setFilteredEvents(prev => [newEvent, ...prev.slice(0, 49)]);
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  // Filter events based on selected criteria
  useEffect(() => {
    let result = [...events];
    
    if (filterType !== 'all') {
      result = result.filter(event => event.type === filterType);
    }
    
    if (filterSeverity > 0) {
      result = result.filter(event => event.severity >= filterSeverity);
    }

    setFilteredEvents(result);
  }, [filterType, filterSeverity, events]);

  const getEventColor = (type: string) => {
    switch (type) {
      case 'critical': return '#f44336';
      case 'intrusion': return '#e91e63';
      case 'compromise': return '#ff5722';
      case 'malware': return '#9c27b0';
      case 'exploit': return '#ff9800';
      case 'data-exfil': return '#795548';
      case 'alert': return '#2196f3';
      case 'warning': return '#ffc107';
      case 'info': return '#4caf50';
      default: return '#9e9e9e';
    }
  };

  const getSeverityColor = (severity: number) => {
    if (severity >= 4) return '#f44336';
    if (severity === 3) return '#ff9800';
    if (severity === 2) return '#ffc107';
    return '#4caf50';
  };

  const getEventIcon = (type: string) => {
    switch (type) {
      case 'critical': return '⚠️';
      case 'intrusion': return '🕵️';
      case 'compromise': return '🔒';
      case 'malware': return '🦠';
      case 'exploit': return '💥';
      case 'data-exfil': return '📤';
      case 'alert': return '🔔';
      case 'warning': return '⚠️';
      case 'info': return 'ℹ️';
      default: return '📝';
    }
  };

  const renderEventDetails = (event: SecurityEvent) => {
    if (!event.details) return null;
    
    return (
      <div className="event-details-section">
        {event.details.attackVector && (
          <p><strong>Attack Vector:</strong> {event.details.attackVector}</p>
        )}
        {event.details.affectedSystems && event.details.affectedSystems.length > 0 && (
          <p><strong>Affected Systems:</strong> {event.details.affectedSystems.join(', ')}</p>
        )}
      </div>
    );
  };

  return (
    <div className="event-feed">
      <h3>Security Event Feed</h3>
      
      {/* Filter Controls */}
      <div className="filter-controls">
        <select 
          value={filterType} 
          onChange={(e) => setFilterType(e.target.value)}
          className="filter-select"
        >
          <option value="all">All Types</option>
          <option value="alert">Alerts</option>
          <option value="warning">Warnings</option>
          <option value="info">Info</option>
          <option value="critical">Critical</option>
          <option value="intrusion">Intrusions</option>
          <option value="malware">Malware</option>
          <option value="compromise">Compromises</option>
          <option value="scan">Scans</option>
          <option value="exploit">Exploits</option>
          <option value="data-exfil">Data Exfiltration</option>
        </select>
        
        <select 
          value={filterSeverity} 
          onChange={(e) => setFilterSeverity(Number(e.target.value))}
          className="filter-select"
        >
          <option value="0">All Severities</option>
          <option value="1">Severity 1+</option>
          <option value="2">Severity 2+</option>
          <option value="3">Severity 3+</option>
          <option value="4">Severity 4+</option>
          <option value="5">Severity 5</option>
        </select>
      </div>

      {/* Events Container */}
      <div className="events-container">
        {filteredEvents.length > 0 ? (
          filteredEvents.map((event) => (
            <div 
              key={event.id} 
              className={`event-item ${event.type}`}
              style={{ borderLeftColor: getEventColor(event.type) }}
            >
              <div className="event-header">
                <span className="event-icon">{getEventIcon(event.type)}</span>
                <span className="event-type" style={{ color: getEventColor(event.type) }}>
                  {event.type.charAt(0).toUpperCase() + event.type.slice(1)}
                </span>
                <span 
                  className="event-severity"
                  style={{ color: getSeverityColor(event.severity) }}
                >
                  Severity: {event.severity}
                </span>
              </div>
              
              <div className="event-content">
                <p><strong>Device:</strong> {event.device}</p>
                <p>{event.message}</p>
                
                {/* Event Meta Data */}
                <div className="event-meta">
                  <span className="event-timestamp">{event.timestamp}</span>
                  
                  {event.source && (
                    <span className="event-source">Source: {event.source}</span>
                  )}
                  
                  {event.destination && (
                    <span className="event-destination">Destination: {event.destination}</span>
                  )}
                </div>
                
                {/* Event Details */}
                {renderEventDetails(event)}
              </div>
            </div>
          ))
        ) : (
          <p>No events match the current filters.</p>
        )}
      </div>
    </div>
  );
};

export default EventFeed;
