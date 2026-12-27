import React, { useEffect, useState } from 'react';
import { Hash, Lock, Volume2, Megaphone, Sparkles, AlertCircle } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { api, ApiError } from '../lib/api.ts';
import type { Category, Channel, ChannelKind, Role, SmartRoomMode } from '../types/ember.ts';

interface ChannelModalProps {
  open: boolean;
  serverId: string;
  categories: Category[];
  roles: Role[];
  defaultCategoryId?: string | null;
  editChannel?: Channel | null;
  mode?: 'channel' | 'category' | 'smart';
  onClose: () => void;
}

export const ChannelModal: React.FC<ChannelModalProps> = ({
  open,
  serverId,
  categories,
  roles,
  defaultCategoryId = null,
  editChannel = null,
  mode = 'channel',
  onClose,
}) => {
  const [kind, setKind] = useState<ChannelKind>('text');
  const [smartMode, setSmartMode] = useState<SmartRoomMode>('gaming');
  const [createLinkedVoice, setCreateLinkedVoice] = useState(true);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [allowedRoleIds, setAllowedRoleIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editChannel) {
      setName(editChannel.name);
      setTopic(editChannel.topic);
      setKind(editChannel.kind);
      setSmartMode(editChannel.smartMode || 'none');
      setCategoryId(editChannel.categoryId || '');
      setIsPrivate(editChannel.isPrivate);
      setAllowedRoleIds(editChannel.allowedRoleIds || []);
    } else {
      setName('');
      setTopic('');
      setKind('text');
      setSmartMode(mode === 'smart' ? 'gaming' : 'none');
      setCreateLinkedVoice(true);
      setCategoryId(defaultCategoryId || categories[0]?.id || '');
      setIsPrivate(false);
      setAllowedRoleIds([]);
    }
  }, [open, editChannel, defaultCategoryId, categories, mode]);

  const toggleRole = (roleId: string) => {
    setAllowedRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'category') {
        await api.createCategory(serverId, name.trim());
      } else if (mode === 'smart') {
        await api.createSmartRoom(serverId, {
          title: name.trim(),
          mode: smartMode === 'none' ? 'gaming' : smartMode,
          createVoice: createLinkedVoice,
        });
      } else if (editChannel) {
        await api.updateChannel(serverId, editChannel.id, {
          name,
          topic,
          categoryId: categoryId || null,
          isPrivate,
          allowedRoleIds,
          smartMode,
        });
      } else {
        await api.createChannel(serverId, {
          name,
          topic,
          kind,
          smartMode,
          categoryId: categoryId || null,
          isPrivate,
          allowedRoleIds,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        mode === 'category'
          ? 'Create category'
          : mode === 'smart'
            ? 'Launch Smart Room'
            : editChannel
              ? `Edit ${editChannel.name}`
              : 'Create channel'
      }
      subtitle={
        mode === 'smart'
          ? 'Automatically organize a text + optional voice room around a gaming session or event.'
          : mode === 'category'
            ? 'Group related channels cleanly inside your server sidebar.'
            : 'Choose text, voice, or announcement channel with custom access rules.'
      }
    >
      {error && (
        <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'channel' && !editChannel && (
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'text', label: 'Text', icon: <Hash className="w-3.5 h-3.5" /> },
                { id: 'voice', label: 'Voice', icon: <Volume2 className="w-3.5 h-3.5" /> },
                { id: 'announcement', label: 'Updates', icon: <Megaphone className="w-3.5 h-3.5" /> },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id)}
                className={`py-2.5 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  kind === opt.id
                    ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]'
                }`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
            {mode === 'category' ? 'Category name' : mode === 'smart' ? 'Session or event title' : 'Channel name'}
          </label>
          <div className="relative">
            {mode === 'channel' && (
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
                {kind === 'voice' ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : kind === 'announcement' ? (
                  <Megaphone className="w-3.5 h-3.5 text-[var(--ember-accent-text)]" />
                ) : isPrivate ? (
                  <Lock className="w-3.5 h-3.5 text-[var(--ember-accent-text)]" />
                ) : (
                  <Hash className="w-3.5 h-3.5" />
                )}
              </span>
            )}
            {mode === 'smart' && (
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ember-accent-text)]">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
            )}
            <input
              type="text"
              required
              value={name}
              onChange={(e) =>
                setName(
                  mode === 'channel' && kind !== 'voice'
                    ? e.target.value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '')
                    : e.target.value
                )
              }
              placeholder={
                mode === 'smart'
                  ? 'e.g. Valorant Ranked Night'
                  : mode === 'category'
                    ? 'e.g. Tournaments'
                    : kind === 'voice'
                      ? 'e.g. Squad Room 2'
                      : 'e.g. patch-notes'
              }
              className={`w-full h-10 ${mode === 'category' ? 'pl-3.5' : 'pl-9'} pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)]`}
            />
          </div>
        </div>

        {mode === 'smart' && (
          <>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Room focus
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'gaming', label: 'Gaming' },
                    { id: 'lfg', label: 'LFG' },
                    { id: 'event', label: 'Event' },
                    { id: 'discussion', label: 'Discussion' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSmartMode(opt.id)}
                    className={`py-2 rounded-lg text-xs font-medium border transition-colors ${
                      smartMode === opt.id
                        ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 py-2 border-t border-[var(--border-subtle)]">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">Include paired voice room</p>
                <p className="text-xs text-[var(--text-muted)]">Automatically creates a matching voice room under Smart Rooms.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={createLinkedVoice}
                onClick={() => setCreateLinkedVoice((v) => !v)}
                className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                  createLinkedVoice ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'
                }`}
              >
                <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${createLinkedVoice ? 'translate-x-4' : 'translate-x-0'}`} />
              </button>
            </div>
          </>
        )}

        {mode === 'channel' && (
          <>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Category</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              >
                <option value="">Uncategorized</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Topic (optional)</label>
              <input
                type="text"
                maxLength={180}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="What is this room for?"
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              />
            </div>

            <div className="pt-1 flex items-center justify-between gap-4 py-3 border-t border-[var(--border-subtle)]">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">Private room</p>
                <p className="text-xs text-[var(--text-muted)]">Only administrators and selected roles can access this channel.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isPrivate}
                onClick={() => setIsPrivate((v) => !v)}
                className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                  isPrivate ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'
                }`}
              >
                <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${isPrivate ? 'translate-x-4' : 'translate-x-0'}`} />
              </button>
            </div>

            {isPrivate && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto ember-scroll">
                {roles
                  .filter((r) => !r.isDefault)
                  .map((role) => {
                    const active = allowedRoleIds.includes(role.id);
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => toggleRole(role.id)}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs transition-colors ${
                          active
                            ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <span className="font-medium" style={{ color: role.color }}>{role.name}</span>
                        <span>{active ? 'Allowed' : 'Restricted'}</span>
                      </button>
                    );
                  })}
              </div>
            )}
          </>
        )}

        <div className="flex justify-end gap-2.5 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-60 text-white"
          >
            {busy
              ? 'Saving…'
              : mode === 'smart'
                ? 'Launch Smart Room'
                : editChannel
                  ? 'Save changes'
                  : mode === 'category'
                    ? 'Create category'
                    : 'Create channel'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
