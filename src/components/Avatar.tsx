import React, { useEffect, useState } from 'react';
import type { PresenceStatus } from '../types/ember.ts';
import { getInitials } from '../lib/permissions.ts';
import { STATUS_LABELS } from '../types/ember.ts';

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: PresenceStatus;
  showStatus?: boolean;
  square?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-[11px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-11 h-11 text-sm',
  xl: 'w-16 h-16 text-lg',
};

const DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-2 h-2 border',
  sm: 'w-2.5 h-2.5 border-2',
  md: 'w-2.5 h-2.5 border-2',
  lg: 'w-3 h-3 border-2',
  xl: 'w-4 h-4 border-2',
};

const STATUS_COLOR: Record<PresenceStatus, string> = {
  online: 'bg-emerald-500',
  idle: 'bg-amber-500',
  dnd: 'bg-[#d92d35]',
  offline: 'bg-zinc-500',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  size = 'md',
  status,
  showStatus = false,
  square = false,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const roundedClass = square ? 'rounded-xl' : 'rounded-full';
  const showImage = Boolean(src && !failed);

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${SIZE_CLASSES[size]} ${roundedClass} overflow-hidden flex items-center justify-center font-display font-semibold tracking-tight select-none bg-[var(--ember-avatar-bg)] text-[var(--ember-avatar-fg)] border border-[var(--border-subtle)]`}
      >
        {showImage ? (
          <img
            src={src!}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>
      {showStatus && status && (
        <span
          title={STATUS_LABELS[status]}
          aria-label={STATUS_LABELS[status]}
          className={`absolute -bottom-0.5 -right-0.5 ${DOT_CLASSES[size]} ${STATUS_COLOR[status]} rounded-full border-[var(--bg-sidebar)]`}
        />
      )}
    </div>
  );
};
