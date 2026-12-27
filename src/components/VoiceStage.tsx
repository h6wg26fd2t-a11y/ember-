import React, { useEffect, useRef } from 'react';
import {
  Volume2,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  MonitorUp,
  MonitorOff,
  PhoneOff,
  Menu,
  Info,
  Users,
  Bell,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { formatPlaytime } from '../lib/permissions.ts';
import type { ActiveVoiceSession } from '../lib/useVoiceRoom.ts';
import type { Channel, VoiceParticipant } from '../types/ember.ts';

interface VoiceStageProps {
  channel: Channel;
  serverName: string;
  participants: VoiceParticipant[];
  currentUserId: string;
  canConnect: boolean;
  canShareScreen: boolean;
  activeSession: ActiveVoiceSession | null;
  localScreen: MediaStream | null;
  remoteScreens: Record<string, MediaStream>;
  onJoin: () => void;
  onLeave: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleScreenShare: () => void;
  onOpenMobileNav: () => void;
  showMemberToggle?: boolean;
  memberSidebarOpen?: boolean;
  onToggleMembers?: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
}

const ScreenPreview: React.FC<{ stream: MediaStream; label: string }> = ({ stream, label }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative rounded-xl overflow-hidden bg-black border border-[var(--border-strong)] aspect-video">
      <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />
      <span className="absolute bottom-2.5 left-2.5 px-2 py-1 rounded-md bg-black/75 text-[11px] font-medium text-white">
        {label}
      </span>
    </div>
  );
};

export const VoiceStage: React.FC<VoiceStageProps> = ({
  channel,
  serverName,
  participants,
  currentUserId,
  canConnect,
  canShareScreen,
  activeSession,
  localScreen,
  remoteScreens,
  onJoin,
  onLeave,
  onToggleMute,
  onToggleDeafen,
  onToggleScreenShare,
  onOpenMobileNav,
  showMemberToggle,
  memberSidebarOpen,
  onToggleMembers,
  unreadNotificationsCount = 0,
  onOpenNotifications,
}) => {
  const inThisRoom = activeSession?.channelId === channel.id;
  const screenEntries = Object.entries(remoteScreens);

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[var(--bg-canvas)]">
      <header className="h-12 shrink-0 px-3 sm:px-4 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation"
            className="lg:hidden w-10 h-10 -ml-1 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <Menu className="w-5 h-5" />
          </button>
          <Volume2 className="w-4 h-4 text-[var(--ember-accent-text)] shrink-0" />
          <h2 className="font-display font-semibold text-[15px] text-[var(--text-primary)] truncate">
            {channel.name}
          </h2>
          <span className="hidden sm:inline text-[var(--border-strong)]" aria-hidden="true">·</span>
          <span className="hidden sm:inline text-xs text-[var(--text-muted)] truncate">
            {serverName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs font-mono text-[var(--text-muted)] whitespace-nowrap mr-1">
            {participants.length} connected
          </span>
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              title="Notifications"
              aria-label="Notifications"
              className="relative w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--ember-accent)]" />
              )}
            </button>
          )}
          {showMemberToggle && onToggleMembers && (
            <button
              type="button"
              onClick={onToggleMembers}
              title="Toggle member sidebar"
              aria-label="Toggle member sidebar"
              className={`hidden md:flex w-8 h-8 rounded-md items-center justify-center transition-colors ${
                memberSidebarOpen
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Users className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto ember-scroll px-5 py-6 flex flex-col gap-6">
        {activeSession?.error && inThisRoom && (
          <div className="max-w-2xl mx-auto w-full flex items-start gap-2.5 px-4 py-3 rounded-lg bg-amber-950/40 border border-amber-900/60 text-xs text-amber-200">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>{activeSession.error}</span>
          </div>
        )}

        {/* Active Screen Shares */}
        {inThisRoom && (localScreen || screenEntries.length > 0) && (
          <div className="max-w-5xl mx-auto w-full grid grid-cols-1 md:grid-cols-2 gap-4">
            {localScreen && <ScreenPreview stream={localScreen} label="Your screen" />}
            {screenEntries.map(([uid, stream]) => {
              const p = participants.find((item) => item.userId === uid);
              return (
                <ScreenPreview
                  key={uid}
                  stream={stream}
                  label={`${p?.user?.displayName || 'Participant'}’s screen`}
                />
              );
            })}
          </div>
        )}

        {/* Participants Grid */}
        {participants.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center max-w-md mx-auto py-12">
            <div className="w-14 h-14 rounded-2xl bg-[var(--ember-accent-soft)] flex items-center justify-center mb-4">
              <Volume2 className="w-6 h-6 text-[var(--ember-accent-text)]" />
            </div>
            <h3 className="font-display text-2xl font-semibold text-[var(--text-primary)]">
              {channel.name}
            </h3>
            <p className="text-sm text-[var(--text-muted)] mt-1.5">
              {channel.topic || 'No one is in this voice room yet. Hop in to start talking or share your screen.'}
            </p>
            <button
              type="button"
              disabled={!canConnect}
              onClick={onJoin}
              className="mt-5 px-5 py-2.5 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-50 text-white text-sm font-medium transition-colors"
            >
              Join voice room
            </button>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto w-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {participants.map((p) => {
              const name = p.user?.displayName || 'Member';
              const isSelf = p.userId === currentUserId;
              const isSpeaking = p.speaking && !p.muted;
              return (
                <div
                  key={p.userId}
                  className={`p-5 rounded-2xl bg-[var(--bg-elevated)] border flex flex-col items-center text-center gap-3 transition-colors ${
                    isSpeaking ? 'border-emerald-500/75' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div
                    className={`rounded-full p-1 transition-colors ${
                      isSpeaking ? 'bg-emerald-500/18' : 'bg-transparent'
                    }`}
                  >
                    <Avatar name={name} src={p.user?.avatarUrl} size="xl" />
                  </div>
                  <div className="min-w-0 w-full">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                      {name} {isSelf && <span className="text-[11px] text-[var(--text-muted)]">(you)</span>}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {p.user?.gameActivity?.title
                        ? `Playing ${p.user.gameActivity.title}${
                            formatPlaytime(p.user.gameActivity.startedAt)
                              ? ` · ${formatPlaytime(p.user.gameActivity.startedAt)}`
                              : ''
                          }`
                        : p.sharingScreen
                          ? 'Sharing screen'
                          : p.deafened
                            ? 'Deafened'
                            : p.muted
                              ? 'Muted'
                              : isSpeaking
                                ? 'Speaking'
                                : 'Connected'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-[var(--text-muted)]">
                    {p.muted && <MicOff className="w-3.5 h-3.5 text-red-400" />}
                    {p.deafened && <HeadphoneOff className="w-3.5 h-3.5 text-red-400" />}
                    {p.sharingScreen && <MonitorUp className="w-3.5 h-3.5 text-[var(--ember-accent-text)]" />}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p
          className="mt-auto text-center text-[11px] text-[var(--text-muted)]"
          title="Peer-to-peer WebRTC audio and screen sharing via EMBER signaling. Direct connections use public STUN; restrictive corporate or mobile NATs may require a TURN relay."
        >
          Direct peer-to-peer audio · Screen sharing ready
        </p>
      </div>

      {/* Bottom Voice Control Dock */}
      <div className="shrink-0 px-3 sm:px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-wrap items-center justify-center gap-2 pb-safe">
        {inThisRoom ? (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              title={activeSession.muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`h-10 px-4 rounded-lg inline-flex items-center gap-2 text-xs font-medium border transition-colors ${
                activeSession.muted
                  ? 'bg-[var(--ember-danger-surface)] border-[var(--ember-danger-border)] text-[var(--ember-danger-text)]'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {activeSession.muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{activeSession.muted ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleDeafen}
              title={activeSession.deafened ? 'Undeafen audio' : 'Deafen audio'}
              className={`h-10 px-4 rounded-lg inline-flex items-center gap-2 text-xs font-medium border transition-colors ${
                activeSession.deafened
                  ? 'bg-[var(--ember-danger-surface)] border-[var(--ember-danger-border)] text-[var(--ember-danger-text)]'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {activeSession.deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
              <span>{activeSession.deafened ? 'Undeafen' : 'Deafen'}</span>
            </button>

            <button
              type="button"
              disabled={!canShareScreen}
              onClick={() => void onToggleScreenShare()}
              title="Share screen"
              className={`h-10 px-4 rounded-lg inline-flex items-center gap-2 text-xs font-medium border transition-colors disabled:opacity-40 ${
                activeSession.sharingScreen
                  ? 'bg-[var(--ember-accent-soft)] border-[var(--ember-accent)] text-[var(--ember-accent-text)]'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {activeSession.sharingScreen ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
              <span className="hidden sm:inline">{activeSession.sharingScreen ? 'Stop share' : 'Share screen'}</span>
            </button>

            <button
              type="button"
              onClick={onLeave}
              className="h-10 px-4 rounded-lg inline-flex items-center gap-2 text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white transition-colors"
            >
              <PhoneOff className="w-4 h-4" />
              <span>Leave</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!canConnect}
            onClick={onJoin}
            className="h-10 px-6 rounded-lg inline-flex items-center gap-2 text-xs font-medium bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-40 text-white transition-colors"
          >
            <Volume2 className="w-4 h-4" />
            <span>Join voice room</span>
          </button>
        )}
      </div>
    </div>
  );
};
