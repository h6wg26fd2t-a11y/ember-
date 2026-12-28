import React, { useState } from 'react';
import { MessageSquare, UserPlus, Ban, Flag, Gamepad2, CheckCircle2 } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { Avatar } from './Avatar.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatPlaytime } from '../lib/permissions.ts';
import { STATUS_LABELS, type AuthUser, type PublicUser } from '../types/ember.ts';

interface UserProfileCardModalProps {
  open: boolean;
  user: PublicUser | null;
  currentUser: AuthUser;
  serverId?: string | null;
  onClose: () => void;
  onMessage: (userId: string) => void;
  onAddFriend: (username: string) => void;
  onToggleBlock: (userId: string, blocked: boolean) => void;
}

const REPORT_REASONS = [
  'Harassment or abuse',
  'Spam or unwanted promotion',
  'Impersonation',
  'Unsafe or prohibited content',
  'Disruptive voice/gaming behavior',
];

export const UserProfileCardModal: React.FC<UserProfileCardModalProps> = ({
  open,
  user,
  currentUser,
  serverId = null,
  onClose,
  onMessage,
  onAddFriend,
  onToggleBlock,
}) => {
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportDone, setReportDone] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  if (!user) return null;
  const isSelf = user.id === currentUser.id;
  const isBlocked = currentUser.blockedUserIds.includes(user.id);

  const handleClose = () => {
    setReportOpen(false);
    setReportDone(false);
    setReportError(null);
    setDetails('');
    onClose();
  };

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setReportBusy(true);
    setReportError(null);
    try {
      await api.submitReport({
        targetUserId: user.id,
        serverId: serverId || null,
        reason,
        details: details.trim(),
      });
      setReportDone(true);
      setDetails('');
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : 'Could not submit report.');
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title={user.displayName} subtitle={`@${user.username}`} widthClass="max-w-sm">
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <Avatar name={user.displayName} src={user.avatarUrl} size="xl" status={user.effectiveStatus} showStatus />
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-primary)]">{STATUS_LABELS[user.effectiveStatus]}</p>
            {user.customStatus && (
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">{user.customStatus}</p>
            )}
            <p className="text-[11px] font-mono text-[var(--text-muted)] mt-1">
              Joined {new Date(user.createdAt).toLocaleDateString()}
            </p>
          </div>
        </div>

        {user.gameActivity?.title && (
          <div className="px-3 py-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] flex items-center gap-2.5">
            <Gamepad2 className="w-4 h-4 text-[var(--ember-accent-text)] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                Playing {user.gameActivity.title}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] truncate font-mono">
                {[
                  user.gameActivity.mode,
                  user.gameActivity.partyNote,
                  formatPlaytime(user.gameActivity.startedAt),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-[var(--border-subtle)]">
          <p className="text-xs font-medium text-[var(--text-muted)] mb-1">About</p>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
            {user.bio || 'No biography provided.'}
          </p>
        </div>

        {!isSelf && (
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onMessage(user.id);
                  handleClose();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Message</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onAddFriend(user.username);
                  handleClose();
                }}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleBlock(user.id, !isBlocked)}
                title={isBlocked ? 'Unblock user' : 'Block user'}
                className="w-9 h-9 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-red-900/70 text-[var(--text-muted)] hover:text-red-400 flex items-center justify-center"
              >
                <Ban className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportOpen((v) => !v);
                  setReportDone(false);
                  setReportError(null);
                }}
                title="Report user"
                className="w-9 h-9 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-amber-800/80 text-[var(--text-muted)] hover:text-amber-400 flex items-center justify-center"
              >
                <Flag className="w-3.5 h-3.5" />
              </button>
            </div>

            {reportOpen && (
              <div className="p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] space-y-2.5">
                {reportDone ? (
                  <div className="flex items-center gap-2 text-xs text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Report submitted for moderation review.</span>
                  </div>
                ) : (
                  <form onSubmit={submitReport} className="space-y-2.5">
                    <p className="text-xs font-medium text-[var(--text-primary)]">Report @{user.username}</p>
                    <select
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      {REPORT_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <textarea
                      rows={2}
                      maxLength={400}
                      value={details}
                      onChange={(e) => setDetails(e.target.value)}
                      placeholder="Optional context for moderators…"
                      className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] resize-none"
                    />
                    {reportError && <p className="text-[11px] text-red-400">{reportError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReportOpen(false)}
                        className="px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={reportBusy}
                        className="px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium"
                      >
                        {reportBusy ? 'Sending…' : 'Submit report'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
