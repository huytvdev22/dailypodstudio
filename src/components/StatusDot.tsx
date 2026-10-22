// src/components/StatusDot.tsx
import React from 'react';

export interface StatusDotProps {
  status: 'ready' | 'busy' | 'error' | 'idle';
  title?: string;
}

export const StatusDot: React.FC<StatusDotProps> = ({ status, title }) => {
  const statusClass = status === 'ready' 
    ? 'is-ready' 
    : status === 'busy' 
    ? 'is-busy' 
    : status === 'error' 
    ? 'is-error' 
    : '';

  return <span className={`state-dot ${statusClass}`} title={title} />;
};
