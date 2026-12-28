import type { Channel, Role, RolePermissions, Server, ServerMember } from '../types/ember.ts';

const EMPTY_PERMS: RolePermissions = {
  administrator: false,
  manageServer: false,
  manageChannels: false,
  manageRoles: false,
  manageMessages: false,
  kickMembers: false,
  createInvites: false,
  sendMessages: false,
  uploadFiles: false,
  connectVoice: false,
  shareScreen: false,
  pinMessages: false,
  manageModeration: false,
};

const FULL_PERMS: RolePermissions = {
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

export function computeMemberPermissions(
  userId: string,
  server: Server,
  roles: Role[],
  member: ServerMember | undefined
): RolePermissions {
  if (server.ownerId === userId) {
    return { ...FULL_PERMS };
  }

  const base: RolePermissions = { ...EMPTY_PERMS };
  if (!member) return base;

  const assigned = roles.filter((r) => r.isDefault || member.roleIds.includes(r.id));
  for (const role of assigned) {
    (Object.keys(base) as Array<keyof RolePermissions>).forEach((k) => {
      if (role.permissions[k]) base[k] = true;
    });
  }

  if (base.administrator) {
    return { ...FULL_PERMS };
  }

  return base;
}

export function canViewChannel(
  userId: string,
  server: Server,
  channel: Channel,
  roles: Role[],
  member: ServerMember | undefined
): boolean {
  if (!member) return false;
  if (server.ownerId === userId) return true;
  const perms = computeMemberPermissions(userId, server, roles, member);
  if (perms.administrator || perms.manageChannels) return true;

  if (!channel.isPrivate) {
    const blockedOverride = channel.overrides.find(
      (o) => member.roleIds.includes(o.roleId) && o.allowView === false
    );
    const allowedOverride = channel.overrides.find(
      (o) => member.roleIds.includes(o.roleId) && o.allowView === true
    );
    if (blockedOverride && !allowedOverride) return false;
    return true;
  }

  return (
    channel.allowedRoleIds.some((rid) => member.roleIds.includes(rid)) ||
    channel.overrides.some((o) => member.roleIds.includes(o.roleId) && o.allowView === true)
  );
}

export function canSendInChannel(
  userId: string,
  server: Server,
  channel: Channel,
  roles: Role[],
  member: ServerMember | undefined
): boolean {
  if (!canViewChannel(userId, server, channel, roles, member)) return false;
  if (channel.kind === 'voice') return false;
  if (server.ownerId === userId) return true;
  const perms = computeMemberPermissions(userId, server, roles, member);
  if (perms.administrator) return true;

  // Announcement channels default to moderators/managers only unless explicitly overridden
  if (channel.kind === 'announcement') {
    const explicit = channel.overrides.some(
      (o) => member?.roleIds.includes(o.roleId) && o.allowSend === true
    );
    if (!explicit && !perms.manageMessages && !perms.manageChannels && !perms.manageServer) {
      return false;
    }
  }

  const memberOverrides = channel.overrides.filter((o) => member?.roleIds.includes(o.roleId));
  if (memberOverrides.some((o) => o.allowSend === true)) return true;
  if (memberOverrides.some((o) => o.allowSend === false)) return false;
  return perms.sendMessages;
}

export function getMemberHighestRole(roles: Role[], member: ServerMember | undefined): Role | null {
  if (!member) return null;
  const assigned = roles
    .filter((r) => member.roleIds.includes(r.id) && !r.isDefault)
    .sort((a, b) => b.position - a.position);
  return assigned[0] || null;
}

export function getMemberHighestPosition(
  userId: string,
  server: Server,
  roles: Role[],
  member: ServerMember | undefined
): number {
  if (server.ownerId === userId) return Infinity;
  return getMemberHighestRole(roles, member)?.position ?? 0;
}

export function hasAllPermissions(
  actorPerms: RolePermissions,
  requiredPerms: RolePermissions
): boolean {
  if (actorPerms.administrator) return true;
  if (requiredPerms.administrator) return false;
  return (Object.keys(requiredPerms) as Array<keyof RolePermissions>).every(
    (k) => !requiredPerms[k] || Boolean(actorPerms[k])
  );
}

export function getForbiddenPermissionGrants(
  actorPerms: RolePermissions,
  nextPerms: RolePermissions,
  existingPerms?: RolePermissions
): Array<keyof RolePermissions> {
  if (actorPerms.administrator) return [];
  const forbidden: Array<keyof RolePermissions> = [];
  for (const key of Object.keys(nextPerms) as Array<keyof RolePermissions>) {
    if (actorPerms[key]) continue;
    const nextVal = Boolean(nextPerms[key]);
    if (!existingPerms) {
      if (nextVal) forbidden.push(key);
    } else if (nextVal !== Boolean(existingPerms[key])) {
      forbidden.push(key);
    }
  }
  return forbidden;
}

export function canManageRole(
  actorId: string,
  server: Server,
  roles: Role[],
  actorMember: ServerMember | undefined,
  targetRole: Role
): boolean {
  if (server.ownerId === actorId) return true;
  if (!actorMember) return false;
  const actorPerms = computeMemberPermissions(actorId, server, roles, actorMember);
  if (!actorPerms.manageRoles) return false;
  const actorPos = getMemberHighestPosition(actorId, server, roles, actorMember);
  return targetRole.position < actorPos;
}

export function canManageMember(
  actorId: string,
  server: Server,
  roles: Role[],
  actorMember: ServerMember | undefined,
  targetMember: ServerMember
): boolean {
  if (server.ownerId === actorId) return true;
  if (targetMember.userId === server.ownerId) return false;
  if (!actorMember) return false;
  const actorPos = getMemberHighestPosition(actorId, server, roles, actorMember);
  const targetPos = getMemberHighestPosition(targetMember.userId, server, roles, targetMember);
  return actorPos > targetPos;
}

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today at ${timeStr}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return `Yesterday at ${timeStr}`;

  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${timeStr}`;
}

export function formatCompactTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

export function formatPlaytime(startedAtIso?: string): string {
  if (!startedAtIso) return '';
  const startMs = new Date(startedAtIso).getTime();
  if (Number.isNaN(startMs)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - startMs) / 60000));
  if (diffMin < 1) return 'Just started';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
