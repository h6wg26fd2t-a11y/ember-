import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceParticipant } from '../types/ember.ts';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export interface ActiveVoiceSession {
  channelId: string;
  serverId: string;
  channelName: string;
  muted: boolean;
  deafened: boolean;
  sharingScreen: boolean;
  speaking: boolean;
  error: string | null;
}

interface SignalPayload {
  type: 'offer' | 'answer' | 'candidate';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export function useVoiceRoom(
  wsRef: React.MutableRefObject<WebSocket | null>,
  currentUserId: string | undefined
) {
  const [session, setSession] = useState<ActiveVoiceSession | null>(null);
  const [remoteScreens, setRemoteScreens] = useState<Record<string, MediaStream>>({});
  const [localScreen, setLocalScreen] = useState<MediaStream | null>(null);

  const localAudioRef = useRef<MediaStream | null>(null);
  const localScreenRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const sessionRef = useRef<ActiveVoiceSession | null>(null);
  const analyserIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  sessionRef.current = session;

  const emitWs = useCallback(
    (event: string, payload: Record<string, unknown>) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event, payload }));
      }
    },
    [wsRef]
  );

  const cleanupPeer = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerId);
    }
    const el = audioElsRef.current.get(peerId);
    if (el) {
      el.pause();
      el.srcObject = null;
      audioElsRef.current.delete(peerId);
    }
    setRemoteScreens((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const teardownLocal = useCallback(() => {
    if (analyserIntervalRef.current) {
      clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (localAudioRef.current) {
      localAudioRef.current.getTracks().forEach((t) => t.stop());
      localAudioRef.current = null;
    }
    if (localScreenRef.current) {
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
    }
    setLocalScreen(null);
    for (const peerId of Array.from(peersRef.current.keys())) {
      cleanupPeer(peerId);
    }
  }, [cleanupPeer]);

  const createPeerConnection = useCallback(
    (peerId: string, channelId: string) => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peersRef.current.set(peerId, pc);

      if (localAudioRef.current) {
        localAudioRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localAudioRef.current!);
        });
      }
      if (localScreenRef.current) {
        localScreenRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localScreenRef.current!);
        });
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          emitWs('voice:signal', {
            channelId,
            targetUserId: peerId,
            signal: { type: 'candidate', candidate: e.candidate.toJSON() },
          });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (!stream) return;
        if (e.track.kind === 'audio') {
          let audioEl = audioElsRef.current.get(peerId);
          if (!audioEl) {
            audioEl = new Audio();
            audioEl.autoplay = true;
            audioElsRef.current.set(peerId, audioEl);
          }
          audioEl.srcObject = stream;
          audioEl.muted = Boolean(sessionRef.current?.deafened);
          void audioEl.play().catch(() => undefined);
        } else if (e.track.kind === 'video') {
          setRemoteScreens((prev) => ({ ...prev, [peerId]: stream }));
          e.track.onended = () => {
            setRemoteScreens((prev) => {
              const next = { ...prev };
              delete next[peerId];
              return next;
            });
          };
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          cleanupPeer(peerId);
        }
      };

      return pc;
    },
    [cleanupPeer, emitWs]
  );

  const handlePeersList = useCallback(
    async (channelId: string, peers: VoiceParticipant[]) => {
      for (const p of peers) {
        if (p.userId === currentUserId) continue;
        const pc = createPeerConnection(p.userId, channelId);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          emitWs('voice:signal', {
            channelId,
            targetUserId: p.userId,
            signal: { type: 'offer', sdp: offer },
          });
        } catch {
          // ignore transient offer error
        }
      }
    },
    [createPeerConnection, currentUserId, emitWs]
  );

  const handleSignal = useCallback(
    async (channelId: string, fromUserId: string, signal: SignalPayload) => {
      if (!sessionRef.current || sessionRef.current.channelId !== channelId) return;
      const pc = createPeerConnection(fromUserId, channelId);
      try {
        if (signal.type === 'offer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          emitWs('voice:signal', {
            channelId,
            targetUserId: fromUserId,
            signal: { type: 'answer', sdp: answer },
          });
        } else if (signal.type === 'answer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        } else if (signal.type === 'candidate' && signal.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        }
      } catch {
        // ignore stale ICE/SDP race
      }
    },
    [createPeerConnection, emitWs]
  );

  const syncSpeakingEnergy = useCallback(
    (stream: MediaStream, channelId: string) => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let lastSpeaking = false;

        analyserIntervalRef.current = setInterval(() => {
          const cur = sessionRef.current;
          if (!cur || cur.muted || cur.deafened) {
            if (lastSpeaking) {
              lastSpeaking = false;
              setSession((prev) => (prev ? { ...prev, speaking: false } : null));
              emitWs('voice:state', { channelId, speaking: false });
            }
            return;
          }
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          const isSpeaking = avg > 22;
          if (isSpeaking !== lastSpeaking) {
            lastSpeaking = isSpeaking;
            setSession((prev) => (prev ? { ...prev, speaking: isSpeaking } : null));
            emitWs('voice:state', { channelId, speaking: isSpeaking });
          }
        }, 160);
      } catch {
        // Web Audio speaking detection is optional
      }
    },
    [emitWs]
  );

  const joinRoom = useCallback(
    async (
      serverId: string,
      channelId: string,
      channelName: string,
      options?: { muted?: boolean; deafened?: boolean }
    ) => {
      if (sessionRef.current?.channelId === channelId) return;
      teardownLocal();

      let micError: string | null = null;
      const startDeafened = Boolean(options?.deafened);
      let startMuted = Boolean(options?.muted) || startDeafened;

      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
          stream.getAudioTracks().forEach((t) => {
            t.enabled = !startMuted && !startDeafened;
          });
          localAudioRef.current = stream;
          syncSpeakingEnergy(stream, channelId);
        } catch {
          micError = 'Microphone access unavailable — joined in listen-only mode.';
          startMuted = true;
        }
      } else {
        micError = 'This browser does not expose microphone capture — listen-only mode.';
        startMuted = true;
      }

      setSession({
        channelId,
        serverId,
        channelName,
        muted: startMuted,
        deafened: startDeafened,
        sharingScreen: false,
        speaking: false,
        error: micError,
      });

      emitWs('voice:join', { channelId });
      if (startMuted || startDeafened) {
        emitWs('voice:state', { channelId, muted: startMuted, deafened: startDeafened });
      }
    },
    [emitWs, syncSpeakingEnergy, teardownLocal]
  );

  const leaveRoom = useCallback(() => {
    teardownLocal();
    setSession(null);
    emitWs('voice:leave', {});
  }, [emitWs, teardownLocal]);

  const toggleMute = useCallback(() => {
    setSession((prev) => {
      if (!prev) return null;
      const nextMuted = !prev.muted;
      localAudioRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted && !prev.deafened;
      });
      emitWs('voice:state', { channelId: prev.channelId, muted: nextMuted });
      return { ...prev, muted: nextMuted, speaking: nextMuted ? false : prev.speaking };
    });
  }, [emitWs]);

  const toggleDeafen = useCallback(() => {
    setSession((prev) => {
      if (!prev) return null;
      const nextDeafened = !prev.deafened;
      for (const el of audioElsRef.current.values()) {
        el.muted = nextDeafened;
      }
      localAudioRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !nextDeafened && !prev.muted;
      });
      emitWs('voice:state', {
        channelId: prev.channelId,
        deafened: nextDeafened,
        muted: nextDeafened ? true : prev.muted,
      });
      return { ...prev, deafened: nextDeafened, muted: nextDeafened ? true : prev.muted };
    });
  }, [emitWs]);

  const toggleScreenShare = useCallback(async () => {
    const cur = sessionRef.current;
    if (!cur) return;

    if (localScreenRef.current) {
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
      setLocalScreen(null);
      setSession((prev) => (prev ? { ...prev, sharingScreen: false } : null));
      emitWs('voice:state', { channelId: cur.channelId, sharingScreen: false });
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setSession((prev) =>
        prev ? { ...prev, error: 'Screen sharing is not supported in this browser.' } : null
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      localScreenRef.current = displayStream;
      setLocalScreen(displayStream);
      const videoTrack = displayStream.getVideoTracks()[0];

      for (const [peerId, pc] of peersRef.current.entries()) {
        pc.addTrack(videoTrack, displayStream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        emitWs('voice:signal', {
          channelId: cur.channelId,
          targetUserId: peerId,
          signal: { type: 'offer', sdp: offer },
        });
      }

      videoTrack.onended = () => {
        localScreenRef.current = null;
        setLocalScreen(null);
        setSession((prev) => (prev ? { ...prev, sharingScreen: false } : null));
        emitWs('voice:state', { channelId: cur.channelId, sharingScreen: false });
      };

      setSession((prev) => (prev ? { ...prev, sharingScreen: true, error: null } : null));
      emitWs('voice:state', { channelId: cur.channelId, sharingScreen: true });
    } catch {
      // user canceled screen picker
    }
  }, [emitWs]);

  const stopScreenShare = useCallback(() => {
    if (localScreenRef.current) {
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
    }
    setLocalScreen(null);
    setSession((prev) => (prev && prev.sharingScreen ? { ...prev, sharingScreen: false } : prev));
  }, []);

  useEffect(() => {
    return () => {
      teardownLocal();
    };
  }, [teardownLocal]);

  return {
    session,
    remoteScreens,
    localScreen,
    joinRoom,
    leaveRoom,
    toggleMute,
    toggleDeafen,
    toggleScreenShare,
    stopScreenShare,
    handlePeersList,
    handleSignal,
    cleanupPeer,
  };
}
