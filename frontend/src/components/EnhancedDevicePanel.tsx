import React, { useState, useEffect } from 'react';
import './DevicePanel.css';

interface Service {
  id: string;
  name: string;
  status: 'running' | 'stopped' | 'warning' | 'error' | 'compromised' | 'partial-compromise' | 'degraded';
  port?: number;
  protocol?: string;
  lastUpdated?: string;
}

interface Device {
  id: string;
  name: string;
  type: string;
  status: 'online' | 'offline' | 'compromised' | 'partial-compromise' | 'degraded';
  ip: string;
  location: string;
  description: string;
  services: Service[];
  lastUpdated?: string;
  threatIntel?: {
    confidence: number;
    riskLevel: 'low' | 'medium' | 'high' | 'critical';
    indicators: string[];
    recommendations: string[];
  };
  compliance?: {
    standard: string;
    status: 'compliant' | 'non-compliant' | 'partially-compliant';
    lastAuditDate: string;
    findings: string[];
  };
}

const EnhancedDevicePanel: React.FC<{ device: Device }> = ({ device }) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'services' | 'threats'>('overview');
  const [statusHistory, setStatusHistory] = useState<string[]>([]);

  // Initialize status history
  useEffect(() => {
    if (device && device.lastUpdated) {
      const now = new Date();
      const lastUpdate = new Date(device.lastUpdated);
      
      // Generate some sample history for the device
      const history: string[] = [];
      const statuses = ['online', 'compromised', 'partial-compromise', 'degraded'];
      
      // Create 5 recent status changes with timestamps
      for (let i = 0; i < 5; i++) {
        const date = new Date(lastUpdate);
        date.setDate(date.getDate() - i * 2);
        history.push(`${date.toLocaleString()} - ${statuses[Math.floor(Math.random() * statuses.length)]}`);
      }
      
      setStatusHistory(history);
    }
  }, [device]);

  // Get status badge color
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'online': return '#4caf50';
      case 'offline': return '#f44336';
      case 'compromised': return '#ff9800';
      case 'partial-compromise': return '#ff5722';
      case 'degraded': return '#ffc107';
      default: return '#9e9e9e';
    }
  };

  // Get threat intel risk color
  const getRiskColor = (riskLevel: string) => {
    switch (riskLevel) {
      case 'low': return '#4caf50';
      case 'medium': return '#ffc107';
      case 'high': return '#ff9800';
      case 'critical': return '#f44336';
      default: return '#9e9e9e';
    }
  };

  // Get compliance status color
  const getComplianceColor = (status: string) => {
    switch (status) {
      case 'compliant': return '#4caf50';
      case 'non-compliant': return '#f44336';
      case 'partially-compliant': return '#ffc107';
      default: return '#9e9e9e';
    }
  };

  // Get service status color
  const getServiceStatusColor = (status: string) => {
    switch (status) {
      case 'running': return '#4caf50';
      case 'stopped': return '#f44336';
      case 'warning': return '#ffc107';
      case 'error': return '#ff5722';
      case 'compromised': return '#ff9800';
      case 'partial-compromise': return '#ff5722';
      case 'degraded': return '#ffc107';
      default: return '#9e9e9e';
    }
  };

  if (!device) {
    return (
      <div className="device-panel">
        <h3>Select a Device</h3>
        <p>Please select a device from the network map to view details.</p>
      </div>
    );
  }

  return (
    <div className="device-panel">
      <div className="device-header">
        <h4>{device.name}</h4>
        <span 
          className={`status-badge ${device.status}`}
          style={{ backgroundColor: getStatusColor(device.status) }}
        >
          {device.status.charAt(0).toUpperCase() + device.status.slice(1)}
        </span>
      </div>

      <div className="device-details">
        <p><strong>Type:</strong> {device.type}</p>
        <p><strong>IP Address:</strong> {device.ip}</p>
        <p><strong>Location:</strong> {device.location}</p>
        <p><strong>Description:</strong> {device.description}</p>
        
        {/* Threat Intelligence Section */}
        {device.threatIntel && (
          <div className="threat-intel-section">
            <h5>Threat Intelligence</h5>
            <p><strong>Risk Level:</strong></p>
            <span 
              style={{ color: getRiskColor(device.threatIntel.riskLevel) }}
            >
              {device.threatIntel.riskLevel.charAt(0).toUpperCase() + device.threatIntel.riskLevel.slice(1)}
            </span>
            <p><strong>Confidence:</strong> {device.threatIntel.confidence}%</p>
            
            <div className="threat-intel-header">
              <h5>Indicators</h5>
            </div>
            <ul>
              {device.threatIntel.indicators.map((indicator, index) => (
                <li key={index}>{indicator}</li>
              ))}
            </ul>
            
            <div className="threat-intel-header">
              <h5>Recommendations</h5>
            </div>
            <ul>
              {device.threatIntel.recommendations.map((rec, index) => (
                <li key={index}>{rec}</li>
              ))}
            </ul>
          </div>
        )}
        
        {/* Compliance Section */}
        {device.compliance && (
          <div className="compliance-section">
            <h5>Compliance Status</h5>
            <p><strong>Standard:</strong> {device.compliance.standard}</p>
            <p><strong>Status:</strong></p>
            <span 
              style={{ color: getComplianceColor(device.compliance.status) }}
            >
              {device.compliance.status.charAt(0).toUpperCase() + device.compliance.status.slice(1)}
            </span>
            <p><strong>Last Audit Date:</strong> {device.compliance.lastAuditDate}</p>
            
            <div className="threat-intel-header">
              <h5>Audit Findings</h5>
            </div>
            <ul>
              {device.compliance.findings.map((finding, index) => (
                <li key={index}>{finding}</li>
              ))}
            </ul>
          </div>
        )}
        
        {/* Status History */}
        <div className="status-history-section">
          <h5>Status History</h5>
          <ul>
            {statusHistory.map((historyItem, index) => (
              <li key={index}>{historyItem}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="tabs">
        <button 
          className={`tab-button ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          Overview
        </button>
        <button 
          className={`tab-button ${activeTab === 'services' ? 'active' : ''}`}
          onClick={() => setActiveTab('services')}
        >
          Services
        </button>
        <button 
          className={`tab-button ${activeTab === 'threats' ? 'active' : ''}`}
          onClick={() => setActiveTab('threats')}
        >
          Threat Intelligence
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="tab-content">
          <h5>Device Overview</h5>
          <p>This device is currently {device.status} and has been updated at {device.lastUpdated || 'recently'}.</p>
          
          {device.threatIntel && (
            <div>
              <h5>Threat Analysis</h5>
              <p>Risk level: <span style={{ color: getRiskColor(device.threatIntel.riskLevel) }}>
                {device.threatIntel.riskLevel.charAt(0).toUpperCase() + device.threatIntel.riskLevel.slice(1)}
              </span></p>
              <p>Confidence in threat detection: {device.threatIntel.confidence}%</p>
            </div>
          )}
        </div>
      )}

      {activeTab === 'services' && (
        <div className="tab-content">
          <h5>Active Services</h5>
          <div className="services-container">
            {device.services.map((service) => (
              <div key={service.id} className="service-item">
                <div>
                  <span className={`service-status ${service.status}`} 
                        style={{ backgroundColor: getServiceStatusColor(service.status) }}>
                    {service.status.charAt(0).toUpperCase() + service.status.slice(1)}
                  </span>
                  <strong> {service.name}</strong>
                  {service.port && (
                    <span> ({service.protocol || 'TCP'}:{service.port})</span>
                  )}
                </div>
                {service.lastUpdated && (
                  <span className="status-text">Last updated: {service.lastUpdated}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'threats' && device.threatIntel && (
        <div className="tab-content threats-tab">
          <h5>Threat Intelligence Details</h5>
          
          <div className="threat-intel-section">
            <h5>Risk Assessment</h5>
            <p><strong>Confidence Level:</strong> {device.threatIntel.confidence}%</p>
            <p><strong>Risk Level:</strong></p>
            <span 
              style={{ color: getRiskColor(device.threatIntel.riskLevel) }}
            >
              {device.threatIntel.riskLevel.charAt(0).toUpperCase() + device.threatIntel.riskLevel.slice(1)}
            </span>
            
            <h5>Threat Indicators</h5>
            <ul>
              {device.threatIntel.indicators.map((indicator, index) => (
                <li key={index}>{indicator}</li>
              ))}
            </ul>
            
            <h5>Mitigation Recommendations</h5>
            <ul>
              {device.threatIntel.recommendations.map((rec, index) => (
                <li key={index}>{rec}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};

export default EnhancedDevicePanel;