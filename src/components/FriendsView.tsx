import React, { useState } from 'react';
import {
  UserPlus,
  MessageSquare,
  Check,
  X,
  Ban,
  Search,
  Users,
  Menu,
  AlertCircle,
  CheckCircle2,
  UserMinus,
  Bell,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatPlaytime } from '../lib/permissions.ts';
import {
  STATUS_LABELS,
  type AuthUser,
  type DirectConversation,
  type Friendship,
  type PublicUser,
} from '../types/ember.ts';

interface FriendsViewProps {
  currentUser: AuthUser;
  friendships: Friendship[];
  onOpenMobileNav: () => void;
  onStartConversation: (conv: DirectConversation) => void;
  onFriendsChanged: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onOpenGroupModal: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
  memberSidebarOpen?: boolean;
  onToggleMembers?: () => void;
}

type FriendsTab = 'online' | 'all' | 'pending' | 'blocked' | 'add';

export const FriendsView: React.FC<FriendsViewProps> = ({
  currentUser,
  friendships,
  onOpenMobileNav,
  onStartConversation,
  onFriendsChanged,
  onUserUpdated,
  onOpenGroupModal,
  unreadNotificationsCount = 0,
  onOpenNotifications,
  memberSidebarOpen = false,
  onToggleMembers,
}) => {
  const [tab, setTab] = useState<FriendsTab>('all');
  const [handleInput, setHandleInput] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const accepted = friendships.filter((f) => f.status === 'accepted' && f.otherUser);
  const onlineFriends = accepted.filter((f) => f.otherUser?.effectiveStatus !== 'offline');
  const pending = friendships.filter((f) => f.status === 'pending' && f.otherUser);

  const handleSearch = async (val: string) => {
    setHandleInput(val);
    if (val.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await api.searchUsers(val.trim());
      setSearchResults(res.users);
    } catch {
      setSearchResults([]);
    }
  };

  const handleAddFriend = async (e: React.FormEvent, usernameOverride?: string) => {
    e.preventDefault();
    const target = (usernameOverride ?? handleInput).trim().replace(/^@/, '');
    if (!target) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.sendFriendRequest({ username: target });
      setNotice(`Friend request sent to @${target}.`);
      setHandleInput('');
      setSearchResults([]);
      onFriendsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send request.');
    } finally {
      setBusy(false);
    }
  };

  const handleMessage = async (userId: string) => {
    setError(null);
    try {
      const res = await api.createConversation({ participantIds: [userId] });
      onStartConversation(res.conversation);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open conversation.');
    }
  };

  const handleBlock = async (userId: string) => {
    try {
      const res = await api.blockUser(userId);
      onUserUpdated({ ...currentUser, blockedUserIds: res.blockedUserIds });
      onFriendsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not block user.');
    }
  };

  const handleUnblock = async (userId: string) => {
    try {
      const res = await api.unblockUser(userId);
      onUserUpdated({ ...currentUser, blockedUserIds: res.blockedUserIds });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not unblock user.');
    }
  };

  const activeList = tab === 'online' ? onlineFriends : accepted;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[var(--bg-canvas)]">
      {/* Header */}
      <header className="h-12 shrink-0 px-3 sm:px-4 flex items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] pt-safe">
        <div className="flex items-center gap-2.5 min-w-0 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation"
            className="lg:hidden w-10 h-10 -ml-1 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-display font-semibold text-[15px] text-[var(--text-primary)] whitespace-nowrap shrink-0">
            Friends
          </span>
          <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />

          <div className="flex items-center gap-1 shrink-0">
            {(
              [
                { id: 'online', label: `Online${onlineFriends.length ? ` (${onlineFriends.length})` : ''}` },
                { id: 'all', label: 'All' },
                { id: 'pending', label: `Pending${pending.length ? ` (${pending.length})` : ''}` },
                { id: 'blocked', label: 'Blocked' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setTab(item.id);
                }}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setTab('add');
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'add'
                  ? 'bg-[var(--ember-accent)] text-white'
                  : 'bg-[var(--ember-accent-soft)] text-[var(--ember-accent-text)] hover:bg-[var(--ember-accent)] hover:text-white'
              }`}
            >
              Add friend
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenGroupModal}
            aria-label="New group conversation"
            title="New group conversation"
            className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:px-3 sm:py-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] shrink-0 whitespace-nowrap transition-colors"
          >
            <Users className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New group</span>
          </button>
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              title="Notifications"
              aria-label="Notifications"
              className="relative w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--ember-accent)]" />
              )}
            </button>
          )}
          {onToggleMembers && (
            <button
              type="button"
              onClick={onToggleMembers}
              title="Toggle Active now sidebar"
              aria-label="Toggle Active now sidebar"
              className={`hidden lg:flex w-8 h-8 rounded-md items-center justify-center transition-colors ${
                memberSidebarOpen
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Users className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 overflow-y-auto ember-scroll px-5 py-6 max-w-3xl w-full">
        {error && (
          <div className="mb-4 flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="mb-4 flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-emerald-500">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {tab === 'add' ? (
          <div className="space-y-6">
            <div>
              <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                Add a friend
              </h3>
              <p className="text-sm text-[var(--text-muted)] mt-1">
                Enter an exact EMBER username to send a friend request. Your handle is{' '}
                <span className="font-mono text-[var(--text-secondary)]">@{currentUser.username}</span>.
              </p>
            </div>

            <form onSubmit={(e) => void handleAddFriend(e)} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={handleInput}
                  onChange={(e) => void handleSearch(e.target.value)}
                  placeholder="Search or enter username"
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--ember-accent)]"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !handleInput.trim()}
                className="px-4 h-11 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>Send request</span>
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)]">
                {searchResults.map((u) => (
                  <div key={u.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={u.displayName} src={u.avatarUrl} size="sm" status={u.effectiveStatus} showStatus />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--text-primary)] truncate">{u.displayName}</p>
                        <p className="text-xs font-mono text-[var(--text-muted)] truncate">@{u.username}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => void handleAddFriend(e, u.username)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--ember-accent-soft)] text-[var(--ember-accent-text)] hover:bg-[var(--ember-accent)] hover:text-white text-xs font-medium transition-colors"
                    >
                      Add
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : tab === 'pending' ? (
          pending.length === 0 ? (
            <div className="py-12">
              <p className="font-display text-lg font-medium text-[var(--text-primary)]">No pending requests</p>
              <p className="text-sm text-[var(--text-muted)] mt-1">
                Incoming and outgoing friend requests will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)]">
              {pending.map((f) => {
                const incoming = f.recipientId === currentUser.id;
                const u = f.otherUser!;
                return (
                  <div key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={u.displayName} src={u.avatarUrl} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--text-primary)] truncate">{u.displayName}</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          @{u.username} · {incoming ? 'Incoming request' : 'Outgoing request'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {incoming && (
                        <button
                          type="button"
                          onClick={() => void api.acceptFriendRequest(f.id).then(onFriendsChanged)}
                          aria-label="Accept request"
                          className="w-8 h-8 rounded-lg bg-[var(--ember-accent)] text-white flex items-center justify-center hover:bg-[var(--ember-accent-hover)]"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void api.removeFriendship(f.id).then(onFriendsChanged)}
                        aria-label="Cancel or decline request"
                        className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-red-400 flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : tab === 'blocked' ? (
          currentUser.blockedUserIds.length === 0 ? (
            <div className="py-12">
              <p className="font-display text-lg font-medium text-[var(--text-primary)]">No blocked users</p>
              <p className="text-sm text-[var(--text-muted)] mt-1">
                Users you block cannot message you or send friend requests.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)]">
              {currentUser.blockedUserIds.map((uid) => (
                <div key={uid} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-2.5 text-sm text-[var(--text-secondary)]">
                    <Ban className="w-4 h-4 text-red-400" />
                    <span className="font-mono text-xs">{uid}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleUnblock(uid)}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )
        ) : activeList.length === 0 ? (
          <div className="py-12 space-y-3">
            <p className="font-display text-lg font-medium text-[var(--text-primary)]">
              {tab === 'online' ? 'No friends online right now' : 'No friends added yet'}
            </p>
            <p className="text-sm text-[var(--text-muted)] max-w-md">
              Connect with people by their unique username to start private direct messages or create group conversations.
            </p>
            <button
              type="button"
              onClick={() => setTab('add')}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add a friend</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)]">
            {activeList.map((f) => {
              const u = f.otherUser!;
              return (
                <div key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={u.displayName} src={u.avatarUrl} size="md" status={u.effectiveStatus} showStatus />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--text-primary)] truncate">{u.displayName}</p>
                      <p className="text-xs truncate">
                        {u.gameActivity?.title ? (
                          <span className="text-[var(--ember-accent-text)]">
                            Playing {u.gameActivity.title}
                            {formatPlaytime(u.gameActivity.startedAt)
                              ? ` · ${formatPlaytime(u.gameActivity.startedAt)}`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">
                            {STATUS_LABELS[u.effectiveStatus]}
                            {u.customStatus ? ` · ${u.customStatus}` : ` · @${u.username}`}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleMessage(u.id)}
                      title="Send message"
                      className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.removeFriendship(f.id).then(onFriendsChanged)}
                      title="Remove friend"
                      className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-red-900/70 text-[var(--text-muted)] hover:text-red-400 flex items-center justify-center"
                    >
                      <UserMinus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBlock(u.id)}
                      title="Block user"
                      className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-red-900/70 text-[var(--text-muted)] hover:text-red-400 flex items-center justify-center"
                    >
                      <Ban className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
