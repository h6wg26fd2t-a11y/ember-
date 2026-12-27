import React, { useRef, useState } from 'react';
import { Upload, Plus, Link2, AlertCircle } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { api, ApiError } from '../lib/api.ts';
import { SERVER_CATEGORIES, type ServerSnapshot } from '../types/ember.ts';

interface ServerCreateJoinModalProps {
  open: boolean;
  initialTab?: 'create' | 'join';
  onClose: () => void;
  onServerReady: (snapshot: ServerSnapshot) => void;
}

export const ServerCreateJoinModal: React.FC<ServerCreateJoinModalProps> = ({
  open,
  initialTab = 'create',
  onClose,
  onServerReady,
}) => {
  const [tab, setTab] = useState<'create' | 'join'>(initialTab);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<'gaming' | 'community' | 'blank'>('gaming');
  const [isPublic, setIsPublic] = useState(true);
  const [category, setCategory] = useState('Gaming');
  const [tagsInput, setTagsInput] = useState('');
  const [iconUrl, setIconUrl] = useState<string | null>(null);
  const [inviteInput, setInviteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      setError(null);
    }
  }, [open, initialTab]);

  const handleIconUpload = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const att = await api.uploadFile(file);
      if (!att.isImage) setError('Please select an image file.');
      else setIconUrl(att.url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Icon upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 5);
      const snap = await api.createServer({
        name,
        description,
        iconUrl,
        template,
        isPublic,
        category,
        tags,
      });
      setName('');
      setDescription('');
      setTagsInput('');
      setIconUrl(null);
      onServerReady(snap);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create server.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const snap = await api.joinInvite(inviteInput.trim());
      setInviteInput('');
      onServerReady(snap);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid invite code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tab === 'create' ? 'Create a community' : 'Join via invite'}
      subtitle={
        tab === 'create'
          ? 'Launch a gaming squad or public community with text, voice, and announcements.'
          : 'Paste an invite code shared by a server administrator.'
      }
      widthClass="max-w-xl"
    >
      <div className="grid grid-cols-2 p-1 mb-5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setTab('create');
          }}
          className={`py-2 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1.5 ${
            tab === 'create' ? 'bg-[var(--bg-active)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create server</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setTab('join');
          }}
          className={`py-2 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1.5 ${
            tab === 'join' ? 'bg-[var(--bg-active)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <Link2 className="w-3.5 h-3.5" />
          <span>Join via invite</span>
        </button>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 px-3 py-2.5 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'create' ? (
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-16 h-16 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-sidebar)] hover:border-[var(--ember-accent)] transition-colors flex items-center justify-center overflow-hidden shrink-0"
            >
              {iconUrl ? <img src={iconUrl} alt="Server icon" className="w-full h-full object-cover" /> : <Upload className="w-5 h-5 text-[var(--text-muted)]" />}
            </button>
            <div className="text-xs text-[var(--text-muted)] space-y-1">
              <p className="text-[var(--text-secondary)] font-medium">Server icon</p>
              <p>Optional square image (PNG, JPG, WebP, GIF).</p>
              {iconUrl && (
                <button type="button" onClick={() => setIconUrl(null)} className="text-[var(--ember-accent-text)] hover:underline">
                  Remove icon
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleIconUpload(file);
                e.target.value = '';
              }}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Server name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Crimson Squad"
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              >
                {SERVER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Description</label>
            <textarea
              rows={2}
              maxLength={280}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What brings players and members together here?"
              className="w-full px-3.5 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Discovery tags (comma-separated)</label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. fps, ranked, casual, esports"
              className="w-full h-9 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'gaming', title: 'Gaming', desc: 'Announcements, LFG, and squad voice rooms.' },
                { id: 'community', title: 'Community', desc: 'Discussions, staff room, and lounge.' },
                { id: 'blank', title: 'Minimal', desc: 'One general channel to start fresh.' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTemplate(opt.id)}
                className={`p-3 rounded-lg text-left border transition-colors ${
                  template === opt.id
                    ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)]'
                }`}
              >
                <p className="text-xs font-semibold text-[var(--text-primary)]">{opt.title}</p>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{opt.desc}</p>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-4 py-2 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">Public in Community Hub</p>
              <p className="text-xs text-[var(--text-muted)]">Allow others to discover and join this server without an invite code.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isPublic}
              onClick={() => setIsPublic((v) => !v)}
              className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                isPublic ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'
              }`}
            >
              <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${isPublic ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-60 text-white"
            >
              {busy ? 'Creating…' : 'Create server'}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleJoin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Invite code or link</label>
            <input
              type="text"
              required
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="e.g. aB3k9xQ1"
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] font-mono"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-60 text-white"
            >
              {busy ? 'Joining…' : 'Join server'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};
