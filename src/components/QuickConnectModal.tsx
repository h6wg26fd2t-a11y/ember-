import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Compass,
  Gamepad2,
  Hash,
  Home,
  MessageSquare,
  Search,
  Users,
  Volume2,
  Megaphone,
  ArrowRight,
} from 'lucide-react';
import type {
  DirectConversation,
  Friendship,
  GamingParty,
  Server,
  ServerSnapshot,
  VoiceParticipant,
} from '../types/ember.ts';

interface QuickConnectItem {
  id: string;
  label: string;
  subtitle: string;
  group: string;
  icon: React.ReactNode;
  action: () => void;
}

interface QuickConnectModalProps {
  open: boolean;
  servers: Server[];
  serverDetails: Record<string, ServerSnapshot>;
  friendships: Friendship[];
  conversations: DirectConversation[];
  parties: GamingParty[];
  voiceStates: Record<string, VoiceParticipant[]>;
  currentUserId: string;
  onClose: () => void;
  onNavigateView: (view: 'personal' | 'pulse' | 'hub' | 'friends') => void;
  onOpenServer: (serverId: string) => void;
  onOpenChannel: (serverId: string, channelId: string) => void;
  onJoinVoice: (serverId: string, channelId: string, channelName: string) => void;
  onOpenDm: (dmId: string) => void;
  onOpenDmWithUser: (userId: string) => void;
}

export const QuickConnectModal: React.FC<QuickConnectModalProps> = ({
  open,
  servers,
  serverDetails,
  friendships,
  conversations,
  parties,
  voiceStates,
  currentUserId,
  onClose,
  onNavigateView,
  onOpenServer,
  onOpenChannel,
  onJoinVoice,
  onOpenDm,
  onOpenDmWithUser,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const allItems = useMemo<QuickConnectItem[]>(() => {
    const items: QuickConnectItem[] = [
      {
        id: 'nav-personal',
        label: 'Personal Space',
        subtitle: 'Favorite servers, game status, and shortcuts',
        group: 'Quick navigation',
        icon: <Home className="w-4 h-4 text-[var(--ember-accent-text)]" />,
        action: () => onNavigateView('personal'),
      },
      {
        id: 'nav-pulse',
        label: 'EMBER Pulse',
        subtitle: 'Live activity feed',
        group: 'Quick navigation',
        icon: <Activity className="w-4 h-4 text-[var(--ember-accent-text)]" />,
        action: () => onNavigateView('pulse'),
      },
      {
        id: 'nav-hub',
        label: 'Community Hub',
        subtitle: 'Discover public servers & gaming parties',
        group: 'Quick navigation',
        icon: <Compass className="w-4 h-4 text-[var(--ember-accent-text)]" />,
        action: () => onNavigateView('hub'),
      },
      {
        id: 'nav-friends',
        label: 'Friends',
        subtitle: 'Requests, online friends, and direct messages',
        group: 'Quick navigation',
        icon: <Users className="w-4 h-4 text-[var(--text-muted)]" />,
        action: () => onNavigateView('friends'),
      },
    ];

    for (const [channelId, parts] of Object.entries(voiceStates)) {
      if (!parts.length) continue;
      const sid = parts[0].serverId;
      const snap = serverDetails[sid];
      const ch = snap?.channels.find((c) => c.id === channelId);
      if (snap && ch) {
        items.push({
          id: `voice-live-${channelId}`,
          label: `Join ${ch.name}`,
          subtitle: `${snap.server.name} · ${parts.length} connected right now`,
          group: 'Live voice',
          icon: <Volume2 className="w-4 h-4 text-emerald-400" />,
          action: () => onJoinVoice(sid, ch.id, ch.name),
        });
      }
    }

    for (const party of parties) {
      const snap = party.serverId ? serverDetails[party.serverId] : undefined;
      const vc =
        snap && party.voiceChannelId
          ? snap.channels.find((c) => c.id === party.voiceChannelId)
          : undefined;
      items.push({
        id: `party-${party.id}`,
        label: `${party.title} (${party.game})`,
        subtitle: `${party.memberIds.length}/${party.maxSize} players · ${party.mode}`,
        group: 'Gaming parties',
        icon: <Gamepad2 className="w-4 h-4 text-[var(--ember-accent-text)]" />,
        action: () => {
          if (vc && party.serverId) onJoinVoice(party.serverId, vc.id, vc.name);
          else onNavigateView('hub');
        },
      });
    }

    for (const f of friendships) {
      if (f.status !== 'accepted' || !f.otherUser) continue;
      const u = f.otherUser;
      items.push({
        id: `friend-${u.id}`,
        label: u.displayName,
        subtitle: u.gameActivity?.title
          ? `Playing ${u.gameActivity.title}`
          : `@${u.username} · ${u.effectiveStatus}`,
        group: 'Friends',
        icon: <MessageSquare className="w-4 h-4 text-[var(--text-muted)]" />,
        action: () => onOpenDmWithUser(u.id),
      });
    }

    for (const srv of servers) {
      items.push({
        id: `srv-${srv.id}`,
        label: srv.name,
        subtitle: `${srv.memberCount || 0} members · ${srv.category}`,
        group: 'Servers',
        icon: <Compass className="w-4 h-4 text-[var(--text-muted)]" />,
        action: () => onOpenServer(srv.id),
      });

      const snap = serverDetails[srv.id];
      if (snap) {
        for (const ch of snap.channels) {
          items.push({
            id: `ch-${ch.id}`,
            label: ch.kind === 'voice' ? ch.name : `#${ch.name}`,
            subtitle: srv.name,
            group: 'Channels',
            icon:
              ch.kind === 'voice' ? (
                <Volume2 className="w-4 h-4 text-[var(--text-muted)]" />
              ) : ch.kind === 'announcement' ? (
                <Megaphone className="w-4 h-4 text-[var(--ember-accent-text)]" />
              ) : (
                <Hash className="w-4 h-4 text-[var(--text-muted)]" />
              ),
            action: () =>
              ch.kind === 'voice'
                ? onJoinVoice(srv.id, ch.id, ch.name)
                : onOpenChannel(srv.id, ch.id),
          });
        }
      }
    }

    for (const conv of conversations) {
      const other = conv.participants?.find((p) => p.id !== currentUserId);
      const title = conv.isGroup ? conv.name || 'Group conversation' : other?.displayName || 'Direct Message';
      items.push({
        id: `dm-${conv.id}`,
        label: title,
        subtitle: conv.lastMessagePreview || 'Direct conversation',
        group: 'Messages',
        icon: <MessageSquare className="w-4 h-4 text-[var(--text-muted)]" />,
        action: () => onOpenDm(conv.id),
      });
    }

    return items;
  }, [
    servers,
    serverDetails,
    friendships,
    conversations,
    parties,
    voiceStates,
    currentUserId,
    onNavigateView,
    onOpenServer,
    onOpenChannel,
    onJoinVoice,
    onOpenDm,
    onOpenDmWithUser,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 14);
    return allItems
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].action();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] sm:pt-[12vh] px-4 bg-black/72 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Connect"
        className="w-full max-w-lg rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] ember-shadow-modal overflow-hidden ember-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 h-12 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--ember-accent-text)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Jump to friends, voice rooms, parties, or servers…"
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto ember-scroll p-1.5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matching rooms, friends, or servers.
            </p>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => {
                  item.action();
                  onClose();
                }}
                className={`w-full px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 text-left transition-colors ${
                  idx === selectedIndex
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="shrink-0">{item.icon}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {item.group} · {item.subtitle}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
