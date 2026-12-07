import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Globe,
  Mic,
  MicOff,
  Paperclip,
  RefreshCw,
  Send,
  Square,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { AGENTS, getAgentById } from '../shared/agents';
import type {
  AgentId,
  AppLanguage,
  AttachmentPayload,
  AvatarExpression,
  AvatarVoice,
  ChatMessageItem,
  ConversationItem,
  KnowledgeFileItem,
  ModelPreference,
  PersonalMemoryItem,
  ResponseMode,
} from '../shared/types';
import { apiUpload, streamChat, streamTtsAudio } from '../lib/apiClient';
import { LivePcmPlayer } from '../lib/pcmAudio';
import { getStrings } from '../lib/i18n';

interface ChatWorkspaceProps {
  conversation: ConversationItem;
  messages: ChatMessageItem[];
  language: AppLanguage;
  memories: PersonalMemoryItem[];
  memoryEnabled: boolean;
  avatarVoice: AvatarVoice;
  onChangeAgent: (agentId: AgentId) => void;
  onRenameConversation: (title: string) => void;
  onDeleteConversation: () => void;
  onSaveTurn: (
    userMsg: ChatMessageItem,
    assistantMsg: ChatMessageItem,
    replaceFromId?: string,
  ) => Promise<void>;
  onSaveFileToLibrary: (file: KnowledgeFileItem) => Promise<void>;
  onAvatarSpeakState: (speaking: boolean, expr: AvatarExpression, energy?: number) => void;
  onUsageRefresh: () => void;
  composerFocusSignal?: number;
}

export function ChatWorkspace({
  conversation,
  messages,
  language,
  memories,
  memoryEnabled,
  avatarVoice,
  onChangeAgent,
  onRenameConversation,
  onDeleteConversation,
  onSaveTurn,
  onSaveFileToLibrary,
  onAvatarSpeakState,
  onUsageRefresh,
  composerFocusSignal = 0,
}: ChatWorkspaceProps) {
  const strings = getStrings(language);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const pcmPlayerRef = useRef<LivePcmPlayer | null>(null);

  const [input, setInput] = useState('');
  const [useWebSearch, setUseWebSearch] = useState(
    Boolean(getAgentById(conversation.agentId).useSearchByDefault),
  );
  const [responseMode, setResponseMode] = useState<ResponseMode>('balanced');
  const [modelPreference, setModelPreference] = useState<ModelPreference>('auto');
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [chatError, setChatError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(conversation.title);
  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      ttsAbortRef.current?.abort();
      pcmPlayerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (composerFocusSignal > 0) {
      composerRef.current?.focus();
    }
  }, [composerFocusSignal]);

  const activeAgent = getAgentById(conversation.agentId);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setChatError('');
    setIsUploading(true);

    try {
      for (const file of Array.from(fileList)) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('language', language);

        const res = await apiUpload<{
          file: {
            name: string;
            mimeType: string;
            sizeBytes: number;
            extractedSummary: string;
            extractedText: string;
          };
        }>('/api/files/analyze', formData);

        let base64Data: string | undefined;
        if (
          file.size <= 8 * 1024 * 1024 &&
          (file.type.startsWith('image/') ||
            file.type === 'application/pdf' ||
            file.type.startsWith('audio/') ||
            file.type.startsWith('video/'))
        ) {
          base64Data = await fileToBase64(file);
        }

        setAttachments((prev) => [
          ...prev,
          {
            name: res.file.name,
            mimeType: res.file.mimeType,
            sizeBytes: res.file.sizeBytes,
            extractedText: res.file.extractedText || res.file.extractedSummary,
            base64Data,
          },
        ]);

        await onSaveFileToLibrary({
          id: `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: res.file.name,
          folder: 'Chat Uploads',
          mimeType: res.file.mimeType,
          sizeBytes: res.file.sizeBytes,
          extractedSummary: res.file.extractedSummary,
          extractedText: res.file.extractedText,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
      onUsageRefresh();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function sendPrompt(promptText: string, replaceFromId?: string) {
    const clean = promptText.trim();
    if (!clean || isStreaming) return;

    setChatError('');
    setIsStreaming(true);
    setStreamingText('');
    onAvatarSpeakState(false, 'thinking', 0);

    const priorHistory = replaceFromId
      ? messages.slice(
          0,
          Math.max(
            0,
            messages.findIndex((m) => m.id === replaceFromId),
          ),
        )
      : messages;

    const currentAttachments = [...attachments];
    const userMsg: ChatMessageItem = {
      id: `msg_${Date.now()}_u`,
      conversationId: conversation.id,
      role: 'user',
      content: clean,
      agentId: conversation.agentId,
      attachmentNames: currentAttachments.map((a) => a.name),
      sources: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    setInput('');
    setAttachments([]);
    setEditingMsgId(null);

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    try {
      const result = await streamChat(
        {
          message: clean,
          history: priorHistory.map((m) => ({ role: m.role, content: m.content })),
          agentId: conversation.agentId,
          language,
          useWebSearch,
          memories,
          memoryEnabled,
          attachments: currentAttachments,
          responseMode,
          modelPreference,
        },
        (delta) => {
          accumulated += delta;
          setStreamingText(accumulated);
          onAvatarSpeakState(true, 'speaking', 0.48);
        },
        controller.signal,
      );

      const assistantMsg: ChatMessageItem = {
        id: `msg_${Date.now()}_a`,
        conversationId: conversation.id,
        role: 'assistant',
        content: accumulated || 'No response generated.',
        agentId: conversation.agentId,
        attachmentNames: [],
        sources: result.sources,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        meta: result.meta,
        quickReplies: result.quickReplies,
      };

      await onSaveTurn(userMsg, assistantMsg, replaceFromId);
      onUsageRefresh();
      onAvatarSpeakState(false, 'happy', 0);
      window.setTimeout(() => onAvatarSpeakState(false, 'neutral', 0), 1800);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setChatError(err instanceof Error ? err.message : 'Failed to receive AI response.');
      }
      onAvatarSpeakState(false, 'neutral', 0);
    } finally {
      setIsStreaming(false);
      setStreamingText('');
      abortRef.current = null;
    }
  }

  async function handleRegenerate(assistantMsg: ChatMessageItem) {
    const idx = messages.findIndex((m) => m.id === assistantMsg.id);
    if (idx <= 0) return;
    const prevUser = messages[idx - 1];
    if (prevUser.role !== 'user') return;
    await sendPrompt(prevUser.content, prevUser.id);
  }

  async function handleSpeakMessage(msg: ChatMessageItem) {
    if (speakingMsgId === msg.id) {
      ttsAbortRef.current?.abort();
      pcmPlayerRef.current?.interrupt();
      setSpeakingMsgId(null);
      onAvatarSpeakState(false, 'neutral', 0);
      return;
    }

    ttsAbortRef.current?.abort();
    pcmPlayerRef.current?.dispose();

    setChatError('');
    setSpeakingMsgId(msg.id);
    onAvatarSpeakState(false, 'thinking', 0);

    const abortController = new AbortController();
    ttsAbortRef.current = abortController;

    const player = new LivePcmPlayer({
      onEnergy: (energy) => {
        onAvatarSpeakState(true, 'speaking', energy);
      },
      onSpeakingChange: (speaking) => {
        if (!speaking) {
          setSpeakingMsgId((cur) => (cur === msg.id ? null : cur));
          onAvatarSpeakState(false, 'neutral', 0);
        } else {
          onAvatarSpeakState(true, 'speaking', 0.45);
        }
      },
    });
    pcmPlayerRef.current = player;

    try {
      await streamTtsAudio(
        {
          text: msg.content.slice(0, 2000),
          voice: avatarVoice,
        },
        (pcmChunk) => {
          player.enqueuePcmBase64(pcmChunk);
        },
        abortController.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSpeakingMsgId(null);
        onAvatarSpeakState(false, 'neutral', 0);
        setChatError(err instanceof Error ? err.message : 'Speech playback failed.');
      }
    }
  }

  async function toggleVoiceDictation() {
    if (isRecordingMic) {
      mediaRecorderRef.current?.stop();
      setIsRecordingMic(false);
      return;
    }

    setChatError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        const formData = new FormData();
        formData.append('audio', blob, 'dictation.webm');
        try {
          const res = await apiUpload<{ transcript: string }>('/api/transcribe', formData);
          if (res.transcript) {
            setInput((prev) => `${prev ? `${prev} ` : ''}${res.transcript}`.trim());
          }
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'Voice transcription failed.');
        }
      };

      recorder.start();
      setIsRecordingMic(true);
      onAvatarSpeakState(false, 'listening', 0);
    } catch {
      setChatError('Microphone access is required for voice dictation.');
    }
  }

  function handleCopy(id: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#050914]">
      {/* Chat Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 lg:px-6 py-3 border-b border-slate-800/80 bg-[#080e1f]">
        <div className="flex items-center gap-3 min-w-0">
          {editingTitle ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (titleDraft.trim()) onRenameConversation(titleDraft.trim());
                setEditingTitle(false);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                aria-label="Conversation title"
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-blue-500 text-sm text-white focus:outline-none"
                autoFocus
              />
              <button type="submit" className="px-2.5 py-1 rounded-lg bg-blue-600 text-xs text-white">
                Save
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm lg:text-base font-semibold text-white truncate max-w-[260px]">
                {conversation.title}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(conversation.title);
                  setEditingTitle(true);
                }}
                aria-label="Rename conversation"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Smart Response Mode Switcher */}
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5" role="group" aria-label="Response speed and depth mode">
            {(
              [
                ['fast', language === 'bn' ? 'দ্রুত' : 'Fast'],
                ['balanced', language === 'bn' ? 'ব্যালেন্সড' : 'Balanced'],
                ['deep', language === 'bn' ? 'গভীর' : 'Deep'],
              ] as const
            ).map(([modeKey, label]) => (
              <button
                key={modeKey}
                type="button"
                onClick={() => setResponseMode(modeKey)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                  responseMode === modeKey
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {modeKey === 'fast' && <Zap className="w-3 h-3" />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          <label htmlFor="model-select" className="sr-only">
            Select AI Model
          </label>
          <select
            id="model-select"
            value={modelPreference}
            onChange={(e) => setModelPreference(e.target.value as ModelPreference)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-medium text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="auto">{language === 'bn' ? 'মডেল: অটো রাউট' : 'Model: Auto Route'}</option>
            <option value="gemini-3.1-flash-lite">Flash Lite (Ultra Fast)</option>
            <option value="gemini-4-hydrogen">Gemini Hydrogen (Standard)</option>
            <option value="gemini-4-neon">Gemini Neon (Paid Tier)</option>
            <option value="gemini-4-carbon">Gemini Carbon (Deep Pro)</option>
          </select>

          <label htmlFor="agent-select" className="sr-only">
            Select AI Agent
          </label>
          <select
            id="agent-select"
            value={conversation.agentId}
            onChange={(e) => onChangeAgent(e.target.value as AgentId)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-medium text-slate-200 focus:outline-none focus:border-blue-500"
          >
            {AGENTS.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {language === 'bn' ? agent.nameBn : agent.nameEn}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setUseWebSearch((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              useWebSearch
                ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{strings.webSearchToggle}</span>
          </button>

          <button
            type="button"
            onClick={onDeleteConversation}
            aria-label="Delete conversation"
            className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-red-300 hover:border-red-800/60 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-6 space-y-6">
        {messages.length === 0 && !isStreaming && (
          <div className="max-w-2xl mx-auto py-10 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-medium text-blue-400">
                {language === 'bn' ? activeAgent.nameBn : activeAgent.nameEn} · {strings.slogan}
              </p>
              <h1 className="text-2xl lg:text-3xl font-bold text-white tracking-tight">
                {language === 'bn'
                  ? 'স্বাগতম NASIR AI-তে — আজ আপনাকে কীভাবে সাহায্য করতে পারি?'
                  : 'Welcome to NASIR AI — How can I assist you today?'}
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                {language === 'bn' ? activeAgent.descriptionBn : activeAgent.descriptionEn}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                language === 'bn'
                  ? 'বাংলায় পদার্থবিজ্ঞানের নিউটনের সূত্র সহজভাবে বুঝিয়ে দাও'
                  : 'Explain quantum computing simply with a real-world analogy',
                language === 'bn'
                  ? 'একটি আধুনিক পোর্টফোলিও ওয়েবসাইটের পরিকল্পনা ও কোড তৈরি করো'
                  : 'Search today’s top AI engineering breakthroughs with sources',
                language === 'bn'
                  ? 'এই ডকুমেন্ট বা ছবি বিশ্লেষণ করে মূল পয়েন্ট বের করো'
                  : 'Help me practice English-to-Bengali business translation',
                language === 'bn'
                  ? 'বাংলাদেশ ও বিশ্বের প্রযুক্তি খাতের সাম্প্রতিক খবর খুঁজো'
                  : 'Build a clean responsive pricing calculator in HTML/CSS/JS',
              ].map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void sendPrompt(starter)}
                  className="text-left p-3.5 rounded-xl border border-slate-800 bg-[#0b1224] hover:border-blue-500/60 hover:bg-[#0f1933] text-xs lg:text-sm text-slate-200 transition-colors"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, idx) => {
          const isLastMessage = idx === messages.length - 1;
          return (
            <div
              key={msg.id}
              className={`max-w-3xl mx-auto flex flex-col gap-2 ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="font-medium text-slate-300">
                  {msg.role === 'user' ? 'You' : 'NASIR AI'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                {msg.role === 'assistant' && msg.meta && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-blue-300/90 tabular-nums">
                      {msg.meta.totalMs}ms (1st token {msg.meta.firstTokenMs}ms) · {msg.meta.model}
                      {msg.meta.cacheHit ? ' · Cached' : ''}
                      {msg.meta.fallbackUsed ? ' · Fallback' : ''}
                    </span>
                  </>
                )}
              </div>

              {msg.attachmentNames.length > 0 && (
                <div className="flex flex-wrap gap-2 text-xs text-blue-300">
                  {msg.attachmentNames.map((n) => (
                    <span key={n} className="underline decoration-blue-500/50">
                      {n}
                    </span>
                  ))}
                </div>
              )}

              <div
                className={`rounded-2xl px-4 py-3 text-sm leading-relaxed max-w-full ${
                  msg.role === 'user'
                    ? 'bg-blue-600/20 border border-blue-500/35 text-slate-100'
                    : 'bg-[#0b1224] border border-slate-800 text-slate-100 w-full'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <div className="prose prose-invert prose-sm max-w-none prose-pre:bg-slate-950 prose-pre:border prose-pre:border-slate-800 prose-code:text-blue-300">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                )}

                {msg.sources.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-800 space-y-1.5">
                    <p className="text-xs font-medium text-slate-400">Verified Sources</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {msg.sources.map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 underline"
                        >
                          <span className="truncate max-w-[220px]">{src.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <button
                  type="button"
                  onClick={() => handleCopy(msg.id, msg.content)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 hover:text-slate-200 transition-colors"
                >
                  {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                </button>

                {msg.role === 'user' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsgId(msg.id);
                      setInput(msg.content);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 hover:text-slate-200 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleRegenerate(msg)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 hover:text-slate-200 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Regenerate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSpeakMessage(msg)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 hover:text-slate-200 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{speakingMsgId === msg.id ? 'Stop' : 'Speak'}</span>
                    </button>
                  </>
                )}
              </div>

              {isLastMessage && msg.role === 'assistant' && msg.quickReplies && msg.quickReplies.length > 0 && !isStreaming && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {msg.quickReplies.map((reply) => (
                    <button
                      key={reply}
                      type="button"
                      onClick={() => void sendPrompt(reply)}
                      className="px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900/90 hover:border-blue-500/60 hover:text-blue-200 text-xs text-slate-300 transition-colors"
                    >
                      {reply}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {isStreaming && (
          <div className="max-w-3xl mx-auto rounded-2xl px-4 py-3 bg-[#0b1224] border border-blue-800/50 text-sm text-slate-100">
            <p className="text-xs font-medium text-blue-400 mb-2">NASIR AI · Streaming ({responseMode})</p>
            <div className="prose prose-invert prose-sm max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {streamingText || (language === 'bn' ? 'প্রস্তুত হচ্ছে...' : 'Processing...')}
              </ReactMarkdown>
            </div>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {chatError && (
        <div className="mx-4 lg:mx-8 mb-2 px-4 py-2.5 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{chatError}</span>
          <button type="button" onClick={() => setChatError('')} aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-slate-800/80 bg-[#080e1f] px-4 lg:px-8 py-3">
        <div className="max-w-3xl mx-auto space-y-2">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.name}_${idx}`}
                  className="flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                >
                  <span className="truncate max-w-[180px]">{att.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {editingMsgId && (
            <div className="flex items-center justify-between text-xs text-amber-300 px-1">
              <span>Editing previous message</span>
              <button
                type="button"
                onClick={() => {
                  setEditingMsgId(null);
                  setInput('');
                }}
                className="underline"
              >
                Cancel edit
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendPrompt(input, editingMsgId ?? undefined);
            }}
            className="flex items-end gap-2 rounded-2xl border border-slate-700/90 bg-slate-900/90 p-2 focus-within:border-blue-500 transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.xlsx,.csv,.pptx,.jpg,.jpeg,.png,.webp,.mp3,.wav,.mp4,.mov"
              onChange={(e) => void handleFileSelect(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              aria-label={strings.attachFile}
              title="Attach PDF, DOCX, TXT, XLSX, CSV, PPTX, Image, Audio, or Video"
              className="p-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 transition-colors shrink-0 disabled:opacity-50"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              ref={composerRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendPrompt(input, editingMsgId ?? undefined);
                }
              }}
              placeholder={isUploading ? 'Analyzing attached file...' : strings.askPlaceholder}
              aria-label="Message input"
              className="flex-1 bg-transparent text-sm leading-snug text-white placeholder-slate-400 resize-none py-2.5 px-1 focus:outline-none min-h-[40px] max-h-36"
            />

            <button
              type="button"
              onClick={() => void toggleVoiceDictation()}
              aria-label={isRecordingMic ? 'Stop recording' : 'Voice input'}
              className={`p-2.5 rounded-xl transition-colors shrink-0 ${
                isRecordingMic
                  ? 'bg-red-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              {isRecordingMic ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {isStreaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                aria-label="Stop generating"
                className="p-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white shrink-0"
              >
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || isUploading}
                aria-label={strings.send}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{strings.send}</span>
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
