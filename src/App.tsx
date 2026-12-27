import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Hash,
  Lock,
  Settings,
  Users,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Link2,
  LogOut,
  X,
  Crown,
  Pencil,
  Trash2,
  Compass,
  Volume2,
  Megaphone,
  Sparkles,
  Activity,
  Home,
  Search,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  PhoneOff,
  Flag,
  MonitorUp,
  MonitorOff,
  PanelLeftClose,
  PanelLeftOpen,
  Gamepad2,
} from 'lucide-react';
import { EmberLogo } from './components/EmberLogo.tsx';
import { Avatar } from './components/Avatar.tsx';
import { AuthView } from './components/AuthView.tsx';
import { ChatArea } from './components/ChatArea.tsx';
import { FriendsView } from './components/FriendsView.tsx';
import { ServerCreateJoinModal } from './components/ServerCreateJoinModal.tsx';
import { ChannelModal } from './components/ChannelModal.tsx';
import { ServerSettingsModal } from './components/ServerSettingsModal.tsx';
import { UserSettingsModal } from './components/UserSettingsModal.tsx';
import { UserProfileCardModal } from './components/UserProfileCardModal.tsx';
import { VoiceStage } from './components/VoiceStage.tsx';
import { PulseHubView } from './components/PulseHubView.tsx';
import { QuickConnectModal } from './components/QuickConnectModal.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstall.tsx';
import {
  GroupConversationModal,
  NotificationsModal,
} from './components/NotificationsModal.tsx';
import { api, getMemoryToken, setMemoryToken } from './lib/api.ts';
import { useVoiceRoom } from './lib/useVoiceRoom.ts';
import {
  canSendInChannel,
  computeMemberPermissions,
  formatPlaytime,
  getInitials,
  getMemberHighestRole,
} from './lib/permissions.ts';
import type {
  AuthUser,
  Channel,
  DirectConversation,
  Friendship,
  GamingParty,
  Message,
  NotificationCategory,
  NotificationItem,
  PublicUser,
  PulseItem,
  Server,
  ServerSnapshot,
  TypingEvent,
  VoiceParticipant,
} from './types/ember.ts';

type ActiveView =
  | { type: 'personal' }
  | { type: 'pulse' }
  | { type: 'hub' }
  | { type: 'friends' }
  | { type: 'dm'; dmId: string }
  | { type: 'channel'; serverId: string; channelId: string }
  | { type: 'voice'; serverId: string; channelId: string };

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [servers, setServers] = useState<Server[]>([]);
  const [serverDetails, setServerDetails] = useState<Record<string, ServerSnapshot>>({});
  const [conversations, setConversations] = useState<DirectConversation[]>([]);
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const [voiceStates, setVoiceStates] = useState<Record<string, VoiceParticipant[]>>({});
  const [parties, setParties] = useState<GamingParty[]>([]);
  const [pulse, setPulse] = useState<PulseItem[]>([]);
  const [voiceToast, setVoiceToast] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>({ type: 'friends' });
  const [selectedRailServerId, setSelectedRailServerId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [typingMap, setTypingMap] = useState<Record<string, TypingEvent[]>>({});

  // UI chrome & modals
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [memberSidebarOpen, setMemberSidebarOpen] = useState(true);
  const [preferredMuted, setPreferredMuted] = useState(false);
  const [preferredDeafened, setPreferredDeafened] = useState(false);
  const [, setPlaytimeTick] = useState(0);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [serverCreateModal, setServerCreateModal] = useState<{ open: boolean; tab: 'create' | 'join' }>({
    open: false,
    tab: 'create',
  });
  const [channelModal, setChannelModal] = useState<{
    open: boolean;
    mode: 'channel' | 'category' | 'smart';
    categoryId?: string | null;
    editChannel?: Channel | null;
  }>({ open: false, mode: 'channel' });
  const [serverSettingsModal, setServerSettingsModal] = useState<{
    open: boolean;
    tab: 'overview' | 'invites' | 'roles' | 'members' | 'reports';
  }>({ open: false, tab: 'overview' });
  const [userSettingsOpen, setUserSettingsOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [quickConnectOpen, setQuickConnectOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [profileCardUser, setProfileCardUser] = useState<PublicUser | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeViewRef = useRef<ActiveView>(activeView);
  activeViewRef.current = activeView;
  const typingTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const voice = useVoiceRoom(wsRef, user?.id);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // Sync theme and reduced motion classes on <html>
  useEffect(() => {
    const theme = user?.settings.appearance.theme || 'dark';
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.classList.toggle(
      'reduced-motion',
      Boolean(user?.settings.appearance.reducedMotion)
    );
  }, [user?.settings.appearance.theme, user?.settings.appearance.reducedMotion]);

  // Refresh elapsed game playtime labels once per minute
  useEffect(() => {
    const id = setInterval(() => setPlaytimeTick((n) => n + 1), 60000);
    return () => clearInterval(id);
  }, []);

  // Global Cmd/Ctrl+K shortcut for Quick Connect
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickConnectOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  const applyBootstrap = useCallback((data: Awaited<ReturnType<typeof api.bootstrap>>) => {
    setUser(data.user);
    setServers(data.servers);
    setServerDetails(data.serverDetails);
    setConversations(data.conversations);
    setFriendships(data.friendships);
    setNotifications(data.notifications);
    setUnreadMap(data.unreadMap);
    setVoiceStates(data.voiceStates || {});
    setParties(data.parties || []);
    setPulse(data.pulse || []);
  }, []);

  // Initial session check
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await api.me();
        if (cancelled) return;
        const boot = await api.bootstrap();
        if (cancelled) return;
        applyBootstrap(boot);
      } catch {
        setMemoryToken(null);
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyBootstrap]);

  const refreshFriends = useCallback(async () => {
    try {
      const res = await api.getFriends();
      setFriendships(res.friendships);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await api.getConversations();
      setConversations(res.conversations);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshPulse = useCallback(async () => {
    try {
      const res = await api.getPulse();
      setPulse(res.pulse);
    } catch {
      // ignore transient error
    }
  }, []);

  // WebSocket live sync
  useEffect(() => {
    if (!user) return;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        const token = getMemoryToken();
        if (token) {
          ws.send(JSON.stringify({ event: 'auth', payload: { token } }));
        }
      };

      ws.onmessage = (evt) => {
        try {
          const { event, payload } = JSON.parse(String(evt.data)) as {
            event: string;
            payload: Record<string, unknown>;
          };

          if (event === 'message:created') {
            const msg = payload as unknown as Message;
            const current = activeViewRef.current;
            const matchesCurrent =
              (current.type === 'channel' && msg.scopeType === 'channel' && current.channelId === msg.scopeId) ||
              (current.type === 'dm' && msg.scopeType === 'dm' && current.dmId === msg.scopeId);

            if (matchesCurrent) {
              setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
              if (msg.authorId !== user.id) {
                void api.markRead(msg.scopeId).catch(() => undefined);
              }
            } else if (msg.authorId !== user.id) {
              setUnreadMap((prev) => ({
                ...prev,
                [msg.scopeId]: (prev[msg.scopeId] || 0) + 1,
              }));
            }

            if (msg.scopeType === 'dm') {
              setConversations((prev) =>
                prev
                  .map((c) =>
                    c.id === msg.scopeId
                      ? {
                          ...c,
                          lastMessageAt: msg.createdAt,
                          lastMessagePreview: msg.content || 'Sent an attachment',
                        }
                      : c
                  )
                  .sort((a, b) => {
                    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
                    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
                    return tb - ta;
                  })
              );
            }
          }

          if (event === 'message:updated') {
            const msg = payload as unknown as Message;
            setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)));
          }

          if (event === 'message:deleted') {
            const { id } = payload as { id: string };
            setMessages((prev) => prev.filter((m) => m.id !== id));
          }

          if (event === 'reaction:updated') {
            const { messageId, reactions } = payload as {
              messageId: string;
              reactions: Message['reactions'];
            };
            setMessages((prev) =>
              prev.map((m) => (m.id === messageId ? { ...m, reactions } : m))
            );
          }

          if (event === 'typing') {
            const t = payload as unknown as TypingEvent;
            const key = `${t.scopeId}:${t.userId}`;
            if (typingTimeoutsRef.current[key]) clearTimeout(typingTimeoutsRef.current[key]);

            setTypingMap((prev) => {
              const list = (prev[t.scopeId] || []).filter((item) => item.userId !== t.userId);
              return {
                ...prev,
                [t.scopeId]: t.active ? [...list, t] : list,
              };
            });

            if (t.active) {
              typingTimeoutsRef.current[key] = setTimeout(() => {
                setTypingMap((prev) => ({
                  ...prev,
                  [t.scopeId]: (prev[t.scopeId] || []).filter((item) => item.userId !== t.userId),
                }));
              }, 3500);
            }
          }

          if (event === 'presence:update') {
            const { userId, status, effectiveStatus, customStatus, gameActivity } = payload as {
              userId: string;
              status: PublicUser['status'];
              effectiveStatus: PublicUser['effectiveStatus'];
              customStatus: string;
              gameActivity?: PublicUser['gameActivity'];
            };
            const applyPatch = (u: PublicUser): PublicUser => ({
              ...u,
              status,
              effectiveStatus,
              customStatus,
              ...(gameActivity !== undefined ? { gameActivity } : {}),
            });
            setServerDetails((prev) => {
              const next = { ...prev };
              for (const sid of Object.keys(next)) {
                next[sid] = {
                  ...next[sid],
                  members: next[sid].members.map((m) =>
                    m.userId === userId && m.user
                      ? { ...m, user: applyPatch(m.user) }
                      : m
                  ),
                };
              }
              return next;
            });
            setFriendships((prev) =>
              prev.map((f) =>
                f.otherUser?.id === userId
                  ? { ...f, otherUser: applyPatch(f.otherUser) }
                  : f
              )
            );
            setConversations((prev) =>
              prev.map((c) => ({
                ...c,
                participants: c.participants?.map((p) =>
                  p.id === userId ? applyPatch(p) : p
                ),
              }))
            );
          }

          if (event === 'user:updated') {
            const updated = payload as unknown as PublicUser;
            setServerDetails((prev) => {
              const next = { ...prev };
              for (const sid of Object.keys(next)) {
                next[sid] = {
                  ...next[sid],
                  members: next[sid].members.map((m) =>
                    m.userId === updated.id ? { ...m, user: { ...updated } } : m
                  ),
                };
              }
              return next;
            });
            setFriendships((prev) =>
              prev.map((f) => (f.otherUser?.id === updated.id ? { ...f, otherUser: updated } : f))
            );
            setConversations((prev) =>
              prev.map((c) => ({
                ...c,
                participants: c.participants?.map((p) => (p.id === updated.id ? updated : p)),
              }))
            );
          }

          if (event === 'server:sync') {
            const snap = payload as unknown as ServerSnapshot;
            setServerDetails((prev) => ({ ...prev, [snap.server.id]: snap }));
            setServers((prev) => {
              const exists = prev.some((s) => s.id === snap.server.id);
              return exists
                ? prev.map((s) => (s.id === snap.server.id ? snap.server : s))
                : [...prev, snap.server];
            });
          }

          if (event === 'server:deleted') {
            const { serverId } = payload as { serverId: string };
            setServers((prev) => prev.filter((s) => s.id !== serverId));
            setServerDetails((prev) => {
              const next = { ...prev };
              delete next[serverId];
              return next;
            });
            setSelectedRailServerId((cur) => (cur === serverId ? null : cur));
            setActiveView((cur) =>
              cur.type === 'channel' && cur.serverId === serverId ? { type: 'friends' } : cur
            );
          }

          if (event === 'conversation:sync') {
            const conv = payload as unknown as DirectConversation;
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === conv.id);
              return exists ? prev.map((c) => (c.id === conv.id ? conv : c)) : [conv, ...prev];
            });
          }

          if (event === 'friendship:sync') {
            void refreshFriends();
            void refreshConversations();
          }

          if (event === 'notification:created') {
            const notif = payload as unknown as NotificationItem;
            setNotifications((prev) => [notif, ...prev].slice(0, 60));
          }

          if (event === 'voice:sync') {
            const { channelId, participants } = payload as {
              channelId: string;
              participants: VoiceParticipant[];
            };
            setVoiceStates((prev) => {
              const prevList = prev[channelId] || [];
              const nextIds = new Set(participants.map((p) => p.userId));
              for (const old of prevList) {
                if (!nextIds.has(old.userId)) {
                  voiceRef.current.cleanupPeer(old.userId);
                }
              }
              return { ...prev, [channelId]: participants };
            });
          }

          if (event === 'voice:peers') {
            const { channelId, peers } = payload as {
              channelId: string;
              peers: VoiceParticipant[];
            };
            void voiceRef.current.handlePeersList(channelId, peers);
          }

          if (event === 'voice:signal') {
            const { channelId, fromUserId, signal } = payload as {
              channelId: string;
              fromUserId: string;
              signal: { type: 'offer' | 'answer' | 'candidate'; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
            };
            void voiceRef.current.handleSignal(channelId, fromUserId, signal);
          }

          if (event === 'voice:error') {
            const { error, code } = payload as { error: string; code?: string };
            if (code === 'share_screen_forbidden') {
              voiceRef.current.stopScreenShare();
            }
            setVoiceToast(error || 'Voice connection error.');
            setTimeout(() => setVoiceToast(null), 4000);
          }

          if (event === 'pulse:created') {
            const item = payload as unknown as PulseItem;
            setPulse((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 50));
          }

          if (event === 'party:sync') {
            const party = payload as unknown as GamingParty;
            setParties((prev) => {
              if (party.status === 'closed') return prev.filter((p) => p.id !== party.id);
              const exists = prev.some((p) => p.id === party.id);
              return exists ? prev.map((p) => (p.id === party.id ? party : p)) : [party, ...prev];
            });
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = (ev) => {
        if (closed) return;
        if (ev.code === 4001) {
          closed = true;
          setMemoryToken(null);
          voiceRef.current.leaveRoom();
          setUser(null);
          return;
        }
        const delay = Math.min(1000 * 2 ** attempt, 10000);
        attempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user?.id, refreshFriends, refreshConversations]);

  // Load messages when active view changes
  useEffect(() => {
    if (!user) return;
    if (activeView.type !== 'channel' && activeView.type !== 'dm') {
      setMessages([]);
      return;
    }
    const scopeType = activeView.type === 'channel' ? 'channel' : 'dm';
    const scopeId = activeView.type === 'channel' ? activeView.channelId : activeView.dmId;

    let cancelled = false;
    setMessagesLoading(true);
    api
      .getMessages(scopeType, scopeId)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        setUnreadMap((prev) => ({ ...prev, [scopeId]: 0 }));
        void api.markRead(scopeId).catch(() => undefined);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, activeView]);

  const sendTypingEvent = useCallback(
    (active: boolean) => {
      if (activeView.type !== 'channel' && activeView.type !== 'dm') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          event: 'typing',
          payload: {
            scopeType: activeView.type === 'channel' ? 'channel' : 'dm',
            scopeId: activeView.type === 'channel' ? activeView.channelId : activeView.dmId,
            active,
          },
        })
      );
    },
    [activeView]
  );

  const handleAuthenticated = async (authUser: AuthUser, token: string) => {
    setMemoryToken(token);
    setUser(authUser);
    const boot = await api.bootstrap();
    applyBootstrap(boot);
    setSelectedRailServerId(null);
    setActiveView({ type: 'friends' });
  };

  const handleLogout = async () => {
    voice.leaveRoom();
    try {
      await api.logout();
    } catch {
      // continue local cleanup
    }
    wsRef.current?.close();
    setMemoryToken(null);
    setUser(null);
    setServers([]);
    setServerDetails({});
    setConversations([]);
    setFriendships([]);
    setNotifications([]);
    setVoiceStates({});
    setParties([]);
    setPulse([]);
    setActiveView({ type: 'friends' });
    setSelectedRailServerId(null);
    setUserSettingsOpen(false);
  };

  const openServer = (serverId: string) => {
    setSelectedRailServerId(serverId);
    setServerMenuOpen(false);
    const snap = serverDetails[serverId];
    const firstChannel =
      snap?.channels.find((c) => c.kind !== 'voice') || snap?.channels[0];
    if (firstChannel) {
      setActiveView(
        firstChannel.kind === 'voice'
          ? { type: 'voice', serverId, channelId: firstChannel.id }
          : { type: 'channel', serverId, channelId: firstChannel.id }
      );
    }
    setMobileNavOpen(false);
  };

  const openChannel = (serverId: string, channelId: string) => {
    const snap = serverDetails[serverId];
    const ch = snap?.channels.find((c) => c.id === channelId);
    setSelectedRailServerId(serverId);
    setActiveView(
      ch?.kind === 'voice'
        ? { type: 'voice', serverId, channelId }
        : { type: 'channel', serverId, channelId }
    );
    setMobileNavOpen(false);
  };

  const joinVoiceChannel = (serverId: string, channelId: string, channelName: string) => {
    setSelectedRailServerId(serverId);
    setActiveView({ type: 'voice', serverId, channelId });
    setMobileNavOpen(false);
    void voice.joinRoom(serverId, channelId, channelName, {
      muted: preferredMuted,
      deafened: preferredDeafened,
    });
  };

  const handleServerReady = (snap: ServerSnapshot) => {
    setServerDetails((prev) => ({ ...prev, [snap.server.id]: snap }));
    setServers((prev) =>
      prev.some((s) => s.id === snap.server.id)
        ? prev.map((s) => (s.id === snap.server.id ? snap.server : s))
        : [...prev, snap.server]
    );
    setSelectedRailServerId(snap.server.id);
    const firstChannel = snap.channels.find((c) => c.kind !== 'voice') || snap.channels[0];
    if (firstChannel) {
      setActiveView(
        firstChannel.kind === 'voice'
          ? { type: 'voice', serverId: snap.server.id, channelId: firstChannel.id }
          : { type: 'channel', serverId: snap.server.id, channelId: firstChannel.id }
      );
    }
  };

  const handleOpenDmWithUser = async (userId: string) => {
    try {
      const res = await api.createConversation({ participantIds: [userId] });
      setConversations((prev) =>
        prev.some((c) => c.id === res.conversation.id) ? prev : [res.conversation, ...prev]
      );
      setSelectedRailServerId(null);
      setActiveView({ type: 'dm', dmId: res.conversation.id });
      setMobileNavOpen(false);
    } catch {
      // handled cleanly
    }
  };

  const activeSnapshot = selectedRailServerId ? serverDetails[selectedRailServerId] : null;
  const activeChannel =
    activeView.type === 'channel' || activeView.type === 'voice'
      ? serverDetails[activeView.serverId]?.channels.find((c) => c.id === activeView.channelId) || null
      : null;
  const activeDm =
    activeView.type === 'dm' ? conversations.find((c) => c.id === activeView.dmId) || null : null;

  const activeServerPerms = useMemo(() => {
    if (!user || !activeSnapshot) return null;
    const member = activeSnapshot.members.find((m) => m.userId === user.id);
    return computeMemberPermissions(user.id, activeSnapshot.server, activeSnapshot.roles, member);
  }, [user, activeSnapshot]);

  const unreadNotificationsCount = notifications.filter((n) => !n.read).length;
  const pendingRequestsCount = friendships.filter(
    (f) => f.status === 'pending' && f.recipientId === user?.id
  ).length;

  const getServerUnread = (serverId: string) => {
    const snap = serverDetails[serverId];
    if (!snap) return 0;
    return snap.channels.reduce((sum, ch) => sum + (unreadMap[ch.id] || 0), 0);
  };

  const getDmTitle = (conv: DirectConversation) => {
    if (conv.isGroup) return conv.name || 'Group conversation';
    const other = conv.participants?.find((p) => p.id !== user?.id);
    return other?.displayName || 'Direct Message';
  };

  const getDmAvatar = (conv: DirectConversation) => {
    if (conv.isGroup) return { name: conv.name || 'Group', src: conv.iconUrl, status: undefined };
    const other = conv.participants?.find((p) => p.id !== user?.id);
    return {
      name: other?.displayName || 'DM',
      src: other?.avatarUrl,
      status: other?.effectiveStatus,
    };
  };

  const handleOpenProfileById = (userId: string) => {
    if (user && userId === user.id) {
      setProfileCardUser(user);
      return;
    }
    if (activeSnapshot) {
      const m = activeSnapshot.members.find((item) => item.userId === userId);
      if (m?.user) {
        setProfileCardUser(m.user);
        return;
      }
    }
    const f = friendships.find((item) => item.otherUser?.id === userId);
    if (f?.otherUser) {
      setProfileCardUser(f.otherUser);
      return;
    }
    for (const c of conversations) {
      const p = c.participants?.find((item) => item.id === userId);
      if (p) {
        setProfileCardUser(p);
        return;
      }
    }
  };

  const effectiveMuted = voice.session ? voice.session.muted : preferredMuted;
  const effectiveDeafened = voice.session ? voice.session.deafened : preferredDeafened;

  const handleDockMuteToggle = () => {
    if (voice.session) {
      voice.toggleMute();
    } else {
      setPreferredMuted((m) => !m);
    }
  };

  const handleDockDeafenToggle = () => {
    if (voice.session) {
      voice.toggleDeafen();
    } else {
      setPreferredDeafened((d) => {
        const next = !d;
        if (next) setPreferredMuted(true);
        return next;
      });
    }
  };

  if (booting) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center bg-[var(--bg-rail)] gap-5 px-6">
        <EmberLogo size={38} showWordmark />
        <div className="w-36 h-[2px] rounded-full bg-[var(--border-subtle)] overflow-hidden">
          <div className="w-1/2 h-full rounded-full bg-[var(--ember-accent)] ember-loader-bar" />
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={(u, t) => void handleAuthenticated(u, t)} />;
  }

  // Shared channel row renderer (uncategorized + categorized)
  const renderChannelItem = (snap: ServerSnapshot, ch: Channel) => {
    const active =
      (activeView.type === 'channel' || activeView.type === 'voice') &&
      activeView.channelId === ch.id;
    const unread = ch.kind === 'voice' ? 0 : unreadMap[ch.id] || 0;
    const voiceParticipants = ch.kind === 'voice' ? voiceStates[ch.id] || [] : [];
    return (
      <div key={ch.id} className="space-y-0.5">
        <div className="group flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setActiveView(
                ch.kind === 'voice'
                  ? { type: 'voice', serverId: snap.server.id, channelId: ch.id }
                  : { type: 'channel', serverId: snap.server.id, channelId: ch.id }
              );
              setMobileNavOpen(false);
            }}
            className={`relative flex-1 min-w-0 px-2.5 py-2 lg:py-1.5 rounded-md flex items-center justify-between gap-2 text-[13.5px] transition-colors ${
              active
                ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                : unread > 0
                  ? 'text-[var(--text-primary)] font-medium hover:bg-[var(--bg-hover)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {ch.kind === 'voice' ? (
                <Volume2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    voice.session?.channelId === ch.id || voiceParticipants.length > 0
                      ? 'text-emerald-400'
                      : 'text-[var(--text-muted)]'
                  }`}
                />
              ) : ch.kind === 'announcement' ? (
                <Megaphone className="w-3.5 h-3.5 text-[var(--ember-accent-text)] shrink-0" />
              ) : ch.isPrivate ? (
                <Lock className="w-3.5 h-3.5 text-[var(--ember-accent-text)] shrink-0" />
              ) : (
                <Hash className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--ember-accent-text)]' : 'text-[var(--text-muted)]'}`} />
              )}
              <span className="truncate">{ch.name}</span>
            </span>
            {unread > 0 && !active && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--ember-accent)] text-white shrink-0">
                {unread}
              </span>
            )}
            {ch.kind === 'voice' && voiceParticipants.length > 0 && (
              <span className="text-[10px] font-mono text-emerald-400 shrink-0">
                {voiceParticipants.length}
              </span>
            )}
          </button>

          {activeServerPerms?.manageChannels && (
            <div className="hidden group-hover:flex items-center shrink-0 pr-0.5">
              <button
                type="button"
                title="Edit channel"
                onClick={() =>
                  setChannelModal({ open: true, mode: 'channel', editChannel: ch })
                }
                className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Delete channel"
                onClick={() => void api.deleteChannel(snap.server.id, ch.id)}
                className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-red-400 hover:bg-red-950/40"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {voiceParticipants.length > 0 && (
          <div className="pl-7 pr-2 space-y-0.5 pb-1">
            {voiceParticipants.map((p) => (
              <button
                key={p.userId}
                type="button"
                onClick={() => p.user && setProfileCardUser(p.user)}
                className="w-full flex items-center justify-between gap-2 py-0.5 px-1 -mx-1 rounded hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] text-left transition-colors"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Avatar
                    name={p.user?.displayName || 'Member'}
                    src={p.user?.avatarUrl}
                    size="xs"
                  />
                  <span
                    className={`truncate ${
                      p.speaking && !p.muted ? 'text-emerald-400 font-medium' : ''
                    }`}
                  >
                    {p.user?.displayName || 'Member'}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0 text-[var(--text-muted)]">
                  {p.muted && <MicOff className="w-3 h-3 text-red-400" />}
                  {p.deafened && <HeadphoneOff className="w-3 h-3 text-red-400" />}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Shared sidebar content for desktop and mobile drawer
  const renderSidebarRailAndNav = (forceShowChannelSidebar = false) => (
    <div className="flex h-full shrink-0">
      {/* 1. Far-left server navigation rail */}
      <nav
        aria-label="Servers"
        className="w-[68px] h-full shrink-0 bg-[var(--bg-rail)] border-r border-[var(--border-subtle)] flex flex-col items-center py-3 gap-2 overflow-y-auto no-scrollbar pt-safe pb-safe"
      >
        {/* Home / Direct Messages button */}
        <div className="relative flex items-center justify-center w-full shrink-0 group">
          <span
            className={`absolute left-0 w-[3px] rounded-r-full bg-[var(--ember-accent)] transition-all duration-150 ${
              selectedRailServerId === null && activeView.type !== 'hub'
                ? 'h-7 opacity-100'
                : 'h-0 opacity-0 group-hover:h-4 group-hover:opacity-75'
            }`}
          />
          <button
            type="button"
            onClick={() => {
              setSelectedRailServerId(null);
              setActiveView({ type: 'friends' });
              setMobileNavOpen(false);
            }}
            title="Direct messages & Friends"
            className={`relative w-11 h-11 flex items-center justify-center transition-all duration-150 shrink-0 border ${
              selectedRailServerId === null && activeView.type !== 'hub'
                ? 'rounded-2xl bg-[#181012] border-[var(--ember-accent)]/70'
                : 'rounded-2xl bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--ember-accent)]/60 hover:bg-[#181012]'
            }`}
          >
            <EmberLogo size={23} />
            {pendingRequestsCount > 0 && (
              <span className="absolute -bottom-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--ember-accent)] text-[10px] font-mono font-semibold text-white flex items-center justify-center border-2 border-[var(--bg-rail)]">
                {pendingRequestsCount}
              </span>
            )}
          </button>
        </div>

        <div className="w-7 h-px bg-[var(--border-subtle)] my-0.5 shrink-0" />

        {/* Server Icons */}
        {servers.map((srv) => {
          const isSelected = selectedRailServerId === srv.id;
          const unread = getServerUnread(srv.id);
          return (
            <div key={srv.id} className="relative flex items-center justify-center w-full shrink-0 group">
              <span
                className={`absolute left-0 w-[3px] rounded-r-full transition-all duration-150 ${
                  isSelected
                    ? 'h-7 bg-[var(--ember-accent)] opacity-100'
                    : unread > 0
                      ? 'h-2 bg-[var(--text-primary)] opacity-90 group-hover:h-4 group-hover:bg-[var(--ember-accent)]'
                      : 'h-0 bg-[var(--ember-accent)] opacity-0 group-hover:h-4 group-hover:opacity-75'
                }`}
              />
              <button
                type="button"
                onClick={() => openServer(srv.id)}
                title={srv.name}
                className="relative w-11 h-11 flex items-center justify-center shrink-0"
              >
                <div
                  className={`w-full h-full overflow-hidden flex items-center justify-center font-display font-semibold text-[13px] border transition-all duration-150 ${
                    isSelected
                      ? 'rounded-2xl border-[var(--ember-accent)] bg-[#1f1314] text-white'
                      : 'rounded-full group-hover:rounded-2xl border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] group-hover:border-[var(--ember-accent)]/60'
                  }`}
                >
                  {srv.iconUrl ? (
                    <img src={srv.iconUrl} alt={srv.name} className="w-full h-full object-cover" />
                  ) : (
                    <span>{getInitials(srv.name)}</span>
                  )}
                </div>
                {unread > 0 && !isSelected && (
                  <span className="absolute -bottom-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--ember-accent)] text-[10px] font-mono font-semibold text-white flex items-center justify-center border-2 border-[var(--bg-rail)]">
                    {unread > 99 ? '99' : unread}
                  </span>
                )}
              </button>
            </div>
          );
        })}

        {/* Add Server */}
        <button
          type="button"
          onClick={() => setServerCreateModal({ open: true, tab: 'create' })}
          title="Add a server"
          className="w-11 h-11 rounded-full hover:rounded-2xl bg-[var(--bg-elevated)] hover:bg-[var(--ember-accent)] text-[var(--ember-accent-text)] hover:text-white border border-dashed border-[var(--border-strong)] hover:border-transparent flex items-center justify-center transition-all duration-150 shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>

        {/* Discover / Community Hub */}
        <div className="relative flex items-center justify-center w-full shrink-0 group">
          <span
            className={`absolute left-0 w-[3px] rounded-r-full bg-[var(--ember-accent)] transition-all duration-150 ${
              selectedRailServerId === null && activeView.type === 'hub'
                ? 'h-7 opacity-100'
                : 'h-0 opacity-0 group-hover:h-4 group-hover:opacity-75'
            }`}
          />
          <button
            type="button"
            onClick={() => {
              setSelectedRailServerId(null);
              setActiveView({ type: 'hub' });
              setMobileNavOpen(false);
            }}
            title="Discover servers & parties"
            className={`w-11 h-11 rounded-full hover:rounded-2xl flex items-center justify-center transition-all duration-150 shrink-0 border ${
              selectedRailServerId === null && activeView.type === 'hub'
                ? 'rounded-2xl bg-[var(--ember-accent-soft)] border-[var(--ember-accent)]/70 text-[var(--ember-accent-text)]'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Compass className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div className="flex-1" />

        <PWAInstallButton compact />

        <button
          type="button"
          onClick={() => setLeftSidebarOpen((v) => !v)}
          title={leftSidebarOpen ? 'Collapse channels sidebar' : 'Expand channels sidebar'}
          aria-label={leftSidebarOpen ? 'Collapse channels sidebar' : 'Expand channels sidebar'}
          className="hidden lg:flex w-10 h-10 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-active)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] items-center justify-center transition-colors shrink-0"
        >
          {leftSidebarOpen ? (
            <PanelLeftClose className="w-4 h-4" />
          ) : (
            <PanelLeftOpen className="w-4 h-4" />
          )}
        </button>
      </nav>

      {/* 2. Channel / DM Sidebar */}
      {(forceShowChannelSidebar || leftSidebarOpen) && (
      <aside className="w-[244px] max-w-[calc(100vw-116px)] lg:max-w-none h-full shrink-0 bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] flex flex-col pt-safe">
        {selectedRailServerId && activeSnapshot ? (
          <>
            {/* Server Header (48px aligned with chat & right panel) */}
            <div className="relative h-12 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => setServerMenuOpen((v) => !v)}
                className="flex items-center justify-between gap-2 w-full py-1 px-1.5 -mx-1.5 rounded-md hover:bg-[var(--bg-hover)] transition-colors min-w-0"
              >
                <span className="font-display font-semibold text-[15px] text-[var(--text-primary)] truncate">
                  {activeSnapshot.server.name}
                </span>
                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </button>

              {serverMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setServerMenuOpen(false)} />
                  <div className="absolute left-2.5 right-2.5 top-12 z-40 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] ember-shadow-popover ember-scale-in">
                    {(activeServerPerms?.createInvites || activeServerPerms?.manageServer) && (
                      <button
                        type="button"
                        onClick={() => {
                          setServerMenuOpen(false);
                          setServerSettingsModal({ open: true, tab: 'invites' });
                        }}
                        className="w-full px-3 py-2 text-xs text-left text-[var(--ember-accent-text)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Invite people</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setServerMenuOpen(false);
                        setServerSettingsModal({ open: true, tab: 'overview' });
                      }}
                      className="w-full px-3 py-2 text-xs text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                    >
                      <Settings className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>Server settings</span>
                    </button>
                    {activeServerPerms?.manageChannels && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setServerMenuOpen(false);
                            setChannelModal({ open: true, mode: 'smart' });
                          }}
                          className="w-full px-3 py-2 text-xs text-left text-[var(--ember-accent-text)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Launch Smart Room</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setServerMenuOpen(false);
                            setChannelModal({ open: true, mode: 'channel' });
                          }}
                          className="w-full px-3 py-2 text-xs text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                        >
                          <Plus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          <span>Create channel</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setServerMenuOpen(false);
                            setChannelModal({ open: true, mode: 'category' });
                          }}
                          className="w-full px-3 py-2 text-xs text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                        >
                          <FolderPlus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          <span>Create category</span>
                        </button>
                      </>
                    )}
                    {(activeServerPerms?.manageModeration || activeSnapshot.server.ownerId === user.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setServerMenuOpen(false);
                          setServerSettingsModal({ open: true, tab: 'reports' });
                        }}
                        className="w-full px-3 py-2 text-xs text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-2.5"
                      >
                        <Flag className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>Moderation queue</span>
                      </button>
                    )}
                    {activeSnapshot.server.ownerId !== user.id && (
                      <button
                        type="button"
                        onClick={async () => {
                          setServerMenuOpen(false);
                          await api.leaveServer(activeSnapshot.server.id);
                        }}
                        className="w-full px-3 py-2 text-xs text-left text-red-400 hover:bg-red-950/40 flex items-center gap-2.5 border-t border-[var(--border-subtle)] mt-1 pt-2"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Leave server</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Categories & Channels */}
            <div className="flex-1 overflow-y-auto ember-scroll px-2 py-3 space-y-4">
              {/* Uncategorized channels */}
              {activeSnapshot.channels
                .filter((c) => !c.categoryId)
                .length > 0 && (
                <div className="space-y-0.5">
                  {activeSnapshot.channels
                    .filter((c) => !c.categoryId)
                    .map((ch) => renderChannelItem(activeSnapshot, ch))}
                </div>
              )}

              {activeSnapshot.categories.map((cat) => {
                const collapsed = Boolean(collapsedCats[cat.id]);
                const catChannels = activeSnapshot.channels.filter((c) => c.categoryId === cat.id);
                return (
                  <div key={cat.id} className="space-y-0.5">
                    <div className="flex items-center justify-between px-1.5 py-1 group">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                        }
                        className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] hover:text-[var(--text-secondary)] min-w-0"
                      >
                        {collapsed ? (
                          <ChevronRight className="w-3 h-3 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">{cat.name}</span>
                      </button>
                      {activeServerPerms?.manageChannels && (
                        <button
                          type="button"
                          onClick={() =>
                            setChannelModal({ open: true, mode: 'channel', categoryId: cat.id })
                          }
                          title={`Add channel to ${cat.name}`}
                          className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {!collapsed &&
                      catChannels.map((ch) => renderChannelItem(activeSnapshot, ch))}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <>
            {/* Home / Friends & Direct Messages Top Search (48px aligned) */}
            <div className="h-12 px-2.5 border-b border-[var(--border-subtle)] flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setQuickConnectOpen(true)}
                className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-rail)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Quick search</span>
                </span>
                <kbd className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[var(--text-muted)] shrink-0">
                  ⌘K
                </kbd>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto ember-scroll px-2 py-2.5 space-y-3">
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveView({ type: 'friends' });
                    setMobileNavOpen(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-md flex items-center justify-between text-[13.5px] transition-colors ${
                    activeView.type === 'friends'
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Users className={`w-4 h-4 ${activeView.type === 'friends' ? 'text-[var(--ember-accent-text)]' : ''}`} />
                    <span>Friends</span>
                  </span>
                  {pendingRequestsCount > 0 && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--ember-accent)] text-white">
                      {pendingRequestsCount}
                    </span>
                  )}
                </button>

                {(
                  [
                    { id: 'pulse', label: 'EMBER Pulse', icon: Activity },
                    { id: 'personal', label: 'Personal Space', icon: Home },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = activeView.type === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveView({ type: item.id });
                        setMobileNavOpen(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-md flex items-center gap-2.5 text-[13.5px] transition-colors ${
                        active
                          ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className={`w-4 h-4 ${active ? 'text-[var(--ember-accent-text)]' : ''}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between px-2 py-1 mb-1">
                  <span className="text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
                    Direct messages
                  </span>
                  <button
                    type="button"
                    onClick={() => setGroupModalOpen(true)}
                    title="New group conversation"
                    className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {conversations.length === 0 ? (
                  <p className="px-2.5 py-2 text-xs text-[var(--text-muted)]">
                    No direct conversations yet.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {conversations.map((conv) => {
                      const active = activeView.type === 'dm' && activeView.dmId === conv.id;
                      const av = getDmAvatar(conv);
                      const unread = unreadMap[conv.id] || 0;
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => {
                            setActiveView({ type: 'dm', dmId: conv.id });
                            setMobileNavOpen(false);
                          }}
                          className={`w-full px-2 py-2 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={av.name}
                              src={av.src}
                              size="sm"
                              status={av.status}
                              showStatus={!conv.isGroup}
                            />
                            <span className="min-w-0 text-left">
                              <span className="block text-[13px] font-medium truncate">
                                {getDmTitle(conv)}
                              </span>
                              {conv.lastMessagePreview && (
                                <span className="block text-[11px] text-[var(--text-muted)] truncate">
                                  {conv.lastMessagePreview}
                                </span>
                              )}
                            </span>
                          </span>
                          {unread > 0 && !active && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--ember-accent)] text-white shrink-0">
                              {unread}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* Docked Active Voice Panel */}
        {voice.session && (
          <div className="shrink-0 px-2.5 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (voice.session) {
                  setSelectedRailServerId(voice.session.serverId);
                  setActiveView({
                    type: 'voice',
                    serverId: voice.session.serverId,
                    channelId: voice.session.channelId,
                  });
                }
              }}
              className="min-w-0 text-left flex-1"
            >
              <p className="text-[11px] font-semibold text-emerald-500 truncate flex items-center gap-1.5">
                <Volume2 className="w-3 h-3 shrink-0" />
                <span>Voice connected</span>
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">{voice.session.channelName}</p>
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void voice.toggleScreenShare()}
                title={voice.session.sharingScreen ? 'Stop sharing screen' : 'Share screen'}
                className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
                  voice.session.sharingScreen
                    ? 'bg-[var(--ember-accent)] text-white'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {voice.session.sharingScreen ? (
                  <MonitorOff className="w-3.5 h-3.5" />
                ) : (
                  <MonitorUp className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={voice.leaveRoom}
                title="Disconnect"
                className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-[var(--ember-accent)] text-[var(--ember-accent-text)] hover:text-white transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 5. Bottom-Left User Panel */}
        <div className="shrink-0 min-h-[56px] px-2 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-rail)] flex items-center justify-between gap-1.5 pb-safe">
          <button
            type="button"
            onClick={() => setUserSettingsOpen(true)}
            className="flex items-center gap-2 min-w-0 flex-1 p-1 rounded-md hover:bg-[var(--bg-hover)] transition-colors text-left"
          >
            <Avatar
              name={user.displayName}
              src={user.avatarUrl}
              size="sm"
              status={user.status}
              showStatus
            />
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate leading-tight">
                {user.displayName}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] truncate leading-tight mt-0.5">
                {user.gameActivity?.title
                  ? `Playing ${user.gameActivity.title}${
                      formatPlaytime(user.gameActivity.startedAt)
                        ? ` · ${formatPlaytime(user.gameActivity.startedAt)}`
                        : ''
                    }`
                  : user.customStatus || `@${user.username}`}
              </p>
            </div>
          </button>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDockMuteToggle}
              title={effectiveMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-label={effectiveMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                effectiveMuted
                  ? 'text-red-400 bg-red-950/50 hover:bg-red-950/80'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {effectiveMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleDockDeafenToggle}
              title={effectiveDeafened ? 'Undeafen audio' : 'Deafen audio'}
              aria-label={effectiveDeafened ? 'Undeafen audio' : 'Deafen audio'}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                effectiveDeafened
                  ? 'text-red-400 bg-red-950/50 hover:bg-red-950/80'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {effectiveDeafened ? (
                <HeadphoneOff className="w-4 h-4" />
              ) : (
                <Headphones className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setUserSettingsOpen(true)}
              title="User settings"
              aria-label="User settings"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
      )}
    </div>
  );

  // 4. Right Sidebar — Server Members (with live Voice & Game Playtime)
  const renderMemberList = (snap: ServerSnapshot) => {
    const inVoiceUserIds = new Set<string>();
    for (const participants of Object.values(voiceStates)) {
      for (const p of participants) {
        if (p.serverId === snap.server.id) inVoiceUserIds.add(p.userId);
      }
    }
    const inVoice = snap.members.filter((m) => inVoiceUserIds.has(m.userId));
    const online = snap.members.filter(
      (m) => !inVoiceUserIds.has(m.userId) && m.user?.effectiveStatus !== 'offline'
    );
    const offline = snap.members.filter(
      (m) => !inVoiceUserIds.has(m.userId) && m.user?.effectiveStatus === 'offline'
    );

    const renderRow = (m: ServerSnapshot['members'][number]) => {
      if (!m.user) return null;
      const highestRole = getMemberHighestRole(snap.roles, m);
      const isOwner = snap.server.ownerId === m.userId;
      const playtime = formatPlaytime(m.user.gameActivity?.startedAt);
      return (
        <button
          key={m.userId}
          type="button"
          onClick={() => setProfileCardUser(m.user!)}
          className="w-full px-2 py-1.5 rounded-md flex items-center gap-2.5 hover:bg-[var(--bg-hover)] transition-colors text-left"
        >
          <Avatar
            name={m.user.displayName}
            src={m.user.avatarUrl}
            size="sm"
            status={m.user.effectiveStatus}
            showStatus
          />
          <div className="min-w-0 flex-1">
            <p
              className="text-[13px] font-medium truncate flex items-center gap-1"
              style={{ color: highestRole?.color || 'var(--text-primary)' }}
            >
              <span className="truncate">{m.nickname || m.user.displayName}</span>
              {isOwner && <Crown className="w-3 h-3 text-[var(--ember-accent-text)] shrink-0" />}
            </p>
            {m.user.gameActivity?.title ? (
              <p className="text-[11px] text-[var(--ember-accent-text)] truncate">
                Playing {m.user.gameActivity.title}
                {playtime ? ` · ${playtime}` : ''}
              </p>
            ) : m.user.customStatus ? (
              <p className="text-[11px] text-[var(--text-muted)] truncate">{m.user.customStatus}</p>
            ) : null}
          </div>
        </button>
      );
    };

    return (
      <div className="p-2.5 space-y-4 overflow-y-auto ember-scroll h-full">
        {inVoice.length > 0 && (
          <div className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-emerald-400">
              In voice · {inVoice.length}
            </p>
            {inVoice.map(renderRow)}
          </div>
        )}
        {online.length > 0 && (
          <div className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
              Online · {online.length}
            </p>
            {online.map(renderRow)}
          </div>
        )}
        {offline.length > 0 && (
          <div className="space-y-0.5 opacity-65">
            <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
              Offline · {offline.length}
            </p>
            {offline.map(renderRow)}
          </div>
        )}
      </div>
    );
  };

  // 4. Right Sidebar — Active Now (Online friends, current games, playtime & live voice)
  const renderActiveNowPanel = () => {
    const onlineFriends = friendships.filter(
      (f) => f.status === 'accepted' && f.otherUser && f.otherUser.effectiveStatus !== 'offline'
    );
    const activeVoiceEntries = Object.entries(voiceStates).filter(([, list]) => list.length > 0);

    return (
      <aside className="hidden lg:flex w-[252px] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-col">
        <div className="h-12 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
          <span className="font-display text-[13px] font-semibold text-[var(--text-primary)]">
            Active now
          </span>
          <span className="text-[11px] font-mono text-[var(--text-muted)]">
            {onlineFriends.length} online
          </span>
        </div>

        <div className="flex-1 overflow-y-auto ember-scroll p-3 space-y-5">
          {/* Online friends & game activity */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
              Friends &amp; gaming
            </p>
            {onlineFriends.length === 0 ? (
              <p className="px-1 py-2 text-xs text-[var(--text-muted)] leading-relaxed">
                When friends come online or launch a game, their activity and playtime appear here.
              </p>
            ) : (
              <div className="space-y-1">
                {onlineFriends.map((f) => {
                  const u = f.otherUser!;
                  const playtime = formatPlaytime(u.gameActivity?.startedAt);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setProfileCardUser(u)}
                      className="w-full px-2 py-2 rounded-md hover:bg-[var(--bg-hover)] transition-colors flex items-center gap-2.5 text-left"
                    >
                      <Avatar
                        name={u.displayName}
                        src={u.avatarUrl}
                        size="sm"
                        status={u.effectiveStatus}
                        showStatus
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {u.displayName}
                        </p>
                        {u.gameActivity?.title ? (
                          <p className="text-[11px] text-[var(--ember-accent-text)] truncate flex items-center gap-1">
                            <Gamepad2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {u.gameActivity.title}
                              {playtime ? ` · ${playtime}` : ''}
                            </span>
                          </p>
                        ) : (
                          <p className="text-[11px] text-[var(--text-muted)] truncate">
                            {u.customStatus || 'Online'}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Voice Rooms */}
          {activeVoiceEntries.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
              <p className="px-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
                Live voice
              </p>
              <div className="space-y-1.5">
                {activeVoiceEntries.map(([channelId, list]) => {
                  const sid = list[0]?.serverId;
                  const snap = sid ? serverDetails[sid] : undefined;
                  const ch = snap?.channels.find((c) => c.id === channelId);
                  if (!snap || !ch) return null;
                  return (
                    <button
                      key={channelId}
                      type="button"
                      onClick={() => joinVoiceChannel(sid, ch.id, ch.name)}
                      className="w-full px-2.5 py-2 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--text-primary)] truncate flex items-center gap-1.5">
                          <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="truncate">{ch.name}</span>
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {snap.server.name} · {list.length} connected
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Open Gaming Parties */}
          {parties.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
              <p className="px-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
                Open parties
              </p>
              <div className="space-y-1.5">
                {parties.slice(0, 4).map((party) => (
                  <button
                    key={party.id}
                    type="button"
                    onClick={() => {
                      setSelectedRailServerId(null);
                      setActiveView({ type: 'hub' });
                    }}
                    className="w-full px-2.5 py-2 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-active)] border border-[var(--border-subtle)] text-left transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {party.title}
                      </p>
                      <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                        {party.memberIds.length}/{party.maxSize}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ember-accent-text)] truncate mt-0.5">
                      {party.game} · {party.mode}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  };

  return (
    <div className="h-full w-full flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Left Columns (Server Rail + Channel/DM Sidebar) */}
      <div className="hidden lg:flex h-full shrink-0">{renderSidebarRailAndNav(false)}</div>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px]" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 h-full flex items-stretch ember-drawer-in ember-shadow-modal">
            {renderSidebarRailAndNav(true)}
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="mt-3 ml-2 w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] flex items-center justify-center shrink-0 pt-safe"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 flex min-w-0 h-full overflow-hidden">
        {activeView.type === 'voice' && activeSnapshot && activeChannel ? (
          <>
            <VoiceStage
              channel={activeChannel}
              serverName={activeSnapshot.server.name}
              participants={voiceStates[activeChannel.id] || []}
              currentUserId={user.id}
              canConnect={Boolean(activeServerPerms?.connectVoice)}
              canShareScreen={Boolean(activeServerPerms?.shareScreen)}
              activeSession={voice.session}
              localScreen={voice.localScreen}
              remoteScreens={voice.remoteScreens}
              onJoin={() =>
                void voice.joinRoom(
                  activeSnapshot.server.id,
                  activeChannel.id,
                  activeChannel.name,
                  { muted: preferredMuted, deafened: preferredDeafened }
                )
              }
              onLeave={voice.leaveRoom}
              onToggleMute={voice.toggleMute}
              onToggleDeafen={voice.toggleDeafen}
              onToggleScreenShare={voice.toggleScreenShare}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              showMemberToggle
              memberSidebarOpen={memberSidebarOpen}
              onToggleMembers={() => setMemberSidebarOpen((v) => !v)}
              unreadNotificationsCount={unreadNotificationsCount}
              onOpenNotifications={() => setNotificationsOpen(true)}
            />
            {memberSidebarOpen && (
              <aside className="hidden md:flex w-[244px] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-col">
                <div className="h-12 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Members · {activeSnapshot.members.length}
                  </span>
                </div>
                {renderMemberList(activeSnapshot)}
              </aside>
            )}
          </>
        ) : activeView.type === 'channel' && activeSnapshot && activeChannel ? (
          <>
            <ChatArea
              currentUser={user}
              scopeType="channel"
              scopeId={activeChannel.id}
              title={activeChannel.name}
              subtitle={activeChannel.topic}
              channelKind={activeChannel.kind}
              smartMode={activeChannel.smartMode}
              isPrivate={activeChannel.isPrivate}
              canSend={canSendInChannel(
                user.id,
                activeSnapshot.server,
                activeChannel,
                activeSnapshot.roles,
                activeSnapshot.members.find((m) => m.userId === user.id)
              )}
              canUpload={Boolean(activeServerPerms?.uploadFiles)}
              canManageMessages={Boolean(activeServerPerms?.manageMessages)}
              canPinMessages={Boolean(activeServerPerms?.pinMessages)}
              messages={messages}
              loading={messagesLoading}
              typingUsers={typingMap[activeChannel.id] || []}
              showMemberToggle
              memberSidebarOpen={memberSidebarOpen}
              onToggleMembers={() => setMemberSidebarOpen((v) => !v)}
              unreadNotificationsCount={unreadNotificationsCount}
              onOpenNotifications={() => setNotificationsOpen(true)}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              onTypingChange={sendTypingEvent}
              onMessageCreated={(msg) =>
                setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
              }
              onMessageUpdated={(msg) =>
                setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)))
              }
              onMessageDeleted={(id) => setMessages((prev) => prev.filter((m) => m.id !== id))}
              onReactionsUpdated={(id, reactions) =>
                setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, reactions } : m)))
              }
              onOpenProfile={handleOpenProfileById}
            />

            {memberSidebarOpen && (
              <aside className="hidden md:flex w-[244px] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-col">
                <div className="h-12 px-4 border-b border-[var(--border-subtle)] flex items-center shrink-0">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Members · {activeSnapshot.members.length}
                  </span>
                </div>
                {renderMemberList(activeSnapshot)}
              </aside>
            )}
          </>
        ) : activeView.type === 'personal' || activeView.type === 'pulse' || activeView.type === 'hub' ? (
          <>
            <PulseHubView
              mode={activeView.type}
              currentUser={user}
              servers={servers}
              serverDetails={serverDetails}
              friendships={friendships}
              parties={parties}
              pulse={pulse}
              voiceStates={voiceStates}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              onUserUpdated={setUser}
              onServerJoined={handleServerReady}
              onPartiesChanged={setParties}
              onPulseRefresh={() => void refreshPulse()}
              onOpenServer={openServer}
              onOpenChannel={openChannel}
              onJoinVoice={joinVoiceChannel}
              onOpenDmWithUser={(uid) => void handleOpenDmWithUser(uid)}
              onNavigateMode={(m) => {
                setSelectedRailServerId(null);
                setActiveView({ type: m });
              }}
              onOpenCreateServer={() => setServerCreateModal({ open: true, tab: 'create' })}
              onOpenJoinInvite={() => setServerCreateModal({ open: true, tab: 'join' })}
              unreadNotificationsCount={unreadNotificationsCount}
              onOpenNotifications={() => setNotificationsOpen(true)}
              memberSidebarOpen={memberSidebarOpen}
              onToggleMembers={() => setMemberSidebarOpen((v) => !v)}
            />
            {memberSidebarOpen && renderActiveNowPanel()}
          </>
        ) : activeView.type === 'dm' && activeDm ? (
          <>
            <ChatArea
              currentUser={user}
              scopeType="dm"
              scopeId={activeDm.id}
              title={getDmTitle(activeDm)}
              subtitle={
                activeDm.isGroup
                  ? `${activeDm.participantIds.length} participants`
                  : activeDm.participants?.find((p) => p.id !== user.id)?.customStatus || undefined
              }
              isGroup={activeDm.isGroup}
              canSend
              canUpload
              canManageMessages={false}
              messages={messages}
              loading={messagesLoading}
              typingUsers={typingMap[activeDm.id] || []}
              showMemberToggle
              memberSidebarOpen={memberSidebarOpen}
              onToggleMembers={() => setMemberSidebarOpen((v) => !v)}
              unreadNotificationsCount={unreadNotificationsCount}
              onOpenNotifications={() => setNotificationsOpen(true)}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              onTypingChange={sendTypingEvent}
              onMessageCreated={(msg) =>
                setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
              }
              onMessageUpdated={(msg) =>
                setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)))
              }
              onMessageDeleted={(id) => setMessages((prev) => prev.filter((m) => m.id !== id))}
              onReactionsUpdated={(id, reactions) =>
                setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, reactions } : m)))
              }
              onOpenProfile={handleOpenProfileById}
            />
            {memberSidebarOpen && renderActiveNowPanel()}
          </>
        ) : (
          <>
            <div className="flex-1 flex flex-col min-w-0 h-full">
              <FriendsView
                currentUser={user}
                friendships={friendships}
                onOpenMobileNav={() => setMobileNavOpen(true)}
                onStartConversation={(conv) => {
                  setConversations((prev) =>
                    prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev]
                  );
                  setSelectedRailServerId(null);
                  setActiveView({ type: 'dm', dmId: conv.id });
                }}
                onFriendsChanged={() => void refreshFriends()}
                onUserUpdated={setUser}
                onOpenGroupModal={() => setGroupModalOpen(true)}
                unreadNotificationsCount={unreadNotificationsCount}
                onOpenNotifications={() => setNotificationsOpen(true)}
                memberSidebarOpen={memberSidebarOpen}
                onToggleMembers={() => setMemberSidebarOpen((v) => !v)}
              />
            </div>
            {memberSidebarOpen && renderActiveNowPanel()}
          </>
        )}
      </main>

      {/* Modals */}
      <ServerCreateJoinModal
        open={serverCreateModal.open}
        initialTab={serverCreateModal.tab}
        onClose={() => setServerCreateModal((s) => ({ ...s, open: false }))}
        onServerReady={handleServerReady}
      />

      {activeSnapshot && (
        <>
          <ChannelModal
            open={channelModal.open}
            serverId={activeSnapshot.server.id}
            categories={activeSnapshot.categories}
            roles={activeSnapshot.roles}
            mode={channelModal.mode}
            defaultCategoryId={channelModal.categoryId}
            editChannel={channelModal.editChannel}
            onClose={() => setChannelModal({ open: false, mode: 'channel' })}
          />
          <ServerSettingsModal
            open={serverSettingsModal.open}
            initialTab={serverSettingsModal.tab}
            currentUser={user}
            snapshot={activeSnapshot}
            onClose={() => setServerSettingsModal((s) => ({ ...s, open: false }))}
            onServerDeleted={(sid) => {
              setServers((prev) => prev.filter((s) => s.id !== sid));
              setSelectedRailServerId(null);
              setActiveView({ type: 'friends' });
            }}
          />
        </>
      )}

      <UserSettingsModal
        open={userSettingsOpen}
        user={user}
        onClose={() => setUserSettingsOpen(false)}
        onUserUpdated={setUser}
        onLogout={() => void handleLogout()}
      />

      <NotificationsModal
        open={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={async (category?: NotificationCategory) => {
          await api.markAllNotificationsRead(category);
          setNotifications((prev) =>
            prev.map((n) => (!category || n.category === category ? { ...n, read: true } : n))
          );
        }}
        onNavigate={(item) => {
          if (!item.read) {
            void api.markNotificationRead(item.id);
            setNotifications((prev) =>
              prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
            );
          }
          if (item.scopeType === 'channel' && item.serverId && item.scopeId) {
            openChannel(item.serverId, item.scopeId);
          } else if (item.scopeType === 'voice' && item.serverId && item.scopeId) {
            openChannel(item.serverId, item.scopeId);
          } else if (item.scopeType === 'dm' && item.scopeId) {
            setSelectedRailServerId(null);
            setActiveView({ type: 'dm', dmId: item.scopeId });
          } else if (item.scopeType === 'friends') {
            setSelectedRailServerId(null);
            setActiveView({ type: 'friends' });
          } else if (item.scopeType === 'party') {
            setSelectedRailServerId(null);
            setActiveView({ type: 'hub' });
          } else if (item.serverId) {
            openServer(item.serverId);
          }
        }}
      />

      <QuickConnectModal
        open={quickConnectOpen}
        servers={servers}
        serverDetails={serverDetails}
        friendships={friendships}
        conversations={conversations}
        parties={parties}
        voiceStates={voiceStates}
        currentUserId={user.id}
        onClose={() => setQuickConnectOpen(false)}
        onNavigateView={(view) => {
          setSelectedRailServerId(null);
          setActiveView({ type: view });
          setMobileNavOpen(false);
        }}
        onOpenServer={openServer}
        onOpenChannel={openChannel}
        onJoinVoice={joinVoiceChannel}
        onOpenDm={(dmId) => {
          setSelectedRailServerId(null);
          setActiveView({ type: 'dm', dmId });
          setMobileNavOpen(false);
        }}
        onOpenDmWithUser={(uid) => void handleOpenDmWithUser(uid)}
      />

      <GroupConversationModal
        open={groupModalOpen}
        friendships={friendships}
        onClose={() => setGroupModalOpen(false)}
        onCreated={(conv) => {
          setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
          setSelectedRailServerId(null);
          setActiveView({ type: 'dm', dmId: conv.id });
        }}
      />

      <UserProfileCardModal
        open={Boolean(profileCardUser)}
        user={profileCardUser}
        currentUser={user}
        serverId={selectedRailServerId}
        onClose={() => setProfileCardUser(null)}
        onMessage={(uid) => void handleOpenDmWithUser(uid)}
        onAddFriend={async (username) => {
          try {
            await api.sendFriendRequest({ username });
            void refreshFriends();
          } catch {
            // ignore duplicate
          }
        }}
        onToggleBlock={async (uid, block) => {
          try {
            const res = block ? await api.blockUser(uid) : await api.unblockUser(uid);
            setUser({ ...user, blockedUserIds: res.blockedUserIds });
            void refreshFriends();
          } catch {
            // ignore
          }
        }}
      />

      {voiceToast && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)] ember-shadow-popover ember-fade-in">
          {voiceToast}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
