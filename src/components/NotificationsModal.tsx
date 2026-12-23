import React, { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { api } from '../lib/api.ts';
import { formatRelativeTime } from '../lib/permissions.ts';
import type {
  DirectConversation,
  Friendship,
  NotificationCategory,
  NotificationItem,
} from '../types/ember.ts';

interface NotificationsModalProps {
  open: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkAllRead: (category?: NotificationCategory) => void;
  onNavigate: (item: NotificationItem) => void;
}

const FILTER_TABS: Array<{ id: 'all' | NotificationCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'direct', label: 'Direct' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'community', label: 'Community' },
];

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  open,
  notifications,
  onClose,
  onMarkAllRead,
  onNavigate,
}) => {
  const [filter, setFilter] = useState<'all' | NotificationCategory>('all');
  const visible =
    filter === 'all' ? notifications : notifications.filter((n) => n.category === filter);
  const hasUnread = visible.some((n) => !n.read);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Smart Notifications"
      subtitle="Organized into Direct, Gaming, and Community alerts."
      widthClass="max-w-lg"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)]">
            {FILTER_TABS.map((t) => {
              const unreadCount = notifications.filter(
                (n) => !n.read && (t.id === 'all' || n.category === t.id)
              ).length;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    filter === t.id
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                  }`}
                >
                  <span>{t.label}</span>
                  {unreadCount > 0 && (
                    <span className="text-[10px] font-mono text-[var(--ember-accent-text)]">
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {hasUnread && (
            <button
              type="button"
              onClick={() => onMarkAllRead(filter === 'all' ? undefined : filter)}
              className="inline-flex items-center gap-1.5 text-xs text-[var(--ember-accent-text)] hover:underline"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark read</span>
            </button>
          )}
        </div>

        {visible.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Bell className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">You are all caught up</p>
            <p className="text-xs text-[var(--text-muted)]">
              {filter === 'all'
                ? 'New activity will appear here in real time.'
                : `No ${filter} notifications right now.`}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)] max-h-96 overflow-y-auto ember-scroll">
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item);
                  onClose();
                }}
                className={`w-full text-left px-4 py-3 hover:bg-[var(--bg-hover)] transition-colors flex items-start gap-3 ${
                  item.read ? 'opacity-70' : ''
                }`}
              >
                <span
                  className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                    item.read ? 'bg-transparent' : 'bg-[var(--ember-accent)]'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--text-primary)] truncate">{item.title}</p>
                    <span className="text-[10px] font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">{item.body}</p>
                  <p className="text-[10px] text-[var(--text-muted)] mt-1 capitalize">{item.category}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
};

interface GroupConversationModalProps {
  open: boolean;
  friendships: Friendship[];
  onClose: () => void;
  onCreated: (conv: DirectConversation) => void;
}

export const GroupConversationModal: React.FC<GroupConversationModalProps> = ({
  open,
  friendships,
  onClose,
  onCreated,
}) => {
  const accepted = friendships.filter((f) => f.status === 'accepted' && f.otherUser);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const toggle = (uid: string) => {
    setSelected((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const res = await api.createConversation({
        participantIds: selected,
        name: name.trim() || undefined,
        isGroup: true,
      });
      setName('');
      setSelected([]);
      onCreated(res.conversation);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New group conversation" subtitle="Select friends to start a private group thread.">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Group name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Launch Crew"
            className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
          />
        </div>

        <div className="space-y-1.5 max-h-56 overflow-y-auto ember-scroll">
          {accepted.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">Add friends first to invite them into a group conversation.</p>
          ) : (
            accepted.map((f) => {
              const u = f.otherUser!;
              const active = selected.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggle(u.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs transition-colors ${
                    active
                      ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span className="font-medium">{u.displayName} (@{u.username})</span>
                  <span>{active ? 'Selected' : 'Add'}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || selected.length === 0}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white"
          >
            Create group
          </button>
        </div>
      </form>
    </Modal>
  );
};
