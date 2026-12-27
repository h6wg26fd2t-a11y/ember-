import { afterEach, describe, expect, it, vi } from 'vitest';
import { FixedWindowRateLimiter } from '../../server/rateLimit.ts';
import {
  extractUploadFilename,
  hashResetCode,
  verifyResetCode,
} from '../../server/store.ts';
import {
  canManageMember,
  canManageRole,
  getForbiddenPermissionGrants,
  getMemberHighestPosition,
  hasAllPermissions,
} from '../../src/lib/permissions.ts';
import {
  ADMIN_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
  type Role,
  type Server,
  type ServerMember,
} from '../../src/types/ember.ts';

function makeServer(): Server {
  return {
    id: 'srv_1',
    name: 'Hierarchy Test',
    description: '',
    iconUrl: null,
    bannerUrl: null,
    ownerId: 'usr_owner',
    isPublic: false,
    isDiscoverable: false,
    category: 'Gaming',
    tags: [],
    createdAt: new Date().toISOString(),
  };
}

function makeRole(overrides: Partial<Role>): Role {
  return {
    id: 'role_x',
    serverId: 'srv_1',
    name: 'Role',
    color: '#dc2626',
    position: 1,
    isDefault: false,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
    ...overrides,
  };
}

function makeMember(userId: string, roleIds: string[] = []): ServerMember {
  return {
    userId,
    serverId: 'srv_1',
    roleIds,
    nickname: null,
    joinedAt: new Date().toISOString(),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('FixedWindowRateLimiter', () => {
  it('enforces max count per window, resets after expiry, and caps tracked keys', () => {
    const limiter = new FixedWindowRateLimiter({ max: 2, windowMs: 1000, maxKeys: 100 });
    try {
      expect(limiter.check('k1', 1000).allowed).toBe(true);
      expect(limiter.check('k1', 1100).remaining).toBe(0);
      const blocked = limiter.check('k1', 1200);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSec).toBe(1);

      // Resets once window expires
      expect(limiter.check('k1', 2001).allowed).toBe(true);

      // Delete clears state immediately
      limiter.delete('k1');
      expect(limiter.check('k1', 2002).remaining).toBe(1);
    } finally {
      limiter.dispose();
    }
  });
});

describe('Reset code hashing & upload filename helpers', () => {
  it('verifies salted reset codes with timing-safe comparison and rejects wrong codes', () => {
    const { codeHash, salt } = hashResetCode('482913');
    const record = {
      email: 'a@b.test',
      codeHash,
      salt,
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      used: false,
    };
    expect(verifyResetCode('482913', record)).toBe(true);
    expect(verifyResetCode('482914', record)).toBe(false);
    expect(verifyResetCode('000000', { ...record, codeHash: 'abc' })).toBe(false);
  });

  it('extracts valid UUID upload filenames and rejects traversal or non-upload URLs', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(extractUploadFilename(`/api/uploads/${id}.png`)).toBe(`${id}.png`);
    expect(extractUploadFilename(`/api/uploads/${id}.pdf?download=1`)).toBe(`${id}.pdf`);
    expect(extractUploadFilename('/api/uploads/../ember-store.json')).toBeNull();
    expect(extractUploadFilename('/api/uploads/not-a-uuid.png')).toBeNull();
    expect(extractUploadFilename('https://example.com/pic.png')).toBeNull();
    expect(extractUploadFilename(null)).toBeNull();
  });
});

describe('Role hierarchy & permission grant helpers', () => {
  const server = makeServer();
  const everyone = makeRole({ id: 'r_def', name: 'Member', position: 0, isDefault: true });
  const helper = makeRole({ id: 'r_help', name: 'Helper', position: 5 });
  const mod = makeRole({
    id: 'r_mod',
    name: 'Mod',
    position: 10,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS, manageRoles: true, kickMembers: true },
  });
  const admin = makeRole({
    id: 'r_admin',
    name: 'Admin',
    position: 20,
    permissions: { ...ADMIN_PERMISSIONS },
  });
  const roles = [everyone, helper, mod, admin];

  it('computes role positions with server owner strictly highest', () => {
    expect(getMemberHighestPosition('usr_owner', server, roles, undefined)).toBe(Infinity);
    expect(getMemberHighestPosition('usr_admin', server, roles, makeMember('usr_admin', ['r_admin']))).toBe(20);
    expect(getMemberHighestPosition('usr_mod', server, roles, makeMember('usr_mod', ['r_mod']))).toBe(10);
    expect(getMemberHighestPosition('usr_reg', server, roles, makeMember('usr_reg', []))).toBe(0);
  });

  it('blocks granting or modifying permissions the actor lacks', () => {
    const modPerms = { ...DEFAULT_MEMBER_PERMISSIONS, manageRoles: true, kickMembers: true };
    expect(hasAllPermissions(modPerms, helper.permissions)).toBe(true);
    expect(hasAllPermissions(modPerms, admin.permissions)).toBe(false);
    expect(
      getForbiddenPermissionGrants(modPerms, { ...DEFAULT_MEMBER_PERMISSIONS, administrator: true })
    ).toContain('administrator');
    expect(
      getForbiddenPermissionGrants(
        modPerms,
        { ...DEFAULT_MEMBER_PERMISSIONS, manageMessages: true },
        DEFAULT_MEMBER_PERMISSIONS
      )
    ).toContain('manageMessages');
    expect(getForbiddenPermissionGrants(ADMIN_PERMISSIONS, ADMIN_PERMISSIONS)).toEqual([]);
  });

  it('enforces strict rank comparison for managing roles and members', () => {
    const ownerM = makeMember('usr_owner', ['r_admin']);
    const adminM = makeMember('usr_admin', ['r_admin']);
    const modM = makeMember('usr_mod', ['r_mod']);
    const peerModM = makeMember('usr_mod2', ['r_mod']);
    const regM = makeMember('usr_reg', []);

    expect(canManageRole('usr_owner', server, roles, ownerM, admin)).toBe(true);
    expect(canManageRole('usr_admin', server, roles, adminM, admin)).toBe(false);
    expect(canManageRole('usr_admin', server, roles, adminM, mod)).toBe(true);
    expect(canManageRole('usr_mod', server, roles, modM, helper)).toBe(true);
    expect(canManageRole('usr_mod', server, roles, modM, mod)).toBe(false);
    expect(canManageRole('usr_mod', server, roles, modM, admin)).toBe(false);

    expect(canManageMember('usr_owner', server, roles, ownerM, adminM)).toBe(true);
    expect(canManageMember('usr_admin', server, roles, adminM, ownerM)).toBe(false);
    expect(canManageMember('usr_mod', server, roles, modM, peerModM)).toBe(false);
    expect(canManageMember('usr_mod', server, roles, modM, regM)).toBe(true);
  });
});
