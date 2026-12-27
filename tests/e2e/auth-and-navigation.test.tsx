// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.tsx';
import { AuthView } from '../../src/components/AuthView.tsx';
import { Avatar } from '../../src/components/Avatar.tsx';
import { setMemoryToken } from '../../src/lib/api.ts';
import { DEFAULT_MEMBER_PERMISSIONS } from '../../src/types/ember.ts';
import type { AuthUser, BootstrapPayload } from '../../src/types/ember.ts';

function makeAuthUser(): AuthUser {
  return {
    id: 'usr_1',
    email: 'kai@ember.test',
    username: 'kai',
    displayName: 'Kai Valen',
    avatarUrl: null,
    bio: 'Competitive tactician',
    customStatus: 'Warming up',
    status: 'online',
    effectiveStatus: 'online',
    gameActivity: { title: 'Valorant', mode: 'Ranked', partyNote: '', startedAt: new Date().toISOString() },
    settings: {
      privacy: {
        allowFriendRequests: true,
        allowDMsFromServerMembers: true,
        showOnlineStatus: true,
        showGameActivity: true,
      },
      notifications: {
        desktopEnabled: true,
        soundEnabled: true,
        mentionsOnly: false,
        muteAll: false,
        muteDirect: false,
        muteGaming: false,
        muteCommunity: false,
      },
      appearance: {
        theme: 'dark',
        density: 'comfortable',
        fontScale: 'md',
        accentPreset: 'crimson',
        reducedMotion: false,
      },
      favoriteServerIds: [],
      shortcuts: [],
    },
    blockedUserIds: [],
    createdAt: new Date().toISOString(),
  };
}

function makeBootstrap(): BootstrapPayload {
  const user = makeAuthUser();
  const now = new Date().toISOString();
  const server = {
    id: 'srv_1',
    name: 'Obsidian Squad',
    description: 'Nightly matches',
    iconUrl: null,
    bannerUrl: null,
    ownerId: user.id,
    isPublic: true,
    isDiscoverable: true,
    category: 'Gaming',
    tags: ['fps'],
    memberCount: 1,
    createdAt: now,
  };
  const general = {
    id: 'ch_gen',
    serverId: 'srv_1',
    categoryId: 'cat_1',
    name: 'general',
    topic: 'Main lounge',
    kind: 'text' as const,
    smartMode: 'none' as const,
    isPrivate: false,
    allowedRoleIds: [],
    overrides: [],
    position: 0,
    lastMessageAt: null,
    createdAt: now,
  };
  const voice = {
    id: 'ch_voice',
    serverId: 'srv_1',
    categoryId: 'cat_1',
    name: 'Lobby Voice',
    topic: 'Main comms',
    kind: 'voice' as const,
    smartMode: 'none' as const,
    isPrivate: false,
    allowedRoleIds: [],
    overrides: [],
    position: 1,
    lastMessageAt: null,
    createdAt: now,
  };

  return {
    user,
    servers: [server],
    serverDetails: {
      srv_1: {
        server,
        categories: [{ id: 'cat_1', serverId: 'srv_1', name: 'Community', position: 0 }],
        channels: [general, voice],
        roles: [
          {
            id: 'role_def',
            serverId: 'srv_1',
            name: 'Member',
            color: '#9ca3af',
            position: 0,
            isDefault: true,
            permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
          },
        ],
        members: [
          {
            userId: user.id,
            serverId: 'srv_1',
            roleIds: [],
            nickname: null,
            joinedAt: now,
            user: {
              id: user.id,
              username: user.username,
              displayName: user.displayName,
              avatarUrl: null,
              bio: user.bio,
              customStatus: user.customStatus,
              status: 'online',
              effectiveStatus: 'online',
              gameActivity: user.gameActivity,
              createdAt: now,
            },
          },
        ],
        invites: [],
        reports: [],
      },
    },
    conversations: [],
    friendships: [],
    notifications: [],
    unreadMap: {},
    readStates: {},
    voiceStates: {},
    parties: [],
    pulse: [],
  };
}

class MockWebSocket {
  static OPEN = 1;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
}

describe('Avatar fallback recovery', () => {
  it('resets broken image fallback state when src prop changes', () => {
    const { rerender } = render(<Avatar name="Kai Valen" src="https://broken.test/1.png" />);
    const img1 = screen.getByRole('img', { name: 'Kai Valen' });
    fireEvent.error(img1);
    expect(screen.getByText('KV')).toBeInTheDocument();

    rerender(<Avatar name="Kai Valen" src="https://valid.test/2.png" />);
    expect(screen.getByRole('img', { name: 'Kai Valen' })).toHaveAttribute('src', 'https://valid.test/2.png');
  });
});

describe('AuthView user flows', () => {
  beforeEach(() => {
    setMemoryToken(null);
  });

  it('shows server error on invalid login and calls onAuthenticated on success', async () => {
    const user = userEvent.setup();
    const onAuth = vi.fn();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Invalid email or password.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ token: 'tok_ok', user: makeAuthUser() }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    render(<AuthView onAuthenticated={onAuth} />);
    await user.type(screen.getByLabelText('Email address'), 'kai@ember.test');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    const submitBtn = screen.getAllByRole('button', { name: /^sign in$/i }).find((b) => b.getAttribute('type') === 'submit')!;
    await user.click(submitBtn);

    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument();
    expect(onAuth).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'CorrectPass123!');
    await user.click(submitBtn);

    await waitFor(() => expect(onAuth).toHaveBeenCalledWith(expect.objectContaining({ username: 'kai' }), 'tok_ok'));
  });

  it('walks through Create Account tab and forgot -> reset password flow without exposing codes', async () => {
    const user = userEvent.setup();
    const onAuth = vi.fn();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Password recovery email delivery is not configured on this server.',
            deliveryConfigured: false,
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            deliveryConfigured: true,
            message: 'If an account matches that email, a 6-digit recovery code has been sent to your inbox.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, token: 'tok_reset', user: makeAuthUser() }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    render(<AuthView onAuthenticated={onAuth} />);

    await user.click(screen.getByRole('button', { name: 'Create Account' }));
    expect(screen.getByLabelText('Unique username')).toBeInTheDocument();
    expect(screen.getByLabelText('Display name')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign In' }));
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await user.type(screen.getByLabelText('Email address'), 'kai@ember.test');
    await user.click(screen.getByRole('button', { name: /send recovery code/i }));

    // Unconfigured delivery shows explicit error and stays on forgot step
    expect(await screen.findByText(/email delivery is not configured/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit recovery code')).not.toBeInTheDocument();

    // When delivery is configured, advances to reset without rendering any code
    await user.click(screen.getByRole('button', { name: /send recovery code/i }));
    expect(await screen.findByText(/sent to your inbox/i)).toBeInTheDocument();
    expect(screen.queryByText(/Recovery code:/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('6-digit recovery code'), '654321');
    await user.type(screen.getByLabelText('New password'), 'BrandNewPass99!');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => expect(onAuth).toHaveBeenCalledWith(expect.objectContaining({ id: 'usr_1' }), 'tok_reset'));
  });
});

describe('EMBER App shell & navigation E2E', () => {
  beforeEach(() => {
    setMemoryToken(null);
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  it('boots to auth when unauthenticated, then navigates servers, friends, hub, sidebars, and dock controls', async () => {
    const user = userEvent.setup();
    const bootstrap = makeBootstrap();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('/api/auth/me')) {
        return new Response(JSON.stringify({ user: bootstrap.user }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/bootstrap')) {
        return new Response(JSON.stringify(bootstrap), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/messages/')) {
        return new Response(JSON.stringify({ messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/discover')) {
        return new Response(JSON.stringify({ servers: [bootstrap.servers[0]], parties: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/read/')) {
        return new Response(JSON.stringify({ scopeId: 'ch_gen', readAt: new Date().toISOString() }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(<App />);

    // Authenticated shell renders with server rail, channels sidebar, and bottom-left dock
    expect(await screen.findByLabelText('Servers')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'User settings' })).toBeInTheDocument();

    // Navigate into server and verify channel list
    await user.click(screen.getByTitle('Obsidian Squad'));
    expect((await screen.findAllByText('general')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Lobby Voice').length).toBeGreaterThan(0);

    // Collapse & expand channels sidebar
    await user.click(screen.getByRole('button', { name: 'Collapse channels sidebar' }));
    expect(screen.getByRole('button', { name: 'Expand channels sidebar' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expand channels sidebar' }));

    // Toggle microphone mute and headphone deafen in user dock
    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deafen audio' }));
    expect(screen.getByRole('button', { name: 'Undeafen audio' })).toBeInTheDocument();

    // Navigate to Friends & Direct Messages and Discover Hub
    await user.click(screen.getByTitle('Direct messages & Friends'));
    expect((await screen.findAllByText(/Direct messages/i)).length).toBeGreaterThan(0);

    await user.click(screen.getByTitle('Discover servers & parties'));
    expect((await screen.findAllByText(/Community Hub/i)).length).toBeGreaterThan(0);

    // Open User Settings modal
    await user.click(screen.getByRole('button', { name: 'User settings' }));
    expect((await screen.findAllByText(/Account/i)).length).toBeGreaterThan(0);
  });
});
