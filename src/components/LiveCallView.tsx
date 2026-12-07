import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Maximize2,
  Minimize2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  Send,
  ShieldCheck,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { AppLanguage, AvatarConfig, AvatarExpression } from '../shared/types';
import { computeRmsEnergy, float32ToPcm16Base64, LivePcmPlayer } from '../lib/pcmAudio';
import { DigitalHumanAvatar } from './DigitalHumanAvatar';

interface TranscriptEntry {
  id: string;
  speaker: 'user' | 'ai';
  text: string;
  timestamp: number;
}

interface LiveCallViewProps {
  mode: 'video' | 'voice';
  language: AppLanguage;
  avatarConfig: AvatarConfig;
  onExit: () => void;
}

export function LiveCallView({ mode, language, avatarConfig, onExit }: LiveCallViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<LivePcmPlayer | null>(null);
  const audioEnergyRef = useRef(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const frameTimeoutRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const userEndedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const isSpeakingRef = useRef(false);
  const netQualityRef = useRef<'good' | 'fair' | 'poor'>('good');

  const [callState, setCallState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(mode === 'video');
  const [screenEnabled, setScreenEnabled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [expression, setExpression] = useState<AvatarExpression>('neutral');
  const [durationSec, setDurationSec] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [textPrompt, setTextPrompt] = useState('');
  const [networkRttMs, setNetworkRttMs] = useState<number | null>(null);
  const [networkQuality, setNetworkQuality] = useState<'good' | 'fair' | 'poor'>('good');
  const [videoProfileLabel, setVideoProfileLabel] = useState<string>(mode === 'video' ? 'Standard (480x360)' : 'Audio Only');

  useEffect(() => {
    if (callState !== 'connected') return;
    const timer = window.setInterval(() => {
      setDurationSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [callState]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, []);

  function appendTranscript(speaker: 'user' | 'ai', text: string) {
    const clean = text.trim();
    if (!clean) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker && Date.now() - last.timestamp < 4000) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: `${last.text} ${clean}`.trim(), timestamp: Date.now() },
        ];
      }
      return [...prev, { id: `tr_${Date.now()}_${Math.random()}`, speaker, text: clean, timestamp: Date.now() }];
    });
  }

  function cleanupCall() {
    userEndedRef.current = true;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingIntervalRef.current) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (frameTimeoutRef.current) {
      window.clearTimeout(frameTimeoutRef.current);
      frameTimeoutRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close();
      inputAudioCtxRef.current = null;
    }
    [micStreamRef.current, camStreamRef.current, screenStreamRef.current].forEach((stream) => {
      stream?.getTracks().forEach((t) => t.stop());
    });
    micStreamRef.current = null;
    camStreamRef.current = null;
    screenStreamRef.current = null;
    playerRef.current?.dispose();
    playerRef.current = null;
    setIsAiSpeaking(false);
    isSpeakingRef.current = false;
    setNetworkRttMs(null);
    setExpression('neutral');
  }

  function connectLiveSocket(isReconnect = false) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/live?mode=${mode}&voice=${encodeURIComponent(
      avatarConfig.voice,
    )}&lang=${language}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data) as {
        type: string;
        ts?: number;
        data?: string;
        text?: string;
        error?: string;
      };
      if (msg.type === 'pong' && typeof msg.ts === 'number') {
        const rtt = Math.max(1, Date.now() - msg.ts);
        setNetworkRttMs(rtt);
        const q: 'good' | 'fair' | 'poor' = !navigator.onLine || rtt > 600 ? 'poor' : rtt > 250 ? 'fair' : 'good';
        netQualityRef.current = q;
        setNetworkQuality(q);
        setVideoProfileLabel(
          q === 'poor'
            ? 'Voice Priority (Video Paused)'
            : q === 'fair'
              ? 'Adaptive Low (320x240)'
              : mode === 'video'
                ? 'Adaptive HD (480x360)'
                : 'Low-Latency Audio',
        );
      } else if (msg.type === 'ready') {
        reconnectAttemptRef.current = 0;
        setCallState('connected');
        setExpression('listening');
        if (isReconnect) {
          setStatusMessage('');
        }
        // Start RTT ping loop
        if (pingIntervalRef.current) window.clearInterval(pingIntervalRef.current);
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
        pingIntervalRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          }
        }, 5000);
      } else if (msg.type === 'audio' && msg.data) {
        playerRef.current?.enqueuePcmBase64(msg.data);
      } else if (msg.type === 'interrupted') {
        playerRef.current?.interrupt();
      } else if (msg.type === 'inputTranscript' && msg.text) {
        appendTranscript('user', msg.text);
      } else if (msg.type === 'outputTranscript' && msg.text) {
        appendTranscript('ai', msg.text);
      } else if (msg.type === 'error') {
        setCallState('error');
        setStatusMessage(msg.error || 'Live session error.');
      }
    };

    ws.onerror = () => {
      // onclose handles auto-reconnect unless user explicitly ended call
    };

    ws.onclose = () => {
      if (pingIntervalRef.current) {
        window.clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }
      if (userEndedRef.current) {
        setCallState('idle');
        return;
      }
      if (reconnectAttemptRef.current < 3) {
        reconnectAttemptRef.current += 1;
        const delayMs = 800 * Math.pow(2, reconnectAttemptRef.current - 1);
        setCallState('reconnecting');
        setStatusMessage(
          language === 'bn'
            ? `নেটওয়ার্ক বিচ্ছিন্ন হয়েছে—স্বয়ংক্রিয়ভাবে পুনরায় যুক্ত হচ্ছে (${reconnectAttemptRef.current}/3)...`
            : `Connection dropped — reconnecting automatically (${reconnectAttemptRef.current}/3)...`,
        );
        reconnectTimerRef.current = window.setTimeout(() => {
          if (!userEndedRef.current) connectLiveSocket(true);
        }, delayMs);
      } else {
        setCallState('error');
        setStatusMessage('Live WebSocket connection lost after 3 reconnect attempts.');
      }
    };

    // Adaptive video frame streamer
    const scheduleNextFrame = () => {
      const q = netQualityRef.current;
      const intervalMs = q === 'poor' ? 2800 : q === 'fair' ? 2000 : 1100;
      frameTimeoutRef.current = window.setTimeout(() => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && netQualityRef.current !== 'poor') {
          const activeVideo =
            screenStreamRef.current && screenVideoRef.current?.readyState === 4
              ? screenVideoRef.current
              : camStreamRef.current && localVideoRef.current?.readyState === 4
                ? localVideoRef.current
                : null;
          if (activeVideo) {
            let canvas = captureCanvasRef.current;
            if (!canvas) {
              canvas = document.createElement('canvas');
              captureCanvasRef.current = canvas;
            }
            const targetW = q === 'fair' ? 320 : 480;
            const targetH = q === 'fair' ? 240 : 360;
            if (canvas.width !== targetW) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(activeVideo, 0, 0, canvas.width, canvas.height);
              const jpegQuality = q === 'fair' ? 0.45 : 0.65;
              const jpegBase64 = canvas.toDataURL('image/jpeg', jpegQuality).split(',')[1];
              if (jpegBase64) {
                wsRef.current.send(JSON.stringify({ video: jpegBase64 }));
              }
            }
          }
        }
        if (!userEndedRef.current) scheduleNextFrame();
      }, intervalMs);
    };

    if (frameTimeoutRef.current) window.clearTimeout(frameTimeoutRef.current);
    scheduleNextFrame();
  }

  async function startCall() {
    if (!consentChecked) {
      setStatusMessage(
        language === 'bn'
          ? 'কল শুরু করার আগে মাইক্রোফোন ও ক্যামেরা অনুমতি নিশ্চিত করুন।'
          : 'Please confirm microphone and camera permission before starting.',
      );
      return;
    }

    userEndedRef.current = false;
    reconnectAttemptRef.current = 0;
    setCallState('connecting');
    setStatusMessage('');
    setDurationSec(0);
    setTranscript([]);

    playerRef.current = new LivePcmPlayer({
      onEnergy: (e) => {
        audioEnergyRef.current = e;
      },
      onSpeakingChange: (speaking) => {
        isSpeakingRef.current = speaking;
        setIsAiSpeaking(speaking);
        setExpression(speaking ? 'speaking' : 'listening');
      },
    });

    try {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        micStreamRef.current = micStream;
        const audioCtx = new AudioContext({ sampleRate: 16000 });
        inputAudioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(micStream);
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        source.connect(processor);
        processor.connect(audioCtx.destination);

        processor.onaudioprocess = (event) => {
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          const track = micStreamRef.current?.getAudioTracks()[0];
          if (!track || !track.enabled) return;

          const inputData = event.inputBuffer.getChannelData(0);
          const rms = computeRmsEnergy(inputData);

          if (rms > 0.16 && isSpeakingRef.current) {
            playerRef.current?.interrupt();
          }

          if (rms > 0.025) {
            const b64 = float32ToPcm16Base64(inputData);
            wsRef.current.send(JSON.stringify({ audio: b64 }));
          }
        };
      } catch (micErr) {
        setMicEnabled(false);
        setStatusMessage(
          language === 'bn'
            ? 'মাইক্রোফোন পাওয়া যায়নি—লাইভ চ্যাট বক্সের মাধ্যমে টেক্সট পাঠাতে পারবেন।'
            : `Microphone unavailable (${micErr instanceof Error ? micErr.message : 'permission denied'}). You can still send live messages below.`,
        );
      }

      if (mode === 'video' && camEnabled) {
        await enableCameraStream();
      }

      connectLiveSocket(false);
    } catch (err) {
      setCallState('error');
      setStatusMessage(err instanceof Error ? err.message : 'Unable to start live call.');
    }
  }

  async function enableCameraStream() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
      camStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      setCamEnabled(true);
    } catch {
      setCamEnabled(false);
      setStatusMessage('Camera permission denied or camera not detected.');
    }
  }

  function toggleCamera() {
    if (camEnabled) {
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
      if (localVideoRef.current) localVideoRef.current.srcObject = null;
      setCamEnabled(false);
    } else {
      void enableCameraStream();
    }
  }

  function toggleMic() {
    const track = micStreamRef.current?.getAudioTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setMicEnabled(track.enabled);
    } else {
      setMicEnabled((prev) => !prev);
    }
  }

  async function toggleScreenShare() {
    if (screenEnabled) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
      setScreenEnabled(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = stream;
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
      }
      setScreenEnabled(true);
      stream.getVideoTracks()[0].onended = () => {
        setScreenEnabled(false);
        screenStreamRef.current = null;
      };
    } catch {
      setStatusMessage('Screen sharing was cancelled or is unsupported in this browser.');
    }
  }

  function handleInterrupt() {
    playerRef.current?.interrupt();
    setExpression('listening');
  }

  function handleSendLiveText(e: React.FormEvent) {
    e.preventDefault();
    const clean = textPrompt.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ text: clean }));
    appendTranscript('user', clean);
    setTextPrompt('');
    setExpression('thinking');
  }

  function toggleFullscreen() {
    if (!stageRef.current) return;
    if (!document.fullscreenElement) {
      void stageRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      void document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }

  function formatDuration(sec: number): string {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  return (
    <div ref={stageRef} className="flex flex-col h-full bg-[#050914] text-slate-100 p-4 lg:p-6 gap-4 overflow-hidden">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {mode === 'video'
              ? language === 'bn'
                ? 'রিয়েল-টাইম AI ভিডিও কল'
                : 'Real-Time AI Video Call'
              : language === 'bn'
                ? 'রিয়েল-টাইম AI ভয়েস কল'
                : 'Real-Time AI Voice Call'}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5 tabular-nums">
            <span>
              {callState === 'connected'
                ? 'Live WebSocket Connected'
                : callState === 'reconnecting'
                  ? 'Reconnecting Live...'
                  : callState === 'connecting'
                    ? 'Connecting to Gemini Live...'
                    : callState === 'error'
                      ? 'Connection Error'
                      : 'Ready to Connect'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatDuration(durationSec)}</span>
            <span aria-hidden="true">·</span>
            <span>Voice: {avatarConfig.voice}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`inline-flex items-center gap-1 ${
                networkQuality === 'poor'
                  ? 'text-red-300'
                  : networkQuality === 'fair'
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>
                {networkRttMs !== null ? `RTT ${networkRttMs}ms` : navigator.onLine ? 'Online' : 'Offline'} · {videoProfileLabel}
              </span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle full screen"
            className="p-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              cleanupCall();
              onExit();
            }}
            className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            {language === 'bn' ? 'চ্যাটে ফিরুন' : 'Back to Chat'}
          </button>
        </div>
      </div>

      {/* Main Call Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 3D Digital Human Video Stage */}
        <div className="lg:col-span-8 relative rounded-2xl border border-slate-800 bg-[#060b19] overflow-hidden min-h-[300px]">
          <DigitalHumanAvatar
            config={avatarConfig}
            expression={expression}
            isSpeaking={isAiSpeaking}
            audioEnergyRef={audioEnergyRef}
          />

          {/* Local Camera / Screen Picture-in-Picture */}
          <div className="absolute bottom-4 right-4 flex gap-2">
            {camEnabled && (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="w-36 h-28 object-cover rounded-xl border border-slate-700 bg-slate-950"
              />
            )}
            {screenEnabled && (
              <video
                ref={screenVideoRef}
                autoPlay
                muted
                playsInline
                className="w-44 h-28 object-cover rounded-xl border border-blue-500/60 bg-slate-950"
              />
            )}
          </div>

          {callState === 'idle' && (
            <div className="absolute inset-0 bg-[#050914]/85 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl bg-[#0b1224] border border-slate-800 p-6 space-y-4">
                <div className="flex items-center gap-2 text-blue-400">
                  <ShieldCheck className="w-5 h-5" />
                  <h3 className="text-base font-semibold text-white">
                    {language === 'bn' ? 'ডিভাইস ও গোপনীয়তা সম্মতি' : 'Device & Privacy Consent'}
                  </h3>
                </div>
                <p className="text-sm text-slate-300 leading-relaxed">
                  {language === 'bn'
                    ? 'লাইভ কলে মাইক্রোফোন এবং (ঐচ্ছিকভাবে) ক্যামেরা বা স্ক্রিন শেয়ারিং ব্যবহার হবে। আপনি যেকোনো সময় মাইক ও ক্যামেরা বন্ধ করতে পারবেন।'
                    : 'Live call streams audio from your microphone and optional camera or screen frames to NASIR AI over a secure WebSocket. You can mute or stop camera anytime.'}
                </p>
                <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentChecked}
                    onChange={(e) => setConsentChecked(e.target.checked)}
                    className="mt-0.5 accent-blue-500"
                  />
                  <span>
                    {language === 'bn'
                      ? 'আমি মাইক্রোফোন/ক্যামেরা অ্যাক্সেসে সম্মতি দিচ্ছি।'
                      : 'I consent to live microphone and optional camera/screen access for this session.'}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => void startCall()}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span>{mode === 'video' ? 'Start Live Video Call' : 'Start Live Voice Call'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live Transcript & Controls Sidebar */}
        <div className="lg:col-span-4 flex flex-col rounded-2xl border border-slate-800 bg-[#0b1224] min-h-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              {language === 'bn' ? 'লাইভ ট্রান্সক্রিপ্ট' : 'Live Transcript'}
            </h3>
            {isAiSpeaking && (
              <button
                type="button"
                onClick={handleInterrupt}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-xs font-medium text-amber-300 hover:bg-amber-500/30 flex items-center gap-1"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>Interrupt AI</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
            {transcript.length === 0 ? (
              <p className="text-xs text-slate-400">
                {language === 'bn'
                  ? 'কথা শুরু করলে রিয়েল-টাইম ট্রান্সক্রিপ্ট এখানে দেখাবে।'
                  : 'Real-time speech transcripts will appear here once conversation begins.'}
              </p>
            ) : (
              transcript.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-xl border ${
                    item.speaker === 'user'
                      ? 'bg-blue-950/40 border-blue-800/50 ml-4'
                      : 'bg-slate-900/90 border-slate-800 mr-4'
                  }`}
                >
                  <p className="text-[11px] font-medium text-slate-400 mb-1">
                    {item.speaker === 'user' ? 'You' : 'NASIR AI'}
                  </p>
                  <p className="text-slate-100 leading-relaxed">{item.text}</p>
                </div>
              ))
            )}
          </div>

          {statusMessage && (
            <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-700/50 text-xs text-amber-200">
              {statusMessage}
            </div>
          )}

          {callState === 'connected' && (
            <form onSubmit={handleSendLiveText} className="p-3 border-t border-slate-800 flex gap-2">
              <input
                type="text"
                value={textPrompt}
                onChange={(e) => setTextPrompt(e.target.value)}
                placeholder={language === 'bn' ? 'লাইভ মেসেজ লিখুন...' : 'Send live message...'}
                aria-label="Send live message"
                className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                aria-label="Send live text"
                className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Bottom Call Dock */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <button
          type="button"
          onClick={toggleMic}
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
            micEnabled
              ? 'bg-slate-900 border-slate-700 text-slate-100 hover:bg-slate-800'
              : 'bg-red-950/60 border-red-700/60 text-red-200'
          }`}
        >
          {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span>{micEnabled ? 'Mic On' : 'Muted'}</span>
        </button>

        <button
          type="button"
          onClick={toggleCamera}
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
            camEnabled
              ? 'bg-blue-950/60 border-blue-600/60 text-blue-100'
              : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
          }`}
        >
          {camEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          <span>{camEnabled ? 'Camera On' : 'Camera Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => void toggleScreenShare()}
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
            screenEnabled
              ? 'bg-indigo-950/70 border-indigo-500 text-indigo-100'
              : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
          }`}
        >
          {screenEnabled ? <Monitor className="w-4 h-4" /> : <MonitorOff className="w-4 h-4" />}
          <span>{screenEnabled ? 'Sharing Screen' : 'Share Screen'}</span>
        </button>

        {callState === 'connected' || callState === 'connecting' || callState === 'reconnecting' ? (
          <button
            type="button"
            onClick={() => {
              cleanupCall();
              setCallState('idle');
            }}
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-2 transition-colors"
          >
            <PhoneOff className="w-4 h-4" />
            <span>End Call</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (!consentChecked) setConsentChecked(true);
              void startCall();
            }}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-2 transition-colors"
          >
            <Phone className="w-4 h-4" />
            <span>Connect Live</span>
          </button>
        )}
      </div>
    </div>
  );
}
