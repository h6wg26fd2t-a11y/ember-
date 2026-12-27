import React, { useEffect, useRef, useState } from 'react';
import {
  User,
  Shield,
  Bell,
  Palette,
  Lock,
  Upload,
  LogOut,
  AlertCircle,
  CheckCircle2,
  Gamepad2,
} from 'lucide-react';
import { Modal } from './Modal.tsx';
import { Avatar } from './Avatar.tsx';
import { PWAInstallButton } from './PWAInstall.tsx';
import { api, ApiError } from '../lib/api.ts';
import {
  STATUS_LABELS,
  type AuthUser,
  type PresenceStatus,
} from '../types/ember.ts';

interface UserSettingsModalProps {
  open: boolean;
  initialTab?: 'profile' | 'account' | 'privacy' | 'notifications' | 'appearance';
  user: AuthUser;
  onClose: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({
  open,
  initialTab = 'profile',
  user,
  onClose,
  onUserUpdated,
  onLogout,
}) => {
  const [tab, setTab] = useState<'profile' | 'account' | 'privacy' | 'notifications' | 'appearance'>(initialTab);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [bio, setBio] = useState(user.bio);
  const [customStatus, setCustomStatus] = useState(user.customStatus);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user.avatarUrl);
  const [status, setStatus] = useState<PresenceStatus>(user.status);
  const [gameTitle, setGameTitle] = useState(user.gameActivity?.title || '');
  const [gameMode, setGameMode] = useState(user.gameActivity?.mode || '');
  const [gameNote, setGameNote] = useState(user.gameActivity?.partyNote || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setDisplayName(user.displayName);
      setUsername(user.username);
      setBio(user.bio);
      setCustomStatus(user.customStatus);
      setAvatarUrl(user.avatarUrl);
      setStatus(user.status);
      setGameTitle(user.gameActivity?.title || '');
      setGameMode(user.gameActivity?.mode || '');
      setGameNote(user.gameActivity?.partyNote || '');
      setCurrentPassword('');
      setNewPassword('');
      setError(null);
      setSaved(null);
    }
  }, [open, initialTab, user]);

  const handleAvatarUpload = async (file: File) => {
    setError(null);
    try {
      const att = await api.uploadFile(file);
      if (att.isImage) setAvatarUrl(att.url);
      else setError('Please upload an image file.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed.');
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const res = await api.updateProfile({
        displayName,
        username,
        bio,
        customStatus,
        avatarUrl,
        status,
        gameActivity: gameTitle.trim()
          ? {
              title: gameTitle.trim(),
              mode: gameMode.trim(),
              partyNote: gameNote.trim(),
              startedAt: user.gameActivity?.startedAt || new Date().toISOString(),
            }
          : null,
      });
      onUserUpdated(res.user);
      setSaved('Profile saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save profile.');
    } finally {
      setBusy(false);
    }
  };

  const updateSettings = async (patch: Partial<AuthUser['settings']>) => {
    setError(null);
    try {
      const res = await api.updateProfile({ settings: patch });
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update setting.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setSaved('Password updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update password.');
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: typeof tab; label: string; icon: React.ReactNode }> = [
    { id: 'profile', label: 'Profile', icon: <User className="w-3.5 h-3.5" /> },
    { id: 'account', label: 'Account', icon: <Lock className="w-3.5 h-3.5" /> },
    { id: 'privacy', label: 'Privacy', icon: <Shield className="w-3.5 h-3.5" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="w-3.5 h-3.5" /> },
    { id: 'appearance', label: 'Appearance', icon: <Palette className="w-3.5 h-3.5" /> },
  ];

  const ToggleRow = ({
    label,
    description,
    checked,
    onToggle,
  }: {
    label: string;
    description: string;
    checked: boolean;
    onToggle: () => void;
  }) => (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-[var(--border-subtle)] last:border-b-0">
      <div>
        <p className="text-sm font-medium text-[var(--text-primary)]">{label}</p>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
          checked ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'
        }`}
      >
        <span
          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="User settings"
      subtitle={`Signed in as @${user.username}`}
      widthClass="max-w-2xl"
    >
      <div className="flex items-center gap-1 p-1 mb-5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setError(null);
              setSaved(null);
              setTab(t.id);
            }}
            className={`px-3 py-2 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tab === t.id
                ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {saved && (
        <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-strong)] text-xs text-emerald-500">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{saved}</span>
        </div>
      )}

      {tab === 'profile' && (
        <form onSubmit={saveProfile} className="space-y-4">
          <div className="flex items-center gap-4">
            <Avatar name={displayName || user.displayName} src={avatarUrl} size="xl" status={status} showStatus />
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload photo</span>
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarUrl(null)}
                    className="text-xs text-[var(--ember-accent-text)] hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">PNG, JPG, WebP, or GIF up to 8 MB.</p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleAvatarUpload(file);
                e.target.value = '';
              }}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Display name</label>
              <input
                type="text"
                required
                maxLength={40}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Unique username</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={24}
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] font-mono"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Presence status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PresenceStatus)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              >
                {(['online', 'idle', 'dnd', 'offline'] as PresenceStatus[]).map((s) => (
                  <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Custom status note</label>
              <input
                type="text"
                maxLength={80}
                value={customStatus}
                onChange={(e) => setCustomStatus(e.target.value)}
                placeholder="e.g. Reviewing designs"
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Biography</label>
            <textarea
              rows={3}
              maxLength={280}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tell communities a bit about yourself."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] resize-none"
            />
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Gamepad2 className="w-3.5 h-3.5 text-[var(--ember-accent-text)]" />
                <span>Game activity</span>
              </p>
              {gameTitle && (
                <button
                  type="button"
                  onClick={() => {
                    setGameTitle('');
                    setGameMode('');
                    setGameNote('');
                  }}
                  className="text-xs text-[var(--ember-accent-text)] hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="grid sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                maxLength={60}
                value={gameTitle}
                onChange={(e) => setGameTitle(e.target.value)}
                placeholder="Game title"
                className="h-9 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="text"
                maxLength={40}
                value={gameMode}
                onChange={(e) => setGameMode(e.target.value)}
                placeholder="Mode (e.g. Ranked)"
                className="h-9 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="text"
                maxLength={80}
                value={gameNote}
                onChange={(e) => setGameNote(e.target.value)}
                placeholder="Party note"
                className="h-9 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white"
            >
              {busy ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      )}

      {tab === 'account' && (
        <div className="space-y-6">
          <div className="pb-4 border-b border-[var(--border-subtle)]">
            <p className="text-xs font-medium text-[var(--text-muted)]">Email address</p>
            <p className="text-sm text-[var(--text-primary)] mt-1">{user.email}</p>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3">
            <p className="text-sm font-medium text-[var(--text-primary)]">Change password</p>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (at least 8 characters)"
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[var(--bg-active)] hover:bg-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)]"
            >
              Update password
            </button>
          </form>

          <div className="pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">Sign out</p>
              <p className="text-xs text-[var(--text-muted)]">End your current session on this device.</p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--ember-danger-border)] text-[var(--ember-danger-text)] hover:bg-[var(--ember-danger-surface)] text-xs font-medium transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}

      {tab === 'privacy' && (
        <div>
          <ToggleRow
            label="Allow friend requests"
            description="Let other EMBER users send you friend requests using your username."
            checked={user.settings.privacy.allowFriendRequests}
            onToggle={() =>
              void updateSettings({
                privacy: {
                  ...user.settings.privacy,
                  allowFriendRequests: !user.settings.privacy.allowFriendRequests,
                },
              })
            }
          />
          <ToggleRow
            label="Direct messages from server members"
            description="Allow members who share a server with you to start a private conversation."
            checked={user.settings.privacy.allowDMsFromServerMembers}
            onToggle={() =>
              void updateSettings({
                privacy: {
                  ...user.settings.privacy,
                  allowDMsFromServerMembers: !user.settings.privacy.allowDMsFromServerMembers,
                },
              })
            }
          />
          <ToggleRow
            label="Show online status"
            description="Display when you are actively connected to friends and shared communities."
            checked={user.settings.privacy.showOnlineStatus}
            onToggle={() =>
              void updateSettings({
                privacy: {
                  ...user.settings.privacy,
                  showOnlineStatus: !user.settings.privacy.showOnlineStatus,
                },
              })
            }
          />
          <ToggleRow
            label="Show game activity"
            description="Share the game you are currently playing with friends, Pulse, and voice rooms."
            checked={user.settings.privacy.showGameActivity}
            onToggle={() =>
              void updateSettings({
                privacy: {
                  ...user.settings.privacy,
                  showGameActivity: !user.settings.privacy.showGameActivity,
                },
              })
            }
          />
        </div>
      )}

      {tab === 'notifications' && (
        <div>
          <ToggleRow
            label="Desktop notifications"
            description="Show browser alerts for incoming mentions, replies, and direct messages."
            checked={user.settings.notifications.desktopEnabled}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  desktopEnabled: !user.settings.notifications.desktopEnabled,
                },
              })
            }
          />
          <ToggleRow
            label="Mentions only"
            description="Only generate alerts when someone tags your username or replies to you."
            checked={user.settings.notifications.mentionsOnly}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  mentionsOnly: !user.settings.notifications.mentionsOnly,
                },
              })
            }
          />
          <ToggleRow
            label="Mute Direct alerts"
            description="Silence direct message and friend request notifications."
            checked={Boolean(user.settings.notifications.muteDirect)}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  muteDirect: !user.settings.notifications.muteDirect,
                },
              })
            }
          />
          <ToggleRow
            label="Mute Gaming alerts"
            description="Silence party invites and voice activity alerts."
            checked={Boolean(user.settings.notifications.muteGaming)}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  muteGaming: !user.settings.notifications.muteGaming,
                },
              })
            }
          />
          <ToggleRow
            label="Mute Community alerts"
            description="Silence announcements, mentions, and server join notifications."
            checked={Boolean(user.settings.notifications.muteCommunity)}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  muteCommunity: !user.settings.notifications.muteCommunity,
                },
              })
            }
          />
          <ToggleRow
            label="Mute all notifications"
            description="Temporarily silence all activity alerts across EMBER."
            checked={user.settings.notifications.muteAll}
            onToggle={() =>
              void updateSettings({
                notifications: {
                  ...user.settings.notifications,
                  muteAll: !user.settings.notifications.muteAll,
                },
              })
            }
          />
        </div>
      )}

      {tab === 'appearance' && (
        <div className="space-y-5">
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">Theme</p>
            <div className="grid grid-cols-2 gap-3">
              {(['dark', 'light'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    void updateSettings({
                      appearance: { ...user.settings.appearance, theme: mode },
                    })
                  }
                  className={`p-3 rounded-lg text-left border transition-colors ${
                    user.settings.appearance.theme === mode
                      ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <p className="text-sm font-medium text-[var(--text-primary)] capitalize">{mode}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    {mode === 'dark' ? 'Obsidian charcoal & deep red (default)' : 'Clean daylight neutral & deep red'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">Message density</p>
            <div className="grid grid-cols-2 gap-3">
              {(['comfortable', 'compact'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() =>
                    void updateSettings({
                      appearance: { ...user.settings.appearance, density: d },
                    })
                  }
                  className={`p-3 rounded-lg text-left border transition-colors ${
                    user.settings.appearance.density === d
                      ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <p className="text-sm font-medium text-[var(--text-primary)] capitalize">{d}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    {d === 'comfortable' ? 'Relaxed breathing room between messages' : 'Tighter vertical rhythm for high activity'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)] mb-2">Text size</p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'sm', label: 'Small' },
                  { id: 'md', label: 'Default' },
                  { id: 'lg', label: 'Large' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    void updateSettings({
                      appearance: { ...user.settings.appearance, fontScale: opt.id },
                    })
                  }
                  className={`py-2 rounded-lg text-xs font-medium border transition-colors ${
                    user.settings.appearance.fontScale === opt.id
                      ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <ToggleRow
              label="Reduce motion"
              description="Disable subtle animations and transitions for maximum performance and comfort."
              checked={Boolean(user.settings.appearance.reducedMotion)}
              onToggle={() =>
                void updateSettings({
                  appearance: {
                    ...user.settings.appearance,
                    reducedMotion: !user.settings.appearance.reducedMotion,
                  },
                })
              }
            />
          </div>

          <div className="pt-2 flex items-center justify-between gap-4 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">Desktop &amp; mobile app</p>
              <p className="text-xs text-[var(--text-muted)]">Install EMBER as a standalone lightweight app.</p>
            </div>
            <PWAInstallButton />
          </div>
        </div>
      )}
    </Modal>
  );
};
