import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Hash,
  Lock,
  Search,
  Users,
  Send,
  Paperclip,
  Smile,
  Reply,
  Pencil,
  Trash2,
  X,
  FileText,
  Download,
  Menu,
  ArrowUp,
  Check,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  Square,
  Pin,
  Megaphone,
  Play,
  Pause,
  Bell,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { api, ApiError } from '../lib/api.ts';
import {
  formatCompactTime,
  formatDuration,
  formatFileSize,
  formatRelativeTime,
} from '../lib/permissions.ts';
import {
  QUICK_EMOJIS,
  type AuthUser,
  type ChannelKind,
  type Message,
  type MessageAttachment,
  type SmartRoomMode,
  type TypingEvent,
} from '../types/ember.ts';

interface ChatAreaProps {
  currentUser: AuthUser;
  scopeType: 'channel' | 'dm';
  scopeId: string;
  title: string;
  subtitle?: string;
  channelKind?: ChannelKind;
  smartMode?: SmartRoomMode;
  isPrivate?: boolean;
  isGroup?: boolean;
  canSend: boolean;
  canUpload: boolean;
  canManageMessages: boolean;
  canPinMessages?: boolean;
  messages: Message[];
  loading: boolean;
  typingUsers: TypingEvent[];
  showMemberToggle?: boolean;
  memberSidebarOpen?: boolean;
  onToggleMembers?: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
  onOpenMobileNav: () => void;
  onTypingChange: (active: boolean) => void;
  onMessageCreated: (msg: Message) => void;
  onMessageUpdated: (msg: Message) => void;
  onMessageDeleted: (messageId: string) => void;
  onReactionsUpdated: (messageId: string, reactions: Message['reactions']) => void;
  onOpenProfile?: (userId: string) => void;
}

const VoiceMessagePlayer: React.FC<{ attachment: MessageAttachment }> = ({ attachment }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(attachment.durationSec || 0);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play().catch(() => undefined);
    }
  };

  const progress = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] max-w-xs w-full">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className="w-8 h-8 rounded-full bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white flex items-center justify-center shrink-0 transition-colors"
      >
        {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
      </button>
      <div className="flex-1 min-w-0 space-y-1">
        <div
          className="h-1.5 rounded-full bg-[var(--bg-active)] overflow-hidden cursor-pointer"
          onClick={(e) => {
            const el = audioRef.current;
            if (!el || !duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            el.currentTime = ((e.clientX - rect.left) / rect.width) * duration;
          }}
        >
          <div className="h-full bg-[var(--ember-accent)] transition-[width]" style={{ width: `${progress}%` }} />
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
          <span>Voice note</span>
          <span>
            {formatDuration(current)} / {formatDuration(duration)}
          </span>
        </div>
      </div>
      <audio
        ref={audioRef}
        src={attachment.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
      />
    </div>
  );
};

export const ChatArea: React.FC<ChatAreaProps> = ({
  currentUser,
  scopeType,
  scopeId,
  title,
  subtitle,
  channelKind = 'text',
  smartMode = 'none',
  isPrivate = false,
  isGroup = false,
  canSend,
  canUpload,
  canManageMessages,
  canPinMessages = false,
  messages,
  loading,
  typingUsers,
  showMemberToggle = false,
  memberSidebarOpen = false,
  onToggleMembers,
  unreadNotificationsCount = 0,
  onOpenNotifications,
  onOpenMobileNav,
  onTypingChange,
  onMessageCreated,
  onMessageUpdated,
  onMessageDeleted,
  onReactionsUpdated,
  onOpenProfile,
}) => {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [emojiMenuId, setEmojiMenuId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Message[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Voice message recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const density = currentUser.settings.appearance.density;
  const fontScaleClass =
    currentUser.settings.appearance.fontScale === 'sm'
      ? 'text-[13px]'
      : currentUser.settings.appearance.fontScale === 'lg'
        ? 'text-[15.5px]'
        : 'text-[14.25px]';

  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned), [messages]);

  useEffect(() => {
    setDraft('');
    setAttachments([]);
    setReplyTo(null);
    setEditingId(null);
    setEmojiMenuId(null);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults(null);
    setPinsOpen(false);
    setError(null);
    setConfirmDeleteId(null);
  }, [scopeType, scopeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, scopeId]);

  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.getMessages(scopeType, scopeId, searchQuery.trim());
        setSearchResults(res.messages);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [searchOpen, searchQuery, scopeType, scopeId]);

  const stopRecordingCleanup = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    recorderRef.current = null;
    setRecording(false);
    setRecordSeconds(0);
  };

  useEffect(() => {
    return () => stopRecordingCleanup();
  }, []);

  const startVoiceRecording = async () => {
    if (!canSend || !canUpload || recording) return;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice message recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/ogg')
            ? 'audio/ogg'
            : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      const startedAt = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(recordChunksRef.current, { type: mime });
        stopRecordingCleanup();
        if (blob.size === 0) return;
        setUploading(true);
        try {
          const att = await api.uploadFile(blob, { name: `voice-note-${Date.now()}.webm`, durationSec });
          const sent = await api.sendMessage(scopeType, scopeId, {
            content: '',
            attachments: [att],
            replyToId: replyTo?.id || null,
          });
          setReplyTo(null);
          onMessageCreated(sent.message);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : 'Could not send voice note.');
        } finally {
          setUploading(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError('Microphone permission is required to record a voice message.');
    }
  };

  const stopAndSendVoice = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const cancelVoiceRecording = () => {
    if (recorderRef.current) {
      recorderRef.current.onstop = null;
      if (recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    }
    stopRecordingCleanup();
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (val.trim()) {
      onTypingChange(true);
      typingTimerRef.current = setTimeout(() => onTypingChange(false), 2600);
    } else {
      onTypingChange(false);
    }
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!canUpload) return;
    setError(null);
    const list = Array.from(files).slice(0, 6 - attachments.length);
    if (list.length === 0) return;
    setUploading(true);
    try {
      for (const file of list) {
        const att = await api.uploadFile(file);
        setAttachments((prev) => [...prev, att]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSend = async () => {
    if (!canSend || sending || uploading) return;
    const content = draft.trim();
    if (!content && attachments.length === 0) return;
    setSending(true);
    setError(null);
    onTypingChange(false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    try {
      const res = await api.sendMessage(scopeType, scopeId, {
        content,
        attachments,
        replyToId: replyTo?.id || null,
      });
      setDraft('');
      setAttachments([]);
      setReplyTo(null);
      onMessageCreated(res.message);
      composerRef.current?.focus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleTogglePin = async (messageId: string) => {
    try {
      const res = await api.togglePinMessage(messageId);
      onMessageUpdated(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update pin.');
    }
  };

  const handleSaveEdit = async (messageId: string) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    try {
      const res = await api.editMessage(messageId, trimmed);
      onMessageUpdated(res.message);
      setEditingId(null);
      setEditingText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update message.');
    }
  };

  const handleDelete = async (messageId: string) => {
    try {
      await api.deleteMessage(messageId);
      onMessageDeleted(messageId);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete message.');
    }
  };

  const handleReaction = async (messageId: string, emoji: string) => {
    setEmojiMenuId(null);
    try {
      const res = await api.toggleReaction(messageId, emoji);
      onReactionsUpdated(messageId, res.reactions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Reaction failed.');
    }
  };

  const groupedMessages = useMemo(() => {
    const list = searchResults !== null ? searchResults : messages;
    return list.map((msg, idx) => {
      const prev = list[idx - 1];
      const msgDate = new Date(msg.createdAt);
      const prevDate = prev ? new Date(prev.createdAt) : null;
      const showDayDivider = !prevDate || msgDate.toDateString() !== prevDate.toDateString();
      const isGrouped =
        Boolean(prev) &&
        !showDayDivider &&
        prev!.authorId === msg.authorId &&
        !msg.replyToId &&
        msgDate.getTime() - prevDate!.getTime() < 5 * 60 * 1000;
      return { msg, showDayDivider, isGrouped };
    });
  }, [messages, searchResults]);

  const scrollToMessage = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('bg-[var(--ember-accent-soft)]');
      setTimeout(() => el.classList.remove('bg-[var(--ember-accent-soft)]'), 1200);
    }
  };

  const activeTyping = typingUsers.filter((t) => t.userId !== currentUser.id && t.active);

  return (
    <div
      className="flex-1 flex flex-col min-w-0 h-full bg-[var(--bg-canvas)] relative"
      onDragOver={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (canUpload && e.dataTransfer.files?.length) void handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {dragActive && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 border-2 border-dashed border-[var(--ember-accent)] m-2 rounded-xl pointer-events-none">
          <div className="text-center space-y-2">
            <ImageIcon className="w-8 h-8 mx-auto text-[var(--ember-accent-text)]" />
            <p className="font-display text-base font-medium text-white">Drop files to attach</p>
            <p className="text-xs text-zinc-400">Images, voice clips, PDF, TXT, MD, CSV, or JSON</p>
          </div>
        </div>
      )}

      {/* Top Channel Header */}
      <header className="h-12 shrink-0 px-3 sm:px-4 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] pt-safe">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation"
            className="lg:hidden w-10 h-10 -ml-1 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-[var(--text-muted)] shrink-0">
            {scopeType === 'channel' ? (
              channelKind === 'announcement' ? (
                <Megaphone className="w-4 h-4 text-[var(--ember-accent-text)]" />
              ) : isPrivate ? (
                <Lock className="w-4 h-4 text-[var(--ember-accent-text)]" />
              ) : (
                <Hash className="w-4 h-4" />
              )
            ) : isGroup ? (
              <Users className="w-4 h-4" />
            ) : (
              <MessageSquare className="w-4 h-4" />
            )}
          </span>
          <h2 className="font-display font-semibold text-[15px] text-[var(--text-primary)] truncate whitespace-nowrap">
            {title}
          </h2>
          {smartMode !== 'none' && (
            <span className="hidden md:inline text-[11px] text-[var(--ember-accent-text)] whitespace-nowrap">
              · {smartMode === 'lfg' ? 'Looking for group' : `Smart Room (${smartMode})`}
            </span>
          )}
          {subtitle && (
            <>
              <span className="hidden sm:inline text-[var(--border-strong)]" aria-hidden="true">·</span>
              <p className="hidden sm:block text-xs text-[var(--text-muted)] truncate max-w-md">
                {subtitle}
              </p>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setPinsOpen((v) => !v)}
            title="Pinned messages"
            className={`relative w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
              pinsOpen
                ? 'bg-[var(--ember-accent-soft)] text-[var(--ember-accent-text)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Pin className="w-4 h-4" />
            {pinnedMessages.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--ember-accent)]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) {
                setSearchQuery('');
                setSearchResults(null);
              }
            }}
            title="Search messages"
            aria-label="Search messages"
            className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
              searchOpen
                ? 'bg-[var(--ember-accent-soft)] text-[var(--ember-accent-text)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Search className="w-4 h-4" />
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
          {showMemberToggle && onToggleMembers && (
            <button
              type="button"
              onClick={onToggleMembers}
              title="Toggle member & activity sidebar"
              aria-label="Toggle member list"
              className={`hidden md:flex w-8 h-8 rounded-md items-center justify-center transition-colors ${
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

      {/* Pinned Messages Panel */}
      {pinsOpen && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-3 max-h-60 overflow-y-auto ember-scroll">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Pinned messages · {pinnedMessages.length}
            </span>
            <button type="button" onClick={() => setPinsOpen(false)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {pinnedMessages.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No pinned messages yet in this conversation.</p>
          ) : (
            <div className="space-y-2">
              {pinnedMessages.map((pm) => (
                <button
                  key={pm.id}
                  type="button"
                  onClick={() => {
                    setPinsOpen(false);
                    scrollToMessage(pm.id);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                >
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {pm.author?.displayName || 'Unknown'} · {formatRelativeTime(pm.createdAt)}
                  </p>
                  <p className="text-xs text-[var(--text-primary)] mt-0.5 truncate">
                    {pm.content || (pm.attachments.some((a) => a.isAudio) ? 'Voice message' : 'Attachment')}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Search Bar */}
      {searchOpen && (
        <div className="shrink-0 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search messages in ${title}…`}
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {searching && <span className="text-xs text-[var(--text-muted)]">Searching…</span>}
          {searchResults !== null && !searching && (
            <span className="text-xs text-[var(--text-muted)] font-mono">{searchResults.length} found</span>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
              setSearchResults(null);
            }}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto ember-scroll px-4 sm:px-5 py-4">
        {loading ? (
          <div className="space-y-4 py-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-start gap-3 animate-pulse">
                <div className="w-9 h-9 rounded-full bg-[var(--bg-elevated)] shrink-0" />
                <div className="space-y-2 flex-1 max-w-md">
                  <div className="h-3 w-28 rounded bg-[var(--bg-elevated)]" />
                  <div className="h-3 w-full rounded bg-[var(--bg-elevated)]" />
                </div>
              </div>
            ))}
          </div>
        ) : groupedMessages.length === 0 ? (
          <div className="h-full flex flex-col justify-end pb-8 max-w-lg">
            <div className="w-12 h-12 rounded-2xl bg-[var(--ember-accent-soft)] flex items-center justify-center mb-4">
              {channelKind === 'announcement' ? (
                <Megaphone className="w-5 h-5 text-[var(--ember-accent-text)]" />
              ) : isPrivate ? (
                <Lock className="w-5 h-5 text-[var(--ember-accent-text)]" />
              ) : (
                <Hash className="w-5 h-5 text-[var(--ember-accent-text)]" />
              )}
            </div>
            <h3 className="font-display text-2xl font-semibold text-[var(--text-primary)]">
              {searchResults !== null ? 'No matching messages' : scopeType === 'channel' ? `Welcome to #${title}` : title}
            </h3>
            <p className="text-sm text-[var(--text-muted)] mt-1.5 leading-relaxed">
              {searchResults !== null
                ? `Nothing matched “${searchQuery}”.`
                : subtitle || 'Start the conversation below with text, images, files, or a voice note.'}
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {groupedMessages.map(({ msg, showDayDivider, isGrouped }) => {
              const authorName = msg.author?.displayName || 'Unknown user';
              const isOwn = msg.authorId === currentUser.id;
              const isEditing = editingId === msg.id;
              const dayLabel = new Date(msg.createdAt).toLocaleDateString([], {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              });

              return (
                <React.Fragment key={msg.id}>
                  {showDayDivider && (
                    <div className="flex items-center gap-3 my-4 select-none">
                      <div className="flex-1 h-px bg-[var(--border-subtle)]" />
                      <span className="text-[11px] font-medium text-[var(--text-muted)] whitespace-nowrap">
                        {dayLabel}
                      </span>
                      <div className="flex-1 h-px bg-[var(--border-subtle)]" />
                    </div>
                  )}

                  <div
                    id={`msg-${msg.id}`}
                    className={`group relative rounded-lg px-2 sm:px-3 transition-colors hover:bg-[var(--bg-hover)]/60 ${
                      density === 'compact'
                        ? isGrouped ? 'py-0.5' : 'pt-1.5 pb-0.5 mt-1'
                        : isGrouped ? 'py-0.5' : 'pt-2.5 pb-1 mt-1.5'
                    }`}
                  >
                    {!isEditing && (
                      <div className="hidden group-hover:flex focus-within:flex items-center gap-0.5 absolute -top-3.5 right-3 z-10 px-1 py-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] ember-shadow-popover">
                        <button
                          type="button"
                          onClick={() => setEmojiMenuId(emojiMenuId === msg.id ? null : msg.id)}
                          title="Add reaction"
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Smile className="w-3.5 h-3.5" />
                        </button>
                        {canSend && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(msg);
                              composerRef.current?.focus();
                            }}
                            title="Reply"
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(scopeType === 'dm' || canPinMessages || canManageMessages) && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(msg.id)}
                            title={msg.pinned ? 'Unpin message' : 'Pin message'}
                            className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] ${
                              msg.pinned ? 'text-[var(--ember-accent-text)]' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isOwn && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(msg.id);
                              setEditingText(msg.content);
                            }}
                            title="Edit message"
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(isOwn || canManageMessages) && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(msg.id)}
                            title="Delete message"
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-red-950/60 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {emojiMenuId === msg.id && (
                      <div className="absolute right-3 top-6 z-20 flex items-center gap-1 p-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] ember-shadow-popover ember-scale-in">
                        {QUICK_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void handleReaction(msg.id, emoji)}
                            className="w-7 h-7 rounded-md hover:bg-[var(--bg-hover)] text-sm flex items-center justify-center transition-transform hover:scale-110"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}

                    {msg.replyPreview && (
                      <button
                        type="button"
                        onClick={() => scrollToMessage(msg.replyPreview!.id)}
                        className="flex items-center gap-2 ml-11 mb-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] max-w-full truncate"
                      >
                        <ArrowUp className="w-3 h-3 shrink-0 rotate-45 text-[var(--ember-accent-text)]" />
                        <span className="font-medium text-[var(--text-secondary)] shrink-0">
                          {msg.replyPreview.authorName}
                        </span>
                        <span className="truncate">{msg.replyPreview.content || 'Attachment'}</span>
                      </button>
                    )}

                    <div className="flex items-start gap-3">
                      {isGrouped ? (
                        <span className="w-9 shrink-0 text-[10px] font-mono text-[var(--text-muted)] opacity-0 group-hover:opacity-100 text-right pt-1 select-none">
                          {formatCompactTime(msg.createdAt)}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => msg.author && onOpenProfile?.(msg.author.id)}
                          className="shrink-0 mt-0.5 rounded-full"
                        >
                          <Avatar name={authorName} src={msg.author?.avatarUrl} size="md" />
                        </button>
                      )}

                      <div className="min-w-0 flex-1">
                        {!isGrouped && (
                          <div className="flex items-baseline gap-2 mb-0.5">
                            <button
                              type="button"
                              onClick={() => msg.author && onOpenProfile?.(msg.author.id)}
                              className="text-sm font-semibold text-[var(--text-primary)] hover:underline truncate"
                            >
                              {authorName}
                            </button>
                            <span className="text-[11px] font-mono text-[var(--text-muted)] whitespace-nowrap">
                              {formatRelativeTime(msg.createdAt)}
                            </span>
                            {msg.pinned && (
                              <span className="text-[11px] text-[var(--ember-accent-text)] whitespace-nowrap">
                                · Pinned
                              </span>
                            )}
                            {msg.editedAt && (
                              <span className="text-[11px] text-[var(--text-muted)]">(edited)</span>
                            )}
                          </div>
                        )}

                        {isEditing ? (
                          <div className="space-y-2 py-1">
                            <textarea
                              rows={2}
                              autoFocus
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  void handleSaveEdit(msg.id);
                                } else if (e.key === 'Escape') {
                                  setEditingId(null);
                                }
                              }}
                              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--ember-accent)] text-sm text-[var(--text-primary)] resize-none"
                            />
                            <div className="flex items-center gap-2 text-xs">
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(msg.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--ember-accent)] text-white font-medium"
                              >
                                <Check className="w-3 h-3" />
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-2.5 py-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {msg.content && (
                              <p className={`${fontScaleClass} leading-[1.58] text-[var(--text-primary)]/95 whitespace-pre-wrap break-words`}>
                                {msg.content}
                              </p>
                            )}

                            {msg.attachments.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-2">
                                {msg.attachments.map((att) =>
                                  att.isAudio ? (
                                    <VoiceMessagePlayer key={att.id} attachment={att} />
                                  ) : att.isImage ? (
                                    <button
                                      key={att.id}
                                      type="button"
                                      onClick={() => setLightboxUrl(att.url)}
                                      className="block rounded-lg overflow-hidden border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors max-w-xs sm:max-w-sm"
                                    >
                                      <img
                                        src={att.url}
                                        alt={att.name}
                                        loading="lazy"
                                        referrerPolicy="no-referrer"
                                        className="max-h-64 w-auto object-cover"
                                      />
                                    </button>
                                  ) : (
                                    <a
                                      key={att.id}
                                      href={att.url}
                                      download={att.name}
                                      className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors max-w-xs"
                                    >
                                      <FileText className="w-4 h-4 text-[var(--ember-accent-text)] shrink-0" />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs font-medium text-[var(--text-primary)] truncate">{att.name}</p>
                                        <p className="text-[11px] font-mono text-[var(--text-muted)]">{formatFileSize(att.size)}</p>
                                      </div>
                                      <Download className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                    </a>
                                  )
                                )}
                              </div>
                            )}

                            {msg.reactions.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                {msg.reactions.map((r) => {
                                  const reacted = r.userIds.includes(currentUser.id);
                                  return (
                                    <button
                                      key={r.emoji}
                                      type="button"
                                      onClick={() => void handleReaction(msg.id, r.emoji)}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border transition-colors ${
                                        reacted
                                          ? 'bg-[var(--ember-accent-soft)] border-[var(--ember-accent)]/60 text-[var(--text-primary)]'
                                          : 'bg-[var(--bg-sidebar)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                                      }`}
                                    >
                                      <span>{r.emoji}</span>
                                      <span className="font-mono text-[11px]">{r.userIds.length}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}

                        {confirmDeleteId === msg.id && (
                          <div className="mt-2 inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
                            <span>Delete this message?</span>
                            <button type="button" onClick={() => void handleDelete(msg.id)} className="font-semibold hover:underline">
                              Delete
                            </button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 px-3 sm:px-5 pb-safe pt-1">
        {error && (
          <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)] text-xs text-[var(--ember-danger-text)]">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="hover:opacity-80">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {replyTo && (
          <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Reply className="w-3.5 h-3.5 text-[var(--ember-accent-text)] shrink-0" />
              <span className="text-[var(--text-muted)] shrink-0">Replying to</span>
              <span className="font-medium text-[var(--text-primary)] truncate">
                {replyTo.author?.displayName || 'Unknown'}
              </span>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div key={att.id} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs">
                {att.isImage ? (
                  <img src={att.url} alt={att.name} className="w-6 h-6 rounded object-cover" />
                ) : (
                  <FileText className="w-4 h-4 text-[var(--ember-accent-text)]" />
                )}
                <span className="max-w-[140px] truncate text-[var(--text-primary)]">{att.name}</span>
                <button type="button" onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {recording ? (
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[var(--ember-danger-surface)] border border-[var(--ember-danger-border)]">
            <div className="flex items-center gap-2.5 text-sm text-[var(--ember-danger-text)]">
              <Mic className="w-4 h-4 shrink-0" />
              <span className="font-medium">Recording voice note</span>
              <span className="font-mono text-xs opacity-90">{formatDuration(recordSeconds)}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cancelVoiceRecording}
                className="px-3 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={stopAndSendVoice}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] text-white text-xs font-medium"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Send</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-end gap-1.5 p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] transition-colors">
            <button
              type="button"
              disabled={!canSend || !canUpload || uploading}
              onClick={() => fileInputRef.current?.click()}
              title={canUpload ? 'Attach image or file' : 'Attachments disabled'}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 shrink-0 transition-colors"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav,application/pdf,text/plain,text/markdown,text/csv,application/json"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleUploadFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={!canSend || !canUpload || uploading}
              onClick={() => void startVoiceRecording()}
              title="Record voice message"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ember-accent-text)] disabled:opacity-40 shrink-0 transition-colors"
            >
              <Mic className="w-4 h-4" />
            </button>

            <textarea
              ref={composerRef}
              rows={1}
              disabled={!canSend}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                canSend
                  ? scopeType === 'channel'
                    ? `Message #${title}`
                    : `Message ${title}`
                  : channelKind === 'announcement'
                    ? 'Only moderators and admins can post announcements.'
                    : 'You do not have permission to send messages here.'
              }
              className="flex-1 max-h-36 py-2 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none leading-relaxed"
            />

            <button
              type="button"
              disabled={!canSend || sending || uploading || (!draft.trim() && attachments.length === 0)}
              onClick={() => void handleSend()}
              aria-label="Send message"
              className="w-9 h-9 rounded-lg flex items-center justify-center bg-[var(--ember-accent)] hover:bg-[var(--ember-accent-hover)] disabled:opacity-35 text-white shrink-0 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="h-5 mt-1 px-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>
            {uploading
              ? 'Uploading media…'
              : activeTyping.length > 0
                ? `${activeTyping.map((t) => t.displayName).slice(0, 3).join(', ')} ${activeTyping.length === 1 ? 'is' : 'are'} typing…`
                : ''}
          </span>
          <span className="hidden sm:inline">Enter to send · Shift+Enter for new line</span>
        </div>
      </div>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-lg bg-white/10 text-white hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Attachment preview"
            className="max-w-full max-h-[88vh] rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
