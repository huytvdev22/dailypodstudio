// src/components/StatusDot.tsx
import React from 'react';

export interface StatusDotProps {
  status: 'ready' | 'busy' | 'error' | 'idle';
  title?: string;
}

export const StatusDot: React.FC<StatusDotProps> = ({ status, title }) => {
  const statusClass =
    status === 'ready'
      ? 'dps-is-ready'
      : status === 'busy'
        ? 'dps-is-busy'
        : status === 'error'
          ? 'dps-is-error'
          : '';

  return <span className={`dps-state-dot ${statusClass}`.trim()} title={title} />;
};
