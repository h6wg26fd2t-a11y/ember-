import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Compass,
  Gamepad2,
  Home,
  Menu,
  Plus,
  Search,
  Star,
  Trash2,
  Users,
  Volume2,
  Sparkles,
  Megaphone,
  ArrowUpRight,
  Check,
  AlertCircle,
  Link2,
  Bell,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { Modal } from './Modal.tsx';
import { PWAInstallButton } from './PWAInstall.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatRelativeTime, getInitials } from '../lib/permissions.ts';
import {
  SERVER_CATEGORIES,
  type AuthUser,
  type Friendship,
  type GameActivity,
  type GamingParty,
  type PersonalShortcut,
  type PulseItem,
  type Server,
  type ServerSnapshot,
  type VoiceParticipant,
} from '../types/ember.ts';

interface PulseHubViewProps {
  mode: 'personal' | 'pulse' | 'hub';
  currentUser: AuthUser;
  servers: Server[];
  serverDetails: Record<string, ServerSnapshot>;
  friendships: Friendship[];
  parties: GamingParty[];
  pulse: PulseItem[];
  voiceStates: Record<string, VoiceParticipant[]>;
  onOpenMobileNav: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onServerJoined: (snapshot: ServerSnapshot) => void;
  onPartiesChanged: (parties: GamingParty[]) => void;
  onPulseRefresh: () => void;
  onOpenServer: (serverId: string) => void;
  onOpenChannel: (serverId: string, channelId: string) => void;
  onJoinVoice: (serverId: string, channelId: string, channelName: string) => void;
  onOpenDmWithUser: (userId: string) => void;
  onNavigateMode: (mode: 'personal' | 'pulse' | 'hub') => void;
  onOpenCreateServer: () => void;
  onOpenJoinInvite: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
  memberSidebarOpen?: boolean;
  onToggleMembers?: () => void;
}

const PULSE_FILTERS: Array<{ id: 'all' | PulseItem['kind']; label: string }> = [
  { id: 'all', label: 'All activity' },
  { id: 'game', label: 'Games' },
  { id: 'party', label: 'Parties' },
  { id: 'voice', label: 'Voice' },
  { id: 'smart_room', label: 'Smart Rooms' },
  { id: 'announcement', label: 'Updates' },
];

export const PulseHubView: React.FC<PulseHubViewProps> = ({
  mode,
  currentUser,
  servers,
  serverDetails,
  friendships,
  parties,
  pulse,
  voiceStates,
  onOpenMobileNav,
  onUserUpdated,
  onServerJoined,
  onPartiesChanged,
  onPulseRefresh,
  onOpenServer,
  onOpenChannel,
  onJoinVoice,
  onOpenDmWithUser: _onOpenDmWithUser,
  onNavigateMode,
  onOpenCreateServer,
  onOpenJoinInvite,
  unreadNotificationsCount = 0,
  onOpenNotifications,
  memberSidebarOpen = false,
  onToggleMembers,
}) => {
  // Personal Space: game activity editor
  const [gameTitle, setGameTitle] = useState(currentUser.gameActivity?.title || '');
  const [gameMode, setGameMode] = useState(currentUser.gameActivity?.mode || '');
  const [gameNote, setGameNote] = useState(currentUser.gameActivity?.partyNote || '');
  const [savingGame, setSavingGame] = useState(false);

  // Personal Space: shortcut modal
  const [shortcutModalOpen, setShortcutModalOpen] = useState(false);
  const [shortcutLabel, setShortcutLabel] = useState('');
  const [shortcutTarget, setShortcutTarget] = useState('hub');

  // Pulse filters
  const [pulseFilter, setPulseFilter] = useState<'all' | PulseItem['kind']>('all');

  // Community Hub discovery
  const [hubTab, setHubTab] = useState<'discover' | 'parties'>('discover');
  const [searchQ, setSearchQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [discoverServers, setDiscoverServers] = useState<Server[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [joiningServerId, setJoiningServerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Party creation modal
  const [partyModalOpen, setPartyModalOpen] = useState(false);
  const [partyGame, setPartyGame] = useState('');
  const [partyTitle, setPartyTitle] = useState('');
  const [partyMode, setPartyMode] = useState('Ranked');
  const [partyMaxSize, setPartyMaxSize] = useState(5);
  const [partyServerId, setPartyServerId] = useState('');
  const [partyVoiceId, setPartyVoiceId] = useState('');
  const [partyBusy, setPartyBusy] = useState(false);

  useEffect(() => {
    setGameTitle(currentUser.gameActivity?.title || '');
    setGameMode(currentUser.gameActivity?.mode || '');
    setGameNote(currentUser.gameActivity?.partyNote || '');
  }, [currentUser.gameActivity]);

  useEffect(() => {
    if (mode !== 'hub') return;
    let cancelled = false;
    setDiscoverLoading(true);
    setError(null);
    const cat = categoryFilter === 'All' ? undefined : categoryFilter;
    api
      .discover(searchQ.trim() || undefined, cat)
      .then((res) => {
        if (cancelled) return;
        setDiscoverServers(res.servers);
        onPartiesChanged(res.parties);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load communities.');
      })
      .finally(() => {
        if (!cancelled) setDiscoverLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, searchQ, categoryFilter]);

  const joinedServerIds = useMemo(() => new Set(servers.map((s) => s.id)), [servers]);
  const favoriteIds = currentUser.settings.favoriteServerIds || [];
  const shortcuts = currentUser.settings.shortcuts || [];
  void friendships;
  void voiceStates;

  const filteredPulse = useMemo(() => {
    if (pulseFilter === 'all') return pulse;
    return pulse.filter((item) => item.kind === pulseFilter);
  }, [pulse, pulseFilter]);

  const selectedPartyServerVoices = useMemo(() => {
    if (!partyServerId) return [];
    const snap = serverDetails[partyServerId];
    return snap ? snap.channels.filter((c) => c.kind === 'voice') : [];
  }, [partyServerId, serverDetails]);

  const saveGameActivity = async (activity: GameActivity | null) => {
    setSavingGame(true);
    setError(null);
    try {
      const res = await api.updateProfile({ gameActivity: activity });
      onUserUpdated(res.user);
      onPulseRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update game status.');
    } finally {
      setSavingGame(false);
    }
  };

  const toggleFavoriteServer = async (serverId: string) => {
    const exists = favoriteIds.includes(serverId);
    const next = exists ? favoriteIds.filter((id) => id !== serverId) : [...favoriteIds, serverId];
    try {
      const res = await api.updateProfile({ settings: { favoriteServerIds: next } });
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update favorites.');
    }
  };

  const handleAddShortcut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shortcutLabel.trim()) return;
    let newShortcut: PersonalShortcut;
    if (shortcutTarget === 'hub') {
      newShortcut = { id: `sc_${Date.now()}`, label: shortcutLabel.trim(), targetType: 'hub', targetId: 'hub' };
    } else if (shortcutTarget === 'pulse') {
      newShortcut = { id: `sc_${Date.now()}`, label: shortcutLabel.trim(), targetType: 'pulse', targetId: 'pulse' };
    } else {
      newShortcut = {
        id: `sc_${Date.now()}`,
        label: shortcutLabel.trim(),
        targetType: 'server',
        targetId: shortcutTarget,
        serverId: shortcutTarget,
      };
    }
    const next = [...shortcuts, newShortcut].slice(0, 12);
    try {
      const res = await api.updateProfile({ settings: { shortcuts: next } });
      onUserUpdated(res.user);
      setShortcutLabel('');
      setShortcutModalOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save shortcut.');
    }
  };

  const handleRemoveShortcut = async (id: string) => {
    const next = shortcuts.filter((s) => s.id !== id);
    try {
      const res = await api.updateProfile({ settings: { shortcuts: next } });
      onUserUpdated(res.user);
    } catch {
      // ignore
    }
  };

  const handleJoinPublicServer = async (serverId: string) => {
    setJoiningServerId(serverId);
    setError(null);
    try {
      const snap = await api.joinPublicServer(serverId);
      onServerJoined(snap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not join server.');
    } finally {
      setJoiningServerId(null);
    }
  };

  const handleCreateParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyGame.trim()) return;
    setPartyBusy(true);
    setError(null);
    try {
      const res = await api.createParty({
        game: partyGame.trim(),
        title: partyTitle.trim() || undefined,
        mode: partyMode.trim() || 'Open',
        maxSize: partyMaxSize,
        serverId: partyServerId || null,
        voiceChannelId: partyVoiceId || null,
      });
      onPartiesChanged([res.party, ...parties.filter((p) => p.id !== res.party.id)]);
      setPartyGame('');
      setPartyTitle('');
      setPartyMode('Ranked');
      setPartyServerId('');
      setPartyVoiceId('');
      setPartyModalOpen(false);
      onPulseRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create party.');
    } finally {
      setPartyBusy(false);
    }
  };

  const handleTogglePartyMembership = async (party: GamingParty) => {
    setError(null);
    const joined = party.memberIds.includes(currentUser.id);
    try {
      if (joined) {
        const res = await api.leaveParty(party.id);
        onPartiesChanged(
          res.party.status === 'closed'
            ? parties.filter((p) => p.id !== party.id)
            : parties.map((p) => (p.id === party.id ? res.party : p))
        );
      } else {
        const res = await api.joinParty(party.id);
        onPartiesChanged(parties.map((p) => (p.id === party.id ? res.party : p)));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Party action failed.');
    }
  };

  const handlePulseClick = (item: PulseItem) => {
    if (item.kind === 'voice' && item.serverId && item.channelId) {
      const snap = serverDetails[item.serverId];
      const ch = snap?.channels.find((c) => c.id === item.channelId);
      if (ch) {
        onJoinVoice(item.serverId, ch.id, ch.name);
        return;
      }
    }
    if (item.serverId && item.channelId) {
      onOpenChannel(item.serverId, item.channelId);
      return;
    }
    if (item.serverId) {
      onOpenServer(item.serverId);
      return;
    }
    if (item.partyId) {
      setHubTab('parties');
      onNavigateMode('hub');
    }
  };

  const renderPulseIcon = (kind: PulseItem['kind']) => {
    switch (kind) {
      case 'game':
        return <Gamepad2 className="w-4 h-4 text-[var(--ember-accent-text)]" />;
      case 'voice':
        return <Volume2 className="w-4 h-4 text-emerald-400" />;
      case 'party':
        return <Users className="w-4 h-4 text-[var(--ember-accent-text)]" />;
      case 'smart_room':
        return <Sparkles className="w-4 h-4 text-amber-400" />;
      case 'announcement':
        return <Megaphone className="w-4 h-4 text-[var(--ember-accent-text)]" />;
      default:
        return <Activity className="w-4 h-4 text-[var(--text-muted)]" />;
    }
  };

  const headerTitle =
    mode === 'personal' ? 'Personal Space' : mode === 'pulse' ? 'EMBER Pulse' : 'Community Hub';
  const headerSubtitle =
    mode === 'personal'
      ? 'Favorite servers, game status, and shortcuts.'
      : mode === 'pulse'
        ? 'Live activity across friends and communities.'
        : 'Discover public servers and join active gaming parties.';
  const HeaderIcon = mode === 'personal' ? Home : mode === 'pulse' ? Activity : Compass;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[var(--bg-canvas)]">
      <header className="h-12 shrink-0 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3 pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation"
            className="lg:hidden w-10 h-10 -ml-1 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <Menu className="w-5 h-5" />
          </button>
          <HeaderIcon className="w-4 h-4 text-[var(--ember-accent-text)] shrink-0" />
          <h2 className="font-display font-semibold text-[15px] text-[var(--text-primary)] truncate">
            {headerTitle}
          </h2>
          <span className="hidden md:inline text-[var(--border-strong)]" aria-hidden="true">·</span>
          <span className="hidden md:inline text-xs text-[var(--text-muted)] truncate">
            {headerSubtitle}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mode === 'hub' && (
            <>
              <button
                type="button"
                onClick={() => setPartyModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium whitespace-nowrap"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New party</span>
              </button>
              <button
                type="button"
                onClick={onOpenJoinInvite}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Invite code</span>
              </button>
            </>
          )}
          {mode === 'personal' && <PWAInstallButton />}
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

      <div className="flex-1 overflow-y-auto ember-scroll">
        <div className={`${mode === 'personal' ? 'max-w-3xl' : 'max-w-5xl'} mx-auto px-4 sm:px-6 py-6 space-y-6`}>
          {error && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* PERSONAL SPACE */}
          {mode === 'personal' && (
            <>
              <div className="relative rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-[#070709]">
                <img
                  src="/src/assets/images/ember_banner_texture_1797987319624.jpg"
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#070709]/95 via-[#070709]/80 to-[#070709]/45" />
                <div className="relative z-10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <Avatar
                      name={currentUser.displayName}
                      src={currentUser.avatarUrl}
                      size="xl"
                      status={currentUser.status}
                      showStatus
                    />
                    <div className="min-w-0">
                      <h1 className="font-display text-2xl font-semibold text-white truncate">
                        {currentUser.displayName}
                      </h1>
                      <p className="text-xs text-zinc-300 mt-0.5 truncate">
                        {currentUser.gameActivity?.title
                          ? `Playing ${currentUser.gameActivity.title}${currentUser.gameActivity.mode ? ` · ${currentUser.gameActivity.mode}` : ''}`
                          : currentUser.customStatus || `@${currentUser.username}`}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigateMode('hub')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>Community Hub</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenCreateServer}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New server</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-6">
                  {/* Game Activity Editor */}
                  <section className="rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold tracking-wide text-[var(--text-secondary)] flex items-center gap-2">
                        <Gamepad2 className="w-3.5 h-3.5 text-[var(--ember-accent-text)]" />
                        <span>Game activity</span>
                      </h3>
                      {currentUser.gameActivity?.title && (
                        <button
                          type="button"
                          onClick={() => void saveGameActivity(null)}
                          className="text-xs text-[var(--ember-accent-text)] hover:underline"
                        >
                          Clear status
                        </button>
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!gameTitle.trim()) return;
                        void saveGameActivity({
                          title: gameTitle.trim(),
                          mode: gameMode.trim(),
                          partyNote: gameNote.trim(),
                          startedAt: new Date().toISOString(),
                        });
                      }}
                      className="grid sm:grid-cols-3 gap-2.5"
                    >
                      <input
                        type="text"
                        maxLength={60}
                        value={gameTitle}
                        onChange={(e) => setGameTitle(e.target.value)}
                        placeholder="Game (e.g. Counter-Strike 2)"
                        className="h-9 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                      />
                      <input
                        type="text"
                        maxLength={40}
                        value={gameMode}
                        onChange={(e) => setGameMode(e.target.value)}
                        placeholder="Mode (e.g. Ranked)"
                        className="h-9 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                      />
                      <button
                        type="submit"
                        disabled={savingGame || !gameTitle.trim()}
                        className="h-9 px-3.5 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white text-xs font-medium"
                      >
                        {savingGame ? 'Updating…' : 'Set activity'}
                      </button>
                    </form>
                  </section>

                  {/* Favorite Servers */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold tracking-wide text-[var(--text-secondary)]">
                        Servers & favorites
                      </h3>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        {servers.length} joined
                      </span>
                    </div>

                    {servers.length === 0 ? (
                      <div className="p-6 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-center space-y-2">
                        <p className="text-sm font-medium text-[var(--text-primary)]">No servers yet</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          Create a gaming squad or discover public communities in the Hub.
                        </p>
                      </div>
                    ) : (
                      <div className="grid sm:grid-cols-2 gap-3">
                        {[...servers]
                          .sort(
                            (a, b) =>
                              Number(favoriteIds.includes(b.id)) - Number(favoriteIds.includes(a.id))
                          )
                          .map((srv) => {
                            const fav = favoriteIds.includes(srv.id);
                            return (
                              <div
                                key={srv.id}
                                className="p-3.5 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors flex items-center justify-between gap-3"
                              >
                                <button
                                  type="button"
                                  onClick={() => onOpenServer(srv.id)}
                                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                                >
                                  <div className="w-10 h-10 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden flex items-center justify-center shrink-0 font-display font-semibold text-xs text-[var(--text-primary)]">
                                    {srv.iconUrl ? (
                                      <img
                                        src={srv.iconUrl}
                                        alt={srv.name}
                                        loading="lazy"
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <span>{getInitials(srv.name)}</span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                                      {srv.name}
                                    </p>
                                    <p className="text-[11px] text-[var(--text-muted)] font-mono">
                                      {srv.memberCount || 0} members
                                      {srv.voiceCount ? ` · ${srv.voiceCount} in voice` : ''}
                                    </p>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void toggleFavoriteServer(srv.id)}
                                  title={fav ? 'Remove favorite' : 'Pin as favorite'}
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                                    fav
                                      ? 'text-amber-400 hover:bg-[var(--bg-hover)]'
                                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                                  }`}
                                >
                                  <Star className={`w-4 h-4 ${fav ? 'fill-current' : ''}`} />
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>

                  {/* Custom Shortcuts */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold tracking-wide text-[var(--text-secondary)]">
                        Personal shortcuts
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShortcutModalOpen(true)}
                        className="inline-flex items-center gap-1 text-xs text-[var(--ember-accent-text)] hover:underline"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add shortcut</span>
                      </button>
                    </div>

                    {shortcuts.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)] py-3 px-4 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)]">
                        Pin quick links to your favorite servers, Pulse, or Community Hub here.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {shortcuts.map((sc) => (
                          <div
                            key={sc.id}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (sc.targetType === 'hub') onNavigateMode('hub');
                                else if (sc.targetType === 'pulse') onNavigateMode('pulse');
                                else if (sc.serverId) onOpenServer(sc.serverId);
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
                            >
                              <ArrowUpRight className="w-3 h-3 text-[var(--ember-accent-text)]" />
                              <span>{sc.label}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveShortcut(sc.id)}
                              aria-label={`Remove ${sc.label}`}
                              className="px-1.5 py-1.5 text-[var(--text-muted)] hover:text-red-400 hover:bg-[var(--bg-hover)]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Quick Links Footer (avoids duplicating Active now sidebar) */}
                <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                  <span>Live friends, voice rooms, and parties are shown in the Active now panel.</span>
                  <button
                    type="button"
                    onClick={() => onNavigateMode('pulse')}
                    className="inline-flex items-center gap-1 text-[var(--ember-accent-text)] hover:underline font-medium"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Open EMBER Pulse</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* EMBER PULSE */}
          {mode === 'pulse' && (
            <div className="space-y-5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {PULSE_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPulseFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                      pulseFilter === f.id
                        ? 'bg-[var(--ember-accent-soft)] border-[var(--ember-accent)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-sidebar)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredPulse.length === 0 ? (
                <div className="py-16 text-center rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] space-y-2">
                  <Activity className="w-7 h-7 mx-auto text-[var(--text-muted)]" />
                  <p className="text-sm font-medium text-[var(--text-primary)]">Quiet on Pulse right now</p>
                  <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                    When you or your friends start playing a game, hop into voice, launch a Smart Room, or host a party, it appears here live.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] overflow-hidden">
                  {filteredPulse.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePulseClick(item)}
                      className="w-full px-4 py-3.5 text-left hover:bg-[var(--bg-hover)] transition-colors flex items-start gap-3.5"
                    >
                      <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                        {renderPulseIcon(item.kind)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                            {item.title}
                          </p>
                          <span className="text-[11px] font-mono text-[var(--text-muted)] whitespace-nowrap shrink-0">
                            {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{item.body}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* COMMUNITY HUB */}
          {mode === 'hub' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="inline-flex p-1 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] self-start">
                  <button
                    type="button"
                    onClick={() => setHubTab('discover')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      hubTab === 'discover'
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    Public servers
                  </button>
                  <button
                    type="button"
                    onClick={() => setHubTab('parties')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      hubTab === 'parties'
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    Gaming parties ({parties.length})
                  </button>
                </div>

                {hubTab === 'discover' && (
                  <div className="flex items-center gap-2 flex-1 sm:max-w-md">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Search communities or tags…"
                        className="w-full h-9 pl-9 pr-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                      />
                    </div>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="All">All</option>
                      {SERVER_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {hubTab === 'discover' ? (
                discoverLoading ? (
                  <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                    Loading public communities…
                  </div>
                ) : discoverServers.length === 0 ? (
                  <div className="py-16 text-center rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] space-y-2.5">
                    <Compass className="w-7 h-7 mx-auto text-[var(--text-muted)]" />
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      No public communities match your search
                    </p>
                    <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                      Create a public server or toggle discovery on in Server Settings to list it here.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenCreateServer}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--ember-accent)] text-white text-xs font-medium mt-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create community</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {discoverServers.map((srv) => {
                      const alreadyJoined = joinedServerIds.has(srv.id);
                      return (
                        <div
                          key={srv.id}
                          className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors p-4 flex flex-col gap-3"
                        >
                          <div className="flex items-start gap-3">
                            <div className="w-12 h-12 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] overflow-hidden flex items-center justify-center shrink-0 font-display font-semibold text-sm text-[var(--text-primary)]">
                              {srv.iconUrl ? (
                                <img
                                  src={srv.iconUrl}
                                  alt={srv.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>{getInitials(srv.name)}</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="font-display font-semibold text-sm text-[var(--text-primary)] truncate">
                                {srv.name}
                              </h3>
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                {srv.category}
                              </p>
                            </div>
                          </div>

                          <p className="text-xs text-[var(--text-secondary)] line-clamp-2 flex-1">
                            {srv.description || 'Public community on EMBER.'}
                          </p>

                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                            <span className="text-[11px] font-mono text-[var(--text-muted)]">
                              {srv.memberCount || 0} members
                              {srv.onlineCount ? ` · ${srv.onlineCount} online` : ''}
                            </span>
                            {alreadyJoined ? (
                              <button
                                type="button"
                                onClick={() => onOpenServer(srv.id)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                              >
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>Open</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={joiningServerId === srv.id}
                                onClick={() => void handleJoinPublicServer(srv.id)}
                                className="px-3 py-1.5 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white text-xs font-medium"
                              >
                                {joiningServerId === srv.id ? 'Joining…' : 'Join'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : parties.length === 0 ? (
                <div className="py-16 text-center rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] space-y-2.5">
                  <Gamepad2 className="w-7 h-7 mx-auto text-[var(--text-muted)]" />
                  <p className="text-sm font-medium text-[var(--text-primary)]">No active gaming parties</p>
                  <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                    Start a party to team up with friends or server members and link straight to a voice room.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPartyModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--ember-accent)] text-white text-xs font-medium mt-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create party</span>
                  </button>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-4">
                  {parties.map((party) => {
                    const joined = party.memberIds.includes(currentUser.id);
                    const full = party.memberIds.length >= party.maxSize && !joined;
                    const voiceSnap = party.serverId ? serverDetails[party.serverId] : undefined;
                    const voiceCh =
                      voiceSnap && party.voiceChannelId
                        ? voiceSnap.channels.find((c) => c.id === party.voiceChannelId)
                        : undefined;
                    return (
                      <div
                        key={party.id}
                        className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-[var(--ember-accent-text)]">
                              {party.game} · {party.mode}
                            </p>
                            <h3 className="font-display font-semibold text-base text-[var(--text-primary)] truncate mt-0.5">
                              {party.title}
                            </h3>
                          </div>
                          <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">
                            {party.memberIds.length}/{party.maxSize}
                          </span>
                        </div>

                        {party.members && party.members.length > 0 && (
                          <div className="flex items-center gap-3 flex-wrap text-[11px] text-[var(--text-secondary)]">
                            {party.members.map((m) => (
                              <span key={m.id} className="inline-flex items-center gap-1.5">
                                <Avatar name={m.displayName} src={m.avatarUrl} size="xs" />
                                <span>{m.displayName}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                          {voiceCh && party.serverId ? (
                            <button
                              type="button"
                              onClick={() => onJoinVoice(party.serverId!, voiceCh.id, voiceCh.name)}
                              className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:underline min-w-0"
                            >
                              <Volume2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{voiceCh.name}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">
                              Host: {party.host?.displayName || 'Member'}
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={full}
                            onClick={() => void handleTogglePartyMembership(party)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 transition-colors ${
                              joined
                                ? 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-red-300 hover:bg-red-950/40'
                                : full
                                  ? 'bg-[var(--bg-active)] text-[var(--text-muted)] cursor-not-allowed'
                                  : 'bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white'
                            }`}
                          >
                            {joined ? 'Leave' : full ? 'Full' : 'Join party'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add Shortcut Modal */}
      <Modal
        open={shortcutModalOpen}
        onClose={() => setShortcutModalOpen(false)}
        title="Add personal shortcut"
        subtitle="Pin a fast link inside your Personal Space."
        widthClass="max-w-sm"
      >
        <form onSubmit={handleAddShortcut} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Label</label>
            <input
              type="text"
              required
              maxLength={32}
              value={shortcutLabel}
              onChange={(e) => setShortcutLabel(e.target.value)}
              placeholder="e.g. Squad Hub"
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Destination</label>
            <select
              value={shortcutTarget}
              onChange={(e) => setShortcutTarget(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            >
              <option value="hub">Community Hub</option>
              <option value="pulse">EMBER Pulse</option>
              {servers.map((s) => (
                <option key={s.id} value={s.id}>
                  Server: {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShortcutModalOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[var(--ember-accent)] text-white text-xs font-medium"
            >
              Save
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Party Modal */}
      <Modal
        open={partyModalOpen}
        onClose={() => setPartyModalOpen(false)}
        title="Create gaming party"
        subtitle="Gather a squad and optionally link a server voice room."
        widthClass="max-w-md"
      >
        <form onSubmit={handleCreateParty} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Game</label>
            <input
              type="text"
              required
              maxLength={60}
              value={partyGame}
              onChange={(e) => setPartyGame(e.target.value)}
              placeholder="e.g. Valorant, Elden Ring, Minecraft"
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Party title (optional)
            </label>
            <input
              type="text"
              maxLength={64}
              value={partyTitle}
              onChange={(e) => setPartyTitle(e.target.value)}
              placeholder="e.g. Chill Ranked Stack"
              className="w-full h-10 px-3.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Mode</label>
              <input
                type="text"
                maxLength={32}
                value={partyMode}
                onChange={(e) => setPartyMode(e.target.value)}
                placeholder="Ranked / Co-op"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Max players</label>
              <input
                type="number"
                min={2}
                max={20}
                value={partyMaxSize}
                onChange={(e) => setPartyMaxSize(Number(e.target.value) || 5)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] font-mono"
              />
            </div>
          </div>

          {servers.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Server (optional)
                </label>
                <select
                  value={partyServerId}
                  onChange={(e) => {
                    setPartyServerId(e.target.value);
                    setPartyVoiceId('');
                  }}
                  className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                >
                  <option value="">Friends / Public</option>
                  {servers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Voice room
                </label>
                <select
                  disabled={!partyServerId || selectedPartyServerVoices.length === 0}
                  value={partyVoiceId}
                  onChange={(e) => setPartyVoiceId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="">None</option>
                  {selectedPartyServerVoices.map((vc) => (
                    <option key={vc.id} value={vc.id}>
                      {vc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPartyModalOpen(false)}
              className="px-4 py-2 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={partyBusy || !partyGame.trim()}
              className="px-4 py-2 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white text-xs font-medium"
            >
              {partyBusy ? 'Creating…' : 'Launch party'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
