import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Plus,
  Trash2,
  Upload,
  Shield,
  Link2,
  Users,
  Settings,
  AlertCircle,
  UserMinus,
  Flag,
} from 'lucide-react';
import { Modal } from './Modal.tsx';
import { Avatar } from './Avatar.tsx';
import { api, ApiError } from '../lib/api.ts';
import {
  canManageMember,
  canManageRole,
  computeMemberPermissions,
  formatRelativeTime,
  getMemberHighestPosition,
  hasAllPermissions,
} from '../lib/permissions.ts';
import {
  DEFAULT_MEMBER_PERMISSIONS,
  PERMISSION_KEYS,
  SERVER_CATEGORIES,
  type AuthUser,
  type Role,
  type RolePermissions,
  type ServerSnapshot,
} from '../types/ember.ts';

interface ServerSettingsModalProps {
  open: boolean;
  initialTab?: 'overview' | 'invites' | 'roles' | 'members' | 'reports';
  currentUser: AuthUser;
  snapshot: ServerSnapshot;
  onClose: () => void;
  onServerDeleted: (serverId: string) => void;
}

const ROLE_COLORS = ['#dc2626', '#f87171', '#f59e0b', '#10b981', '#60a5fa', '#a1a1aa'];

export const ServerSettingsModal: React.FC<ServerSettingsModalProps> = ({
  open,
  initialTab = 'overview',
  currentUser,
  snapshot,
  onClose,
  onServerDeleted,
}) => {
  const { server, roles, members, invites } = snapshot;
  const myMember = members.find((m) => m.userId === currentUser.id);
  const perms = computeMemberPermissions(currentUser.id, server, roles, myMember);
  const isOwner = server.ownerId === currentUser.id;
  const myHighestPosition = getMemberHighestPosition(currentUser.id, server, roles, myMember);

  const [tab, setTab] = useState<'overview' | 'invites' | 'roles' | 'members' | 'reports'>(initialTab);
  const [name, setName] = useState(server.name);
  const [description, setDescription] = useState(server.description);
  const [iconUrl, setIconUrl] = useState<string | null>(server.iconUrl);
  const [isPublic, setIsPublic] = useState(Boolean(server.isPublic));
  const [category, setCategory] = useState(server.category || 'Community');
  const [tagsInput, setTagsInput] = useState((server.tags || []).join(', '));
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || '');
  const [newRoleName, setNewRoleName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const iconInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setName(server.name);
      setDescription(server.description);
      setIconUrl(server.iconUrl);
      setIsPublic(Boolean(server.isPublic));
      setCategory(server.category || 'Community');
      setTagsInput((server.tags || []).join(', '));
      setError(null);
      setSavedMsg(null);
      setConfirmDelete(false);
      if (!selectedRoleId && roles[0]) setSelectedRoleId(roles[0].id);
    }
  }, [open, initialTab, server, roles, selectedRoleId]);

  const selectedRole: Role | undefined = roles.find((r) => r.id === selectedRoleId) || roles[0];

  const handleSaveOverview = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSavedMsg(null);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 5);
      await api.updateServer(server.id, { name, description, iconUrl, isPublic, category, tags });
      setSavedMsg('Server details updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadIcon = async (file: File) => {
    try {
      const att = await api.uploadFile(file);
      if (att.isImage) setIconUrl(att.url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Icon upload failed.');
    }
  };

  const handleCreateInvite = async () => {
    setError(null);
    try {
      await api.createInvite(server.id, { expiresInHours: 168 });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create invite.');
    }
  };

  const copyInvite = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 1600);
    } catch {
      setCopiedCode(code);
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setError(null);
    try {
      const res = await api.createRole(server.id, {
        name: newRoleName.trim(),
        color: '#f87171',
        permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
      });
      setNewRoleName('');
      setSelectedRoleId(res.role.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create role.');
    }
  };

  const handleToggleRolePerm = async (role: Role, key: keyof RolePermissions) => {
    const next = { ...role.permissions, [key]: !role.permissions[key] };
    try {
      await api.updateRole(server.id, role.id, { permissions: next });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update role.');
    }
  };

  const handleToggleMemberRole = async (userId: string, currentRoleIds: string[], roleId: string) => {
    const next = currentRoleIds.includes(roleId)
      ? currentRoleIds.filter((id) => id !== roleId)
      : [...currentRoleIds, roleId];
    try {
      await api.updateMember(server.id, userId, { roleIds: next });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update member roles.');
    }
  };

  const handleKick = async (userId: string) => {
    try {
      await api.kickMember(server.id, userId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove member.');
    }
  };

  const handleDeleteServer = async () => {
    try {
      await api.deleteServer(server.id);
      onServerDeleted(server.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete server.');
    }
  };

  const handleReportStatus = async (reportId: string, status: 'reviewed' | 'dismissed') => {
    setError(null);
    try {
      await api.updateReportStatus(server.id, reportId, status);
      setSavedMsg(`Report marked ${status}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update report.');
    }
  };

  const openReportsCount = (snapshot.reports || []).filter((r) => r.status === 'open').length;

  const tabs: Array<{ id: typeof tab; label: string; icon: React.ReactNode; show: boolean }> = [
    { id: 'overview', label: 'Overview', icon: <Settings className="w-3.5 h-3.5" />, show: true },
    { id: 'invites', label: 'Invites', icon: <Link2 className="w-3.5 h-3.5" />, show: perms.createInvites || perms.manageServer },
    { id: 'roles', label: 'Roles', icon: <Shield className="w-3.5 h-3.5" />, show: perms.manageRoles || isOwner },
    { id: 'members', label: 'Members', icon: <Users className="w-3.5 h-3.5" />, show: true },
    {
      id: 'reports',
      label: openReportsCount > 0 ? `Reports (${openReportsCount})` : 'Reports',
      icon: <Flag className="w-3.5 h-3.5" />,
      show: perms.manageModeration || isOwner,
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={server.name}
      subtitle="Server configuration, invitations, roles, and members."
      widthClass="max-w-2xl"
    >
      <div className="flex items-center gap-1 p-1 mb-5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] overflow-x-auto">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setError(null);
                setSavedMsg(null);
                setTab(t.id);
              }}
              className={`flex-1 min-w-[92px] py-2 px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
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
      {savedMsg && (
        <div className="mb-4 px-3 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-strong)] text-xs text-emerald-500">
          {savedMsg}
        </div>
      )}

      {tab === 'overview' && (
        <form onSubmit={handleSaveOverview} className="space-y-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={!perms.manageServer}
              onClick={() => iconInputRef.current?.click()}
              className="w-16 h-16 rounded-2xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden shrink-0 disabled:opacity-60"
            >
              {iconUrl ? (
                <img src={iconUrl} alt={server.name} className="w-full h-full object-cover" />
              ) : (
                <Upload className="w-5 h-5 text-[var(--text-muted)]" />
              )}
            </button>
            <div className="text-xs text-[var(--text-muted)]">
              <p className="text-[var(--text-secondary)] font-medium">Server identity</p>
              <p className="mt-0.5">{members.length} members · Created {new Date(server.createdAt).toLocaleDateString()}</p>
            </div>
            <input
              ref={iconInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadIcon(file);
                e.target.value = '';
              }}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Server name</label>
            <input
              type="text"
              disabled={!perms.manageServer}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Description</label>
            <textarea
              rows={3}
              disabled={!perms.manageServer}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] disabled:opacity-60 resize-none"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Category</label>
              <select
                disabled={!perms.manageServer}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] disabled:opacity-60"
              >
                {SERVER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Discovery tags</label>
              <input
                type="text"
                disabled={!perms.manageServer}
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="fps, ranked, casual"
                className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 py-2 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">Public in Community Hub</p>
              <p className="text-xs text-[var(--text-muted)]">Let other EMBER users discover and join without an invite.</p>
            </div>
            <button
              type="button"
              role="switch"
              disabled={!perms.manageServer}
              aria-checked={isPublic}
              onClick={() => setIsPublic((v) => !v)}
              className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 disabled:opacity-50 ${
                isPublic ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                  isPublic ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {perms.manageServer && (
            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white"
              >
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          )}

          {isOwner && (
            <div className="pt-4 mt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-red-400">Delete server</p>
                <p className="text-xs text-[var(--text-muted)]">Permanently remove all channels, roles, and messages.</p>
              </div>
              {confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDeleteServer()}
                    className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium"
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="px-3 py-1.5 rounded-lg border border-[var(--ember-danger-border)] text-[var(--ember-danger-text)] hover:bg-[var(--ember-danger-surface)] text-xs font-medium transition-colors"
                >
                  Delete server
                </button>
              )}
            </div>
          )}
        </form>
      )}

      {tab === 'invites' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <p className="text-xs text-[var(--text-muted)]">
              Share an invite code so others can join {server.name}.
            </p>
            <button
              type="button"
              onClick={() => void handleCreateInvite()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New invite</span>
            </button>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg bg-[var(--bg-sidebar)]">
            {invites.length === 0 ? (
              <p className="p-4 text-xs text-[var(--text-muted)]">No active invite codes yet.</p>
            ) : (
              invites.map((inv) => (
                <div key={inv.code} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-medium text-[var(--text-primary)]">{inv.code}</p>
                    <p className="text-[11px] text-[var(--text-muted)] font-mono">
                      {inv.uses} uses
                      {inv.expiresAt ? ` · Expires ${new Date(inv.expiresAt).toLocaleDateString()}` : ' · Never expires'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyInvite(inv.code)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  >
                    {copiedCode === inv.code ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy code</span>
                      </>
                    )}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateRole} className="flex gap-2">
            <input
              type="text"
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder="New role name (e.g. Designer)"
              className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
            />
            <button
              type="submit"
              className="px-3.5 h-9 rounded-lg bg-[var(--ember-accent)] text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add role</span>
            </button>
          </form>

          <div className="grid sm:grid-cols-[180px_1fr] gap-4">
            <div className="space-y-1 border border-[var(--border-subtle)] rounded-lg p-1.5 bg-[var(--bg-sidebar)] max-h-80 overflow-y-auto ember-scroll">
              {roles.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoleId(r.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
                    selectedRole?.id === r.id
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="truncate" style={{ color: r.color }}>{r.name}</span>
                  {r.isDefault && <span className="text-[10px] text-[var(--text-muted)]">Base</span>}
                </button>
              ))}
            </div>

            {selectedRole && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: selectedRole.color }}>
                      {selectedRole.name}
                    </span>
                    <div className="flex items-center gap-1 ml-2">
                      {ROLE_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => void api.updateRole(server.id, selectedRole.id, { color: c })}
                          style={{ backgroundColor: c }}
                          aria-label={`Set color ${c}`}
                          className={`w-4 h-4 rounded-full border ${
                            selectedRole.color === c ? 'border-white scale-110' : 'border-transparent opacity-70'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  {!selectedRole.isDefault && canManageRole(currentUser.id, server, roles, myMember, selectedRole) && (
                    <button
                      type="button"
                      onClick={() => void api.deleteRole(server.id, selectedRole.id)}
                      className="text-xs text-red-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg bg-[var(--bg-sidebar)] max-h-64 overflow-y-auto ember-scroll">
                  {PERMISSION_KEYS.map((perm) => {
                    const enabled = selectedRole.permissions[perm.key];
                    const canEditRole = canManageRole(currentUser.id, server, roles, myMember, selectedRole);
                    const canTogglePerm = isOwner || (canEditRole && perms[perm.key]);
                    return (
                      <div key={perm.key} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[var(--text-primary)]">{perm.label}</p>
                          <p className="text-[11px] text-[var(--text-muted)]">{perm.description}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          disabled={!canTogglePerm}
                          onClick={() => void handleToggleRolePerm(selectedRole, perm.key)}
                          className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
                            !canTogglePerm ? 'opacity-40 cursor-not-allowed' : ''
                          } ${enabled ? 'bg-[var(--ember-accent)]' : 'bg-[var(--bg-active)]'}`}
                        >
                          <span
                            className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                              enabled ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'members' && (
        <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg bg-[var(--bg-sidebar)] max-h-96 overflow-y-auto ember-scroll">
          {members.map((m) => {
            if (!m.user) return null;
            const memberIsOwner = m.userId === server.ownerId;
            return (
              <div key={m.userId} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={m.user.displayName} src={m.user.avatarUrl} size="sm" status={m.user.effectiveStatus} showStatus />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                      {m.nickname || m.user.displayName}
                      {memberIsOwner && (
                        <span className="ml-2 text-[11px] font-normal text-[var(--ember-accent-text)]">Owner</span>
                      )}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] font-mono truncate">@{m.user.username}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {perms.manageRoles &&
                    roles
                      .filter((r) => !r.isDefault)
                      .map((r) => {
                        const has = m.roleIds.includes(r.id);
                        const canTargetMember =
                          isOwner ||
                          m.userId === currentUser.id ||
                          canManageMember(currentUser.id, server, roles, myMember, m);
                        const canToggleThisRole =
                          isOwner ||
                          (canTargetMember &&
                            r.position < myHighestPosition &&
                            (has || hasAllPermissions(perms, r.permissions)));
                        return (
                          <button
                            key={r.id}
                            type="button"
                            disabled={!canToggleThisRole}
                            onClick={() => void handleToggleMemberRole(m.userId, m.roleIds, r.id)}
                            className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                              !canToggleThisRole ? 'opacity-40 cursor-not-allowed' : ''
                            } ${
                              has
                                ? 'border-[var(--ember-accent)] bg-[var(--ember-accent-soft)] text-[var(--text-primary)]'
                                : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {r.name}
                          </button>
                        );
                      })}
                  {perms.kickMembers &&
                    !memberIsOwner &&
                    m.userId !== currentUser.id &&
                    canManageMember(currentUser.id, server, roles, myMember, m) && (
                      <button
                        type="button"
                        onClick={() => void handleKick(m.userId)}
                        title="Remove member"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-red-400 hover:bg-red-950/40"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'reports' && (
        <div className="space-y-3">
          {!snapshot.reports || snapshot.reports.length === 0 ? (
            <div className="py-10 text-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] space-y-1.5">
              <Flag className="w-5 h-5 mx-auto text-[var(--text-muted)]" />
              <p className="text-sm font-medium text-[var(--text-primary)]">No reports submitted</p>
              <p className="text-xs text-[var(--text-muted)]">
                Reports filed from member profile cards in this server appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg bg-[var(--bg-sidebar)] max-h-96 overflow-y-auto ember-scroll">
              {snapshot.reports.map((rep) => (
                <div key={rep.id} className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {rep.targetUser?.displayName || 'User'} · {rep.reason}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Reported by @{rep.reporter?.username || 'member'} · {formatRelativeTime(rep.createdAt)} ·{' '}
                        <span className="capitalize">{rep.status}</span>
                      </p>
                    </div>
                  </div>
                  {rep.details && (
                    <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap">{rep.details}</p>
                  )}
                  {rep.status === 'open' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleReportStatus(rep.id, 'reviewed')}
                        className="px-2.5 py-1 rounded-md bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-[11px] font-medium"
                      >
                        Mark reviewed
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReportStatus(rep.id, 'dismissed')}
                        className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[11px]"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
