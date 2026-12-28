import React from 'react';
import nomaLogo from '../assets/noma-logo.png';

interface SmartPos286LogoProps {
  className?: string;
  size?: number;
}

/** Logo de NOMA Suite. El nombre del componente se mantiene para no tocar los imports. */
export const SmartPos286Logo: React.FC<SmartPos286LogoProps> = ({ className = '', size = 48 }) => {
  return (
    <img
      src={nomaLogo}
      width={size}
      height={size}
      className={className}
      style={{ borderRadius: Math.round(size * 0.22), objectFit: 'contain' }}
      alt="NOMA Suite"
      aria-label="NOMA Suite"
    />
  );
};
