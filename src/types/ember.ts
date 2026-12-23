// Core shared types for EMBER communication & gaming platform.

export type PresenceStatus = 'online' | 'idle' | 'dnd' | 'offline';
export type ThemeMode = 'dark' | 'light';
export type MessageDensity = 'comfortable' | 'compact';
export type ChannelKind = 'text' | 'voice' | 'announcement';
export type SmartRoomMode = 'none' | 'gaming' | 'event' | 'lfg' | 'discussion';
export type NotificationCategory = 'direct' | 'gaming' | 'community';

export interface GameActivity {
  title: string;
  mode: string;
  partyNote: string;
  startedAt: string;
}

export interface PrivacySettings {
  allowFriendRequests: boolean;
  allowDMsFromServerMembers: boolean;
  showOnlineStatus: boolean;
  showGameActivity: boolean;
}

export interface NotificationSettings {
  desktopEnabled: boolean;
  soundEnabled: boolean;
  mentionsOnly: boolean;
  muteAll: boolean;
  muteDirect: boolean;
  muteGaming: boolean;
  muteCommunity: boolean;
}

export interface AppearanceSettings {
  theme: ThemeMode;
  density: MessageDensity;
  fontScale: 'sm' | 'md' | 'lg';
  accentPreset: 'crimson';
  reducedMotion: boolean;
}

export interface PersonalShortcut {
  id: string;
  label: string;
  targetType: 'server' | 'channel' | 'dm' | 'hub' | 'pulse';
  targetId: string;
  serverId?: string;
}

export interface UserSettings {
  privacy: PrivacySettings;
  notifications: NotificationSettings;
  appearance: AppearanceSettings;
  favoriteServerIds: string[];
  shortcuts: PersonalShortcut[];
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  status: PresenceStatus;
  effectiveStatus: PresenceStatus;
  gameActivity: GameActivity | null;
  createdAt: string;
}

export interface AuthUser extends PublicUser {
  email: string;
  settings: UserSettings;
  blockedUserIds: string[];
}

export interface RolePermissions {
  administrator: boolean;
  manageServer: boolean;
  manageChannels: boolean;
  manageRoles: boolean;
  manageMessages: boolean;
  kickMembers: boolean;
  createInvites: boolean;
  sendMessages: boolean;
  uploadFiles: boolean;
  connectVoice: boolean;
  shareScreen: boolean;
  pinMessages: boolean;
  manageModeration: boolean;
}

export interface Role {
  id: string;
  serverId: string;
  name: string;
  color: string;
  position: number;
  isDefault: boolean;
  permissions: RolePermissions;
}

export interface ServerMember {
  userId: string;
  serverId: string;
  roleIds: string[];
  nickname: string | null;
  joinedAt: string;
  user?: PublicUser;
}

export interface ServerInvite {
  code: string;
  serverId: string;
  createdBy: string;
  expiresAt: string | null;
  maxUses: number | null;
  uses: number;
  createdAt: string;
}

export interface Server {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  bannerUrl: string | null;
  ownerId: string;
  isPublic: boolean;
  isDiscoverable: boolean;
  category: string;
  tags: string[];
  createdAt: string;
  memberCount?: number;
  onlineCount?: number;
  voiceCount?: number;
  unreadCount?: number;
}

export interface Category {
  id: string;
  serverId: string;
  name: string;
  position: number;
}

export interface ChannelPermissionOverride {
  roleId: string;
  allowView?: boolean;
  allowSend?: boolean;
}

export interface Channel {
  id: string;
  serverId: string;
  categoryId: string | null;
  name: string;
  topic: string;
  kind: ChannelKind;
  smartMode: SmartRoomMode;
  smartMeta?: string;
  isPrivate: boolean;
  allowedRoleIds: string[];
  overrides: ChannelPermissionOverride[];
  position: number;
  lastMessageAt: string | null;
  createdAt: string;
  unreadCount?: number;
}

export interface MessageAttachment {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  isAudio?: boolean;
  durationSec?: number;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface MessageReplyPreview {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
}

export interface Message {
  id: string;
  scopeType: 'channel' | 'dm';
  scopeId: string;
  authorId: string;
  author?: PublicUser;
  content: string;
  attachments: MessageAttachment[];
  replyToId: string | null;
  replyPreview: MessageReplyPreview | null;
  reactions: MessageReaction[];
  pinned: boolean;
  pinnedAt: string | null;
  pinnedBy: string | null;
  editedAt: string | null;
  deleted: boolean;
  createdAt: string;
}

export interface Friendship {
  id: string;
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'accepted';
  createdAt: string;
  updatedAt: string;
  otherUser?: PublicUser;
}

export interface DirectConversation {
  id: string;
  isGroup: boolean;
  name: string | null;
  iconUrl: string | null;
  ownerId: string;
  participantIds: string[];
  participants?: PublicUser[];
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  createdAt: string;
  unreadCount?: number;
}

export interface NotificationItem {
  id: string;
  userId: string;
  category: NotificationCategory;
  kind:
    | 'mention'
    | 'reply'
    | 'dm'
    | 'friend_request'
    | 'friend_accepted'
    | 'server_join'
    | 'party_invite'
    | 'announcement'
    | 'voice_join';
  title: string;
  body: string;
  scopeType?: 'channel' | 'dm' | 'friends' | 'server' | 'party' | 'voice';
  scopeId?: string;
  serverId?: string;
  read: boolean;
  createdAt: string;
}

export interface VoiceParticipant {
  userId: string;
  channelId: string;
  serverId: string;
  muted: boolean;
  deafened: boolean;
  sharingScreen: boolean;
  speaking: boolean;
  joinedAt: string;
  user?: PublicUser;
}

export interface GamingParty {
  id: string;
  title: string;
  game: string;
  mode: string;
  hostId: string;
  serverId: string | null;
  voiceChannelId: string | null;
  maxSize: number;
  memberIds: string[];
  status: 'open' | 'full' | 'closed';
  createdAt: string;
  host?: PublicUser;
  members?: PublicUser[];
}

export interface PulseItem {
  id: string;
  kind: 'game' | 'voice' | 'party' | 'announcement' | 'smart_room' | 'server_join';
  title: string;
  body: string;
  userId?: string;
  serverId?: string;
  channelId?: string;
  partyId?: string;
  user?: PublicUser;
  createdAt: string;
}

export interface UserReport {
  id: string;
  reporterId: string;
  targetUserId: string;
  serverId: string | null;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt: string;
  reporter?: PublicUser;
  targetUser?: PublicUser;
}

export interface ServerSnapshot {
  server: Server;
  categories: Category[];
  channels: Channel[];
  roles: Role[];
  members: ServerMember[];
  invites: ServerInvite[];
  reports?: UserReport[];
}

export interface BootstrapPayload {
  user: AuthUser;
  servers: Server[];
  serverDetails: Record<string, ServerSnapshot>;
  conversations: DirectConversation[];
  friendships: Friendship[];
  notifications: NotificationItem[];
  unreadMap: Record<string, number>;
  readStates: Record<string, string>;
  voiceStates: Record<string, VoiceParticipant[]>; // channelId -> participants
  parties: GamingParty[];
  pulse: PulseItem[];
}

export interface TypingEvent {
  scopeType: 'channel' | 'dm';
  scopeId: string;
  userId: string;
  displayName: string;
  active: boolean;
}

export const SERVER_CATEGORIES = [
  'Gaming',
  'Esports',
  'Development',
  'Design & Creative',
  'Music & Audio',
  'Community',
  'Study & Focus',
];

export const PERMISSION_KEYS: Array<{
  key: keyof RolePermissions;
  label: string;
  description: string;
}> = [
  {
    key: 'administrator',
    label: 'Administrator',
    description: 'Full access to every server setting, channel, and moderation control.',
  },
  {
    key: 'manageServer',
    label: 'Manage Server',
    description: 'Edit server name, visibility, description, icon, and view invite links.',
  },
  {
    key: 'manageChannels',
    label: 'Manage Channels',
    description: 'Create, organize, edit, and delete categories, text, voice, and smart rooms.',
  },
  {
    key: 'manageRoles',
    label: 'Manage Roles',
    description: 'Create and assign roles below their own highest role.',
  },
  {
    key: 'manageMessages',
    label: 'Manage Messages',
    description: 'Delete messages from other members inside accessible channels.',
  },
  {
    key: 'pinMessages',
    label: 'Pin Messages',
    description: 'Pin or unpin important messages in channels.',
  },
  {
    key: 'manageModeration',
    label: 'Review Reports',
    description: 'Inspect and resolve moderation reports submitted inside this server.',
  },
  {
    key: 'kickMembers',
    label: 'Remove Members',
    description: 'Remove members from this server.',
  },
  {
    key: 'createInvites',
    label: 'Create Invites',
    description: 'Generate and share server invitation links.',
  },
  {
    key: 'sendMessages',
    label: 'Send Messages',
    description: 'Post messages, voice notes, replies, and reactions in text channels.',
  },
  {
    key: 'uploadFiles',
    label: 'Attach Files & Images',
    description: 'Upload images, audio clips, and documents to conversations.',
  },
  {
    key: 'connectVoice',
    label: 'Join Voice Rooms',
    description: 'Enter and speak inside server voice channels.',
  },
  {
    key: 'shareScreen',
    label: 'Share Screen',
    description: 'Broadcast screen or game window inside voice channels.',
  },
];

export const DEFAULT_MEMBER_PERMISSIONS: RolePermissions = {
  administrator: false,
  manageServer: false,
  manageChannels: false,
  manageRoles: false,
  manageMessages: false,
  kickMembers: false,
  createInvites: true,
  sendMessages: true,
  uploadFiles: true,
  connectVoice: true,
  shareScreen: true,
  pinMessages: false,
  manageModeration: false,
};

export const ADMIN_PERMISSIONS: RolePermissions = {
  administrator: true,
  manageServer: true,
  manageChannels: true,
  manageRoles: true,
  manageMessages: true,
  kickMembers: true,
  createInvites: true,
  sendMessages: true,
  uploadFiles: true,
  connectVoice: true,
  shareScreen: true,
  pinMessages: true,
  manageModeration: true,
};

export const QUICK_EMOJIS = ['👍', '❤️', '🔥', '😂', '🎮', '🎯', '👏', '✅'];

export const STATUS_LABELS: Record<PresenceStatus, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do not disturb',
  offline: 'Offline',
};
