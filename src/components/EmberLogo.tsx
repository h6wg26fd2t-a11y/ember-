import React from 'react';

interface EmberLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

/**
 * Original EMBER geometric mark: two precision-cut crimson facets evoking a forged ember.
 */
export const EmberLogo: React.FC<EmberLogoProps> = ({
  size = 28,
  showWordmark = false,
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
        <path
          d="M18 3L30 16.5L18 33L6 16.5L18 3Z"
          fill="#B91C1C"
        />
        <path
          d="M18 3L30 16.5L18 22.5V3Z"
          fill="#DC2626"
        />
        <path
          d="M18 11.5L23.5 18L18 26L12.5 18L18 11.5Z"
          fill="#140808"
          fillOpacity="0.92"
        />
        <path
          d="M18 15.2L20.8 18.6L18 22.6L15.2 18.6L18 15.2Z"
          fill="#EF4444"
        />
      </svg>
      {showWordmark && (
        <span
          className="font-display font-bold tracking-[0.14em] text-[var(--text-primary)] whitespace-nowrap shrink-0"
          style={{ fontSize: Math.max(15, Math.round(size * 0.68)) }}
        >
          EMBER
        </span>
      )}
    </div>
  );
};
