import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  canSendInChannel,
  canViewChannel,
  computeMemberPermissions,
  formatCompactTime,
  formatDuration,
  formatFileSize,
  formatPlaytime,
  formatRelativeTime,
  getInitials,
  getMemberHighestRole,
} from '../../src/lib/permissions.ts';
import type { Channel, Role, Server, ServerMember } from '../../src/types/ember.ts';
import { ADMIN_PERMISSIONS, DEFAULT_MEMBER_PERMISSIONS } from '../../src/types/ember.ts';

function makeServer(overrides: Partial<Server> = {}): Server {
  return {
    id: 'srv_1',
    name: 'Test Server',
    description: 'Testing',
    iconUrl: null,
    bannerUrl: null,
    ownerId: 'usr_owner',
    isPublic: false,
    isDiscoverable: false,
    category: 'Gaming',
    tags: [],
    memberCount: 2,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeRole(overrides: Partial<Role> = {}): Role {
  return {
    id: 'role_default',
    serverId: 'srv_1',
    name: 'Member',
    color: '#9ca3af',
    position: 0,
    isDefault: true,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
    ...overrides,
  };
}

function makeMember(overrides: Partial<ServerMember> = {}): ServerMember {
  return {
    userId: 'usr_member',
    serverId: 'srv_1',
    roleIds: [],
    nickname: null,
    joinedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 'ch_1',
    serverId: 'srv_1',
    categoryId: null,
    name: 'general',
    topic: '',
    kind: 'text',
    smartMode: 'none',
    isPrivate: false,
    allowedRoleIds: [],
    overrides: [],
    position: 0,
    lastMessageAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('computeMemberPermissions', () => {
  it('grants full permissions to the server owner even without a member record', () => {
    const perms = computeMemberPermissions('usr_owner', makeServer(), [], undefined);
    expect(perms.administrator).toBe(true);
    expect(perms.manageServer).toBe(true);
    expect(perms.manageModeration).toBe(true);
  });

  it('returns empty permissions when user is not a member', () => {
    const perms = computeMemberPermissions('usr_outsider', makeServer(), [makeRole()], undefined);
    expect(perms.sendMessages).toBe(false);
    expect(perms.connectVoice).toBe(false);
  });

  it('merges default role and assigned roles with administrator short-circuit', () => {
    const defaultRole = makeRole();
    const modRole = makeRole({
      id: 'role_mod',
      name: 'Mod',
      isDefault: false,
      position: 5,
      permissions: { ...DEFAULT_MEMBER_PERMISSIONS, manageMessages: true, pinMessages: true },
    });
    const adminRole = makeRole({
      id: 'role_admin',
      name: 'Admin',
      isDefault: false,
      position: 10,
      permissions: { ...ADMIN_PERMISSIONS },
    });

    const modPerms = computeMemberPermissions(
      'usr_member',
      makeServer(),
      [defaultRole, modRole, adminRole],
      makeMember({ roleIds: ['role_mod'] })
    );
    expect(modPerms.sendMessages).toBe(true);
    expect(modPerms.manageMessages).toBe(true);
    expect(modPerms.pinMessages).toBe(true);
    expect(modPerms.administrator).toBe(false);

    const adminPerms = computeMemberPermissions(
      'usr_member',
      makeServer(),
      [defaultRole, modRole, adminRole],
      makeMember({ roleIds: ['role_admin'] })
    );
    expect(adminPerms.manageServer).toBe(true);
    expect(adminPerms.kickMembers).toBe(true);
  });
});

describe('canViewChannel & canSendInChannel', () => {
  const server = makeServer();
  const defaultRole = makeRole();
  const staffRole = makeRole({
    id: 'role_staff',
    name: 'Staff',
    isDefault: false,
    position: 2,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
  });
  const mutedRole = makeRole({
    id: 'role_muted',
    name: 'Muted',
    isDefault: false,
    position: 1,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS, sendMessages: false },
  });

  it('denies non-members and grants server owner full access', () => {
    const priv = makeChannel({ isPrivate: true });
    const ownerMember = makeMember({ userId: 'usr_owner' });
    expect(canViewChannel('usr_out', server, priv, [defaultRole], undefined)).toBe(false);
    expect(canSendInChannel('usr_out', server, priv, [defaultRole], undefined)).toBe(false);
    expect(canViewChannel('usr_owner', server, priv, [defaultRole], ownerMember)).toBe(true);
    expect(canSendInChannel('usr_owner', server, priv, [defaultRole], ownerMember)).toBe(true);
  });

  it('enforces private channel allowedRoleIds and role view overrides', () => {
    const priv = makeChannel({ isPrivate: true, allowedRoleIds: ['role_staff'] });
    const regular = makeMember();
    const staff = makeMember({ roleIds: ['role_staff'] });

    expect(canViewChannel('usr_member', server, priv, [defaultRole, staffRole], regular)).toBe(false);
    expect(canSendInChannel('usr_member', server, priv, [defaultRole, staffRole], regular)).toBe(false);
    expect(canViewChannel('usr_member', server, priv, [defaultRole, staffRole], staff)).toBe(true);
    expect(canSendInChannel('usr_member', server, priv, [defaultRole, staffRole], staff)).toBe(true);
  });

  it('honors deny view override on public channels unless another role allows view', () => {
    const pub = makeChannel({
      isPrivate: false,
      overrides: [{ roleId: 'role_muted', allowView: false }],
    });
    const pubWithAllow = makeChannel({
      isPrivate: false,
      overrides: [
        { roleId: 'role_muted', allowView: false },
        { roleId: 'role_staff', allowView: true },
      ],
    });
    const muted = makeMember({ roleIds: ['role_muted'] });
    const mutedAndStaff = makeMember({ roleIds: ['role_muted', 'role_staff'] });

    expect(canViewChannel('usr_member', server, pub, [defaultRole, mutedRole], muted)).toBe(false);
    expect(canViewChannel('usr_member', server, pubWithAllow, [defaultRole, mutedRole, staffRole], mutedAndStaff)).toBe(true);
  });

  it('blocks text sending in voice channels and restricts announcement channels', () => {
    const voice = makeChannel({ kind: 'voice' });
    const announce = makeChannel({ kind: 'announcement' });
    const announceAllowed = makeChannel({
      kind: 'announcement',
      overrides: [{ roleId: 'role_staff', allowSend: true }],
    });
    const regular = makeMember();
    const staff = makeMember({ roleIds: ['role_staff'] });
    const managerRole = makeRole({
      id: 'role_mgr',
      name: 'Manager',
      isDefault: false,
      position: 5,
      permissions: { ...DEFAULT_MEMBER_PERMISSIONS, manageMessages: true },
    });
    const manager = makeMember({ roleIds: ['role_mgr'] });

    expect(canSendInChannel('usr_owner', server, voice, [defaultRole], undefined)).toBe(false);
    expect(canSendInChannel('usr_member', server, announce, [defaultRole], regular)).toBe(false);
    expect(canSendInChannel('usr_member', server, announce, [defaultRole, managerRole], manager)).toBe(true);
    expect(canSendInChannel('usr_member', server, announceAllowed, [defaultRole, staffRole], staff)).toBe(true);
  });

  it('respects sendMessage role overrides (allowSend false / true)', () => {
    const readOnlyForMuted = makeChannel({
      overrides: [{ roleId: 'role_muted', allowSend: false }],
    });
    const overrideWins = makeChannel({
      overrides: [
        { roleId: 'role_muted', allowSend: false },
        { roleId: 'role_staff', allowSend: true },
      ],
    });
    const muted = makeMember({ roleIds: ['role_muted'] });
    const mutedStaff = makeMember({ roleIds: ['role_muted', 'role_staff'] });

    expect(canSendInChannel('usr_member', server, readOnlyForMuted, [defaultRole, mutedRole], muted)).toBe(false);
    expect(canSendInChannel('usr_member', server, overrideWins, [defaultRole, mutedRole, staffRole], mutedStaff)).toBe(true);
  });
});

describe('getMemberHighestRole & formatting helpers', () => {
  it('picks the highest non-default role by position', () => {
    const roles = [
      makeRole({ id: 'def', isDefault: true, position: 0 }),
      makeRole({ id: 'r1', isDefault: false, position: 2, name: 'VIP' }),
      makeRole({ id: 'r2', isDefault: false, position: 7, name: 'Captain' }),
    ];
    expect(getMemberHighestRole(roles, makeMember({ roleIds: ['r1', 'r2'] }))?.name).toBe('Captain');
    expect(getMemberHighestRole(roles, makeMember({ roleIds: ['def'] }))).toBeNull();
    expect(getMemberHighestRole(roles, undefined)).toBeNull();
  });

  it('formats durations, file sizes, initials, and playtimes cleanly', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(125.9)).toBe('2:05');
    expect(formatDuration(-10)).toBe('0:00');

    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(getInitials('  ')).toBe('?');
    expect(getInitials('ember')).toBe('EM');
    expect(getInitials('Kai Mercer')).toBe('KM');

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T12:00:00.000Z'));
    expect(formatPlaytime()).toBe('');
    expect(formatPlaytime('not-a-date')).toBe('');
    expect(formatPlaytime('2026-12-23T11:59:45.000Z')).toBe('Just started');
    expect(formatPlaytime('2026-12-23T11:30:00.000Z')).toBe('30m');
    expect(formatPlaytime('2026-12-23T10:00:00.000Z')).toBe('2h');
    expect(formatPlaytime('2026-12-23T09:15:00.000Z')).toBe('2h 45m');

    expect(formatRelativeTime('2026-12-23T11:59:30.000Z')).toBe('just now');
    expect(formatRelativeTime('2026-12-23T11:45:00.000Z')).toBe('15m ago');
    expect(formatRelativeTime('2026-12-23T08:00:00.000Z')).toContain('Today at');
    expect(formatRelativeTime('2026-12-22T08:00:00.000Z')).toContain('Yesterday at');
    expect(formatRelativeTime('2026-12-10T08:00:00.000Z')).toContain('·');
    expect(formatCompactTime('2026-12-23T08:00:00.000Z')).toBeTruthy();
  });
});
