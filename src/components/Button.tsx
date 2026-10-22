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
  const variantClass = variant === 'primary' 
    ? 'button-primary' 
    : variant === 'danger' 
    ? 'button-danger' 
    : variant === 'icon' 
    ? 'icon-button' 
    : 'button-secondary';

  const baseClass = variant === 'icon' ? 'icon-button' : 'button';

  return (
    <button className={`${baseClass} ${variantClass} ${className}`} {...props}>
      {icon && <span className="btn-icon">{icon}</span>}
      {children}
    </button>
  );
};
