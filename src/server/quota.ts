import fs from 'node:fs';
import path from 'node:path';
import type { FeatureFlags, PlanTier, UsageCounters } from '../shared/types';

export type UsageMetric = 'chatMessages' | 'voiceMinutes' | 'fileUploads' | 'webSearches' | 'studioActions';

export const PLAN_LIMITS: Record<PlanTier, UsageCounters['limits']> = {
  free: {
    chatMessages: 60,
    voiceMinutes: 15,
    fileUploads: 10,
    webSearches: 20,
    studioActions: 12,
  },
  premium: {
    chatMessages: 2000,
    voiceMinutes: 300,
    fileUploads: 250,
    webSearches: 500,
    studioActions: 400,
  },
};

export interface AllowedFileRule {
  mimeTypes: string[];
  extensions: string[];
  category: 'document' | 'spreadsheet' | 'presentation' | 'image' | 'audio' | 'video';
}

export const ALLOWED_UPLOAD_RULES: AllowedFileRule[] = [
  { mimeTypes: ['application/pdf'], extensions: ['.pdf'], category: 'document' },
  {
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
    ],
    extensions: ['.docx'],
    category: 'document',
  },
  { mimeTypes: ['text/plain', 'text/markdown'], extensions: ['.txt', '.md'], category: 'document' },
  {
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ],
    extensions: ['.xlsx'],
    category: 'spreadsheet',
  },
  { mimeTypes: ['text/csv', 'application/csv'], extensions: ['.csv'], category: 'spreadsheet' },
  {
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
    extensions: ['.pptx'],
    category: 'presentation',
  },
  { mimeTypes: ['image/jpeg', 'image/jpg'], extensions: ['.jpg', '.jpeg'], category: 'image' },
  { mimeTypes: ['image/png'], extensions: ['.png'], category: 'image' },
  { mimeTypes: ['image/webp'], extensions: ['.webp'], category: 'image' },
  { mimeTypes: ['audio/mpeg', 'audio/mp3'], extensions: ['.mp3'], category: 'audio' },
  { mimeTypes: ['audio/wav', 'audio/x-wav', 'audio/wave'], extensions: ['.wav'], category: 'audio' },
  { mimeTypes: ['audio/webm', 'audio/ogg'], extensions: ['.webm', '.ogg'], category: 'audio' },
  { mimeTypes: ['video/mp4'], extensions: ['.mp4'], category: 'video' },
  { mimeTypes: ['video/quicktime'], extensions: ['.mov'], category: 'video' },
  { mimeTypes: ['video/webm'], extensions: ['.webm'], category: 'video' },
];

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export function validateUploadedFile(file: {
  name: string;
  mimeType: string;
  sizeBytes: number;
}): { ok: boolean; error?: string; category?: AllowedFileRule['category'] } {
  const cleanName = (file.name || '').trim();
  if (!cleanName || cleanName.length > 200) {
    return { ok: false, error: 'Invalid file name.' };
  }
  if (cleanName.includes('..') || cleanName.includes('/') || cleanName.includes('\\')) {
    return { ok: false, error: 'Unsafe characters in file name.' };
  }
  if (!Number.isFinite(file.sizeBytes) || file.sizeBytes <= 0) {
    return { ok: false, error: 'File is empty.' };
  }
  if (file.sizeBytes > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB upload limit.' };
  }

  const lowerName = cleanName.toLowerCase();
  const ext = path.extname(lowerName);
  const mime = (file.mimeType || '').toLowerCase().split(';')[0].trim();

  const match = ALLOWED_UPLOAD_RULES.find(
    (rule) => rule.extensions.includes(ext) || (mime && rule.mimeTypes.includes(mime)),
  );

  if (!match) {
    return {
      ok: false,
      error:
        'Unsupported file format. Allowed: PDF, DOCX, TXT, XLSX, CSV, PPTX, JPG, PNG, WEBP, MP3, WAV, MP4, MOV.',
    };
  }

  return { ok: true, category: match.category };
}

export interface ServerUserRecord {
  userId: string;
  email: string;
  displayName: string;
  plan: PlanTier;
  dateKey: string;
  chatMessages: number;
  voiceMinutes: number;
  fileUploads: number;
  webSearches: number;
  studioActions: number;
  totalBytesStored: number;
  lastActiveAt: number;
}

export interface ServerErrorLog {
  id: string;
  route: string;
  message: string;
  createdAt: number;
}

export interface ServerStoreState {
  users: Record<string, ServerUserRecord>;
  errors: ServerErrorLog[];
  features: FeatureFlags;
}

export const DEFAULT_FEATURES: FeatureFlags = {
  webSearchEnabled: true,
  voiceCallEnabled: true,
  videoCallEnabled: true,
  imageStudioEnabled: true,
  videoStudioEnabled: true,
  codingStudioEnabled: true,
};

export function getTodayDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function buildUsageCounters(record: ServerUserRecord): UsageCounters {
  return {
    dateKey: record.dateKey,
    plan: record.plan,
    chatMessages: record.chatMessages,
    voiceMinutes: record.voiceMinutes,
    fileUploads: record.fileUploads,
    webSearches: record.webSearches,
    studioActions: record.studioActions,
    limits: PLAN_LIMITS[record.plan],
  };
}

export function checkAndIncrementQuota(
  store: ServerStoreState,
  userId: string,
  metric: UsageMetric,
  amount = 1,
  meta?: { email?: string; displayName?: string; bytesAdded?: number; dateKey?: string },
): { allowed: boolean; counters: UsageCounters; error?: string } {
  const dateKey = meta?.dateKey ?? getTodayDateKey();
  let rec = store.users[userId];
  if (!rec) {
    rec = {
      userId,
      email: meta?.email ?? '',
      displayName: meta?.displayName ?? 'Guest User',
      plan: 'free',
      dateKey,
      chatMessages: 0,
      voiceMinutes: 0,
      fileUploads: 0,
      webSearches: 0,
      studioActions: 0,
      totalBytesStored: 0,
      lastActiveAt: Date.now(),
    };
    store.users[userId] = rec;
  }

  if (rec.dateKey !== dateKey) {
    rec.dateKey = dateKey;
    rec.chatMessages = 0;
    rec.voiceMinutes = 0;
    rec.fileUploads = 0;
    rec.webSearches = 0;
    rec.studioActions = 0;
  }

  if (meta?.email) rec.email = meta.email;
  if (meta?.displayName) rec.displayName = meta.displayName;
  rec.lastActiveAt = Date.now();

  const limit = PLAN_LIMITS[rec.plan][metric];
  if (rec[metric] + amount > limit) {
    return {
      allowed: false,
      counters: buildUsageCounters(rec),
      error: `Daily ${rec.plan.toUpperCase()} quota reached for ${metric} (${limit}/day).`,
    };
  }

  rec[metric] += amount;
  if (meta?.bytesAdded && meta.bytesAdded > 0) {
    rec.totalBytesStored += meta.bytesAdded;
  }

  return {
    allowed: true,
    counters: buildUsageCounters(rec),
  };
}

export class PersistentServerStore {
  private filePath: string;
  public state: ServerStoreState;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.state = this.load();
  }

  private load(): ServerStoreState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<ServerStoreState>;
        return {
          users: parsed.users ?? {},
          errors: Array.isArray(parsed.errors) ? parsed.errors.slice(-100) : [],
          features: { ...DEFAULT_FEATURES, ...(parsed.features ?? {}) },
        };
      }
    } catch {
      // Fall back to fresh store if corrupted
    }
    return {
      users: {},
      errors: [],
      features: { ...DEFAULT_FEATURES },
    };
  }

  public save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Ignore disk errors in read-only sandboxes
    }
  }

  public logError(route: string, message: string): void {
    this.state.errors.unshift({
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      route,
      message: message.slice(0, 500),
      createdAt: Date.now(),
    });
    if (this.state.errors.length > 100) {
      this.state.errors.length = 100;
    }
    this.save();
  }
}
