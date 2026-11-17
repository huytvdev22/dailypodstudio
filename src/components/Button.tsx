// src/components/Button.tsx
import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'icon';
  icon?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  icon,
  children,
  className = '',
  ...props
}) => {
  const variantClass =
    variant === 'primary'
      ? 'dps-button-primary'
      : variant === 'danger'
        ? 'dps-button-danger'
        : variant === 'icon'
          ? 'dps-icon-button'
          : 'dps-button-secondary';

  const baseClass = variant === 'icon' ? 'dps-icon-button' : 'dps-button';

  return (
    <button className={`${baseClass} ${variantClass} ${className}`.trim()} {...props}>
      {icon && <span className="dps-btn-icon">{icon}</span>}
      {children}
    </button>
  );
};
