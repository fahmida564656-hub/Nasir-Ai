export type AppLanguage = 'bn' | 'en';

export type WorkspaceView =
  | 'chat'
  | 'video-call'
  | 'voice-call'
  | 'files'
  | 'image-studio'
  | 'video-studio'
  | 'coding-studio'
  | 'translator'
  | 'education'
  | 'meetings'
  | 'search'
  | 'memory'
  | 'agents'
  | 'plans'
  | 'performance'
  | 'settings'
  | 'admin';

export type ResponseMode = 'fast' | 'balanced' | 'deep';

export type ModelPreference =
  | 'auto'
  | 'gemini-3.1-flash-lite'
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon'
  | 'gemini-4-carbon';

export type TranslationTone = 'formal' | 'informal';

export type TaskRouteType =
  | 'simple'
  | 'translation'
  | 'coding'
  | 'math_reasoning'
  | 'vision'
  | 'document'
  | 'search'
  | 'general';

export interface ChatStreamMeta {
  model: string;
  fallbackUsed: boolean;
  responseMode: ResponseMode;
  taskType: TaskRouteType;
  cacheHit: boolean;
  firstTokenMs: number;
  totalMs: number;
  routeReason: string;
}

export interface DocumentChunk {
  chunkId: string;
  fileId: string;
  fileName: string;
  index: number;
  text: string;
  charStart: number;
  charEnd: number;
}

export interface DocumentQueryHit {
  chunk: DocumentChunk;
  score: number;
}

export interface TelemetryOperationStats {
  count: number;
  avgMs: number | null;
  p95Ms: number | null;
  lastMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface TelemetryEventRecord {
  id: string;
  category: 'chat' | 'translate' | 'tts' | 'file' | 'search' | 'vision';
  model: string;
  durationMs: number;
  firstTokenMs?: number;
  cacheHit: boolean;
  fallbackUsed: boolean;
  success: boolean;
  timestamp: number;
}

export interface PerformanceTelemetryResponse {
  uptimeSec: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  apiAvailabilityPct: number | null;
  errorRatePct: number | null;
  cacheHits: number;
  cacheChecks: number;
  cacheHitRatePct: number | null;
  fallbackCount: number;
  modelUsage: Record<string, number>;
  metrics: {
    chatResponse: TelemetryOperationStats;
    firstToken: TelemetryOperationStats;
    voiceResponse: TelemetryOperationStats;
    fileProcessing: TelemetryOperationStats;
    translation: TelemetryOperationStats;
    webSearch: TelemetryOperationStats;
    visionAnalysis: TelemetryOperationStats;
  };
  recentEvents: TelemetryEventRecord[];
}

export type AgentId =
  | 'general'
  | 'education'
  | 'coding'
  | 'research'
  | 'writing'
  | 'translation'
  | 'image'
  | 'video'
  | 'productivity'
  | 'document';

export interface AgentDefinition {
  id: AgentId;
  nameEn: string;
  nameBn: string;
  roleEn: string;
  roleBn: string;
  descriptionEn: string;
  descriptionBn: string;
  recommendedView: WorkspaceView;
  useSearchByDefault?: boolean;
  systemPrompt: string;
}

export type AvatarStyle = 'executive' | 'casual' | 'cyber';
export type AvatarOutfit = 'navy_suit' | 'slate_blazer' | 'teal_turtleneck';
export type AvatarVoice = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
export type AvatarExpression = 'neutral' | 'happy' | 'thinking' | 'listening' | 'speaking';

export interface AvatarConfig {
  style: AvatarStyle;
  outfit: AvatarOutfit;
  voice: AvatarVoice;
}

export type PlanTier = 'free' | 'premium';

export interface UsageCounters {
  dateKey: string;
  plan: PlanTier;
  chatMessages: number;
  voiceMinutes: number;
  fileUploads: number;
  webSearches: number;
  studioActions: number;
  limits: {
    chatMessages: number;
    voiceMinutes: number;
    fileUploads: number;
    webSearches: number;
    studioActions: number;
  };
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface AttachmentPayload {
  name: string;
  mimeType: string;
  sizeBytes: number;
  extractedText?: string;
  base64Data?: string;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  agentId: AgentId;
  attachmentNames: string[];
  sources: GroundingSource[];
  createdAt: number;
  updatedAt: number;
  meta?: ChatStreamMeta;
  quickReplies?: string[];
}

export interface ConversationItem {
  id: string;
  title: string;
  agentId: AgentId;
  language: AppLanguage;
  lastMessagePreview: string;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PersonalMemoryItem {
  id: string;
  content: string;
  category: 'preference' | 'fact' | 'goal' | 'context';
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface KnowledgeFileItem {
  id: string;
  name: string;
  folder: string;
  mimeType: string;
  sizeBytes: number;
  extractedSummary: string;
  extractedText: string;
  createdAt: number;
  updatedAt: number;
}

export interface MeetingNoteItem {
  id: string;
  title: string;
  consentConfirmed: boolean;
  transcript: string;
  summary: string;
  actionItems: string;
  createdAt: number;
  updatedAt: number;
}

export interface SearchRecordItem {
  id: string;
  query: string;
  summary: string;
  sources: GroundingSource[];
  createdAt: number;
}

export interface StudioProjectItem {
  id: string;
  kind: 'code' | 'image' | 'video' | 'study';
  title: string;
  prompt: string;
  codeHtml: string;
  language: string;
  status: 'ready' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
}

export interface FeatureFlags {
  webSearchEnabled: boolean;
  voiceCallEnabled: boolean;
  videoCallEnabled: boolean;
  imageStudioEnabled: boolean;
  videoStudioEnabled: boolean;
  codingStudioEnabled: boolean;
}

export interface ServiceHealthStatus {
  geminiStandard: {
    connected: boolean;
    model: string;
    detail: string;
  };
  geminiLive: {
    connected: boolean;
    model: string;
    detail: string;
  };
  paidMediaModels: {
    connected: boolean;
    detail: string;
  };
  stripeBilling: {
    connected: boolean;
    detail: string;
  };
  firebase: {
    connected: boolean;
    projectId: string;
  };
}
