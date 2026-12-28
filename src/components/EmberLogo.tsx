import React from 'react';

interface EmberLogoProps {
  size?: number;
  showWordmark?: boolean;
  inverted?: boolean;
  className?: string;
}

/**
 * Original EMBER geometric mark: precision-cut crimson facets evoking a forged ember.
 */
export const EmberLogo: React.FC<EmberLogoProps> = ({
  size = 28,
  showWordmark = false,
  inverted = false,
  className = '',
}) => {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path d="M18 2.5L30.5 16L18 33.5L5.5 16L18 2.5Z" fill="#9E161E" />
        <path d="M18 2.5L30.5 16L18 22V2.5Z" fill="#C9222B" />
        <path d="M18 10L24 17L18 26.5L12 17L18 10Z" fill="#0B090A" fillOpacity="0.95" />
        <path d="M18 14.2L20.8 17.8L18 22.8L15.2 17.8L18 14.2Z" fill="#E53942" />
      </svg>
      {showWordmark && (
        <span
          className={`font-display font-semibold tracking-[0.18em] whitespace-nowrap shrink-0 ${
            inverted ? 'text-[#F4F4F6]' : 'text-[var(--text-primary)]'
          }`}
          style={{ fontSize: Math.max(14, Math.round(size * 0.62)) }}
        >
          EMBER
        </span>
      )}
    </div>
  );
};
