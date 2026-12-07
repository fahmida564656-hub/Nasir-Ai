import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  BookOpen,
  Bot,
  Brain,
  ClipboardList,
  Code2,
  CreditCard,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Keyboard,
  Languages,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  User as UserIcon,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import {
  auth,
  collection,
  db,
  deleteDoc,
  deleteUser,
  doc,
  getDoc,
  getDocs,
  handleFirestoreError,
  limit,
  onAuthStateChanged,
  OperationType,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  signInWithGoogle,
  signOutAccount,
  testFirestoreConnection,
  updateDoc,
  writeBatch,
} from './lib/firebase';
import { apiJson } from './lib/apiClient';
import { getStrings } from './lib/i18n';
import type {
  AgentId,
  AppLanguage,
  AvatarConfig,
  AvatarExpression,
  AvatarOutfit,
  AvatarStyle,
  AvatarVoice,
  ChatMessageItem,
  ConversationItem,
  FeatureFlags,
  KnowledgeFileItem,
  MeetingNoteItem,
  PersonalMemoryItem,
  SearchRecordItem,
  ServiceHealthStatus,
  StudioProjectItem,
  UsageCounters,
  WorkspaceView,
} from './shared/types';
import { DigitalHumanAvatar } from './components/DigitalHumanAvatar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LiveCallView } from './components/LiveCallView';
import {
  AgentsDirectoryView,
  CodingStudioView,
  EducationView,
  FilesLibraryView,
  ImageStudioView,
  InternetSearchView,
  MeetingsView,
  MemoryView,
  TranslatorView,
  VideoStudioView,
} from './components/StudiosViews';
import {
  AdminDashboardView,
  PlansAndBillingView,
  SettingsView,
} from './components/AccountAndAdminViews';
import { PerformanceDashboardView } from './components/PerformanceDashboardView';
import { CommandPaletteModal, KeyboardShortcutsModal } from './components/ShortcutModals';
import {
  getEffectiveCombo,
  isMacPlatform,
  loadShortcutPreferences,
  resolveMatchedShortcut,
  saveShortcutPreferences,
  SHORTCUT_DEFINITIONS,
  type CommandPaletteItem,
  type ShortcutActionId,
  type ShortcutPreferences,
} from './lib/shortcuts';

const ADMIN_EMAIL = 'fahmida564656@gmail.com';
const GUEST_STORAGE_KEY = 'nasir_ai_guest_workspace_v1';

interface GuestWorkspaceSnapshot {
  language: AppLanguage;
  avatarConfig: AvatarConfig;
  memoryEnabled: boolean;
  conversations: ConversationItem[];
  messagesByConv: Record<string, ChatMessageItem[]>;
  memories: PersonalMemoryItem[];
  files: KnowledgeFileItem[];
  meetings: MeetingNoteItem[];
  searchHistory: SearchRecordItem[];
}

function createInitialConversation(language: AppLanguage, agentId: AgentId = 'general'): ConversationItem {
  const now = Date.now();
  return {
    id: `conv_${now}`,
    title: language === 'bn' ? 'নতুন কথোপকথন' : 'New Conversation',
    agentId,
    language,
    lastMessagePreview: '',
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function readGuestSnapshot(): GuestWorkspaceSnapshot | null {
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GuestWorkspaceSnapshot;
  } catch {
    return null;
  }
}

export default function App() {
  const initialGuest = useMemo(() => readGuestSnapshot(), []);
  const defaultConv = useMemo(
    () => initialGuest?.conversations?.[0] ?? createInitialConversation(initialGuest?.language ?? 'en'),
    [initialGuest],
  );

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const [language, setLanguage] = useState<AppLanguage>(initialGuest?.language ?? 'en');
  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig>(
    initialGuest?.avatarConfig ?? {
      style: 'executive',
      outfit: 'navy_suit',
      voice: 'Zephyr',
    },
  );
  const [avatarSpeaking, setAvatarSpeaking] = useState(false);
  const [avatarExpression, setAvatarExpression] = useState<AvatarExpression>('neutral');
  const avatarEnergyRef = useRef<number>(0);
  const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voicePreviewCtxRef = useRef<AudioContext | null>(null);
  const voicePreviewRafRef = useRef<number>(0);

  const [conversations, setConversations] = useState<ConversationItem[]>(
    initialGuest?.conversations?.length ? initialGuest.conversations : [defaultConv],
  );
  const [activeConvId, setActiveConvId] = useState<string>(defaultConv.id);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessageItem[]>>(
    initialGuest?.messagesByConv ?? {},
  );
  const [convSearch, setConvSearch] = useState('');

  const [memories, setMemories] = useState<PersonalMemoryItem[]>(initialGuest?.memories ?? []);
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(initialGuest?.memoryEnabled ?? true);
  const [files, setFiles] = useState<KnowledgeFileItem[]>(initialGuest?.files ?? []);
  const [meetings, setMeetings] = useState<MeetingNoteItem[]>(initialGuest?.meetings ?? []);
  const [searchHistory, setSearchHistory] = useState<SearchRecordItem[]>(initialGuest?.searchHistory ?? []);

  const [services, setServices] = useState<ServiceHealthStatus | null>(null);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [usage, setUsage] = useState<UsageCounters | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileAvatarOpen, setMobileAvatarOpen] = useState(false);
  const [authBanner, setAuthBanner] = useState('');
  const [testingVoice, setTestingVoice] = useState(false);
  const [shortcutPrefs, setShortcutPrefs] = useState<ShortcutPreferences>(() =>
    loadShortcutPreferences(),
  );
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const convSearchInputRef = useRef<HTMLInputElement | null>(null);
  const isMac = useMemo(() => isMacPlatform(), []);

  const strings = getStrings(language);
  const activeConversation =
    conversations.find((c) => c.id === activeConvId) ?? conversations[0] ?? defaultConv;
  const activeMessages = messagesByConv[activeConversation.id] ?? [];

  const refreshServerStatus = useCallback(async () => {
    try {
      const [healthRes, usageRes] = await Promise.all([
        apiJson<{ services: ServiceHealthStatus; features: FeatureFlags }>('/api/health'),
        apiJson<{ usage: UsageCounters; isAdmin: boolean }>('/api/usage'),
      ]);
      setServices(healthRes.services);
      setFeatures(healthRes.features);
      setUsage(usageRes.usage);
      setIsAdmin(Boolean(usageRes.isAdmin));
    } catch {
      // ignore transient startup polling error
    }
  }, []);

  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  // Persist guest workspace in localStorage when signed out
  useEffect(() => {
    if (user || !authReady) return;
    try {
      const snapshot: GuestWorkspaceSnapshot = {
        language,
        avatarConfig,
        memoryEnabled,
        conversations: conversations.slice(0, 25),
        messagesByConv,
        memories: memories.slice(0, 50),
        files: files.slice(0, 25).map((f) => ({
          ...f,
          extractedText: f.extractedText.slice(0, 12000),
        })),
        meetings: meetings.slice(0, 25),
        searchHistory: searchHistory.slice(0, 20),
      };
      window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors
    }
  }, [
    user,
    authReady,
    language,
    avatarConfig,
    memoryEnabled,
    conversations,
    messagesByConv,
    memories,
    files,
    meetings,
    searchHistory,
  ]);

  const hydrateUserFromFirestore = useCallback(async (signedUser: User) => {
    const uid = signedUser.uid;
    const userRef = doc(db, 'users', uid);

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid,
          displayName: (signedUser.displayName || signedUser.email || 'NASIR AI User').slice(0, 80),
          email: (signedUser.email || '').slice(0, 160),
          photoURL: (signedUser.photoURL || '').slice(0, 500),
          language,
          plan: 'free',
          memoryEnabled,
          avatarStyle: avatarConfig.style,
          avatarOutfit: avatarConfig.outfit,
          avatarVoice: avatarConfig.voice,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const data = snap.data();
        if (data.language === 'bn' || data.language === 'en') setLanguage(data.language);
        if (typeof data.memoryEnabled === 'boolean') setMemoryEnabled(data.memoryEnabled);
        setAvatarConfig({
          style: (data.avatarStyle as AvatarStyle) || 'executive',
          outfit: (data.avatarOutfit as AvatarOutfit) || 'navy_suit',
          voice: (data.avatarVoice as AvatarVoice) || 'Zephyr',
        });
      }

      const [convSnap, memSnap, fileSnap, mtgSnap, srchSnap] = await Promise.all([
        getDocs(query(collection(db, 'users', uid, 'conversations'), orderBy('updatedAt', 'desc'), limit(30))),
        getDocs(query(collection(db, 'users', uid, 'memories'), orderBy('updatedAt', 'desc'), limit(50))),
        getDocs(query(collection(db, 'users', uid, 'files'), orderBy('updatedAt', 'desc'), limit(30))),
        getDocs(query(collection(db, 'users', uid, 'meetings'), orderBy('updatedAt', 'desc'), limit(25))),
        getDocs(query(collection(db, 'users', uid, 'searchHistory'), orderBy('createdAt', 'desc'), limit(20))),
      ]);

      const loadedConvs: ConversationItem[] = convSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          title: String(x.title || 'Conversation'),
          agentId: (x.agentId as AgentId) || 'general',
          language: x.language === 'bn' ? 'bn' : 'en',
          lastMessagePreview: String(x.lastMessagePreview || ''),
          messageCount: Number(x.messageCount || 0),
          createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
          updatedAt: x.updatedAt?.toMillis?.() ?? Date.now(),
        };
      });

      if (loadedConvs.length > 0) {
        setConversations(loadedConvs);
        setActiveConvId(loadedConvs[0].id);

        const firstMessagesSnap = await getDocs(
          query(
            collection(db, 'users', uid, 'conversations', loadedConvs[0].id, 'messages'),
            orderBy('createdAt', 'asc'),
            limit(60),
          ),
        );
        const firstMsgs: ChatMessageItem[] = firstMessagesSnap.docs.map((d) => {
          const m = d.data();
          const urls = Array.isArray(m.sourceUrls) ? (m.sourceUrls as string[]) : [];
          return {
            id: String(m.id || d.id),
            conversationId: String(m.conversationId || loadedConvs[0].id),
            role: m.role === 'user' ? 'user' : 'assistant',
            content: String(m.content || ''),
            agentId: (m.agentId as AgentId) || 'general',
            attachmentNames: Array.isArray(m.attachmentNames) ? (m.attachmentNames as string[]) : [],
            sources: urls.map((u) => ({ title: u, uri: u })),
            createdAt: m.createdAt?.toMillis?.() ?? Date.now(),
            updatedAt: m.updatedAt?.toMillis?.() ?? Date.now(),
          };
        });
        setMessagesByConv((prev) => ({ ...prev, [loadedConvs[0].id]: firstMsgs }));
      } else {
        const fresh = createInitialConversation(language);
        await setDoc(doc(db, 'users', uid, 'conversations', fresh.id), {
          id: fresh.id,
          userId: uid,
          title: fresh.title,
          agentId: fresh.agentId,
          language: fresh.language,
          lastMessagePreview: '',
          messageCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setConversations([fresh]);
        setActiveConvId(fresh.id);
        setMessagesByConv({ [fresh.id]: [] });
      }

      setMemories(
        memSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            content: String(x.content || ''),
            category: (x.category as PersonalMemoryItem['category']) || 'preference',
            enabled: Boolean(x.enabled),
            createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
            updatedAt: x.updatedAt?.toMillis?.() ?? Date.now(),
          };
        }),
      );

      setFiles(
        fileSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            name: String(x.name || 'Document'),
            folder: String(x.folder || 'Research'),
            mimeType: String(x.mimeType || 'text/plain'),
            sizeBytes: Number(x.sizeBytes || 0),
            extractedSummary: String(x.extractedSummary || ''),
            extractedText: String(x.extractedText || ''),
            createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
            updatedAt: x.updatedAt?.toMillis?.() ?? Date.now(),
          };
        }),
      );

      setMeetings(
        mtgSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            title: String(x.title || 'Meeting Note'),
            consentConfirmed: Boolean(x.consentConfirmed),
            transcript: String(x.transcript || ''),
            summary: String(x.summary || ''),
            actionItems: String(x.actionItems || ''),
            createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
            updatedAt: x.updatedAt?.toMillis?.() ?? Date.now(),
          };
        }),
      );

      setSearchHistory(
        srchSnap.docs.map((d) => {
          const x = d.data();
          const urls = Array.isArray(x.sources) ? (x.sources as string[]) : [];
          return {
            id: String(x.id || d.id),
            query: String(x.query || ''),
            summary: String(x.summary || ''),
            sources: urls.map((u) => ({ title: u, uri: u })),
            createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
          };
        }),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }
  }, [avatarConfig.outfit, avatarConfig.style, avatarConfig.voice, language, memoryEnabled]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (signedUser) => {
      setUser(signedUser);
      setAuthReady(true);
      setIsAdmin(Boolean(signedUser?.email && signedUser.email.toLowerCase() === ADMIN_EMAIL));
      if (signedUser) {
        void hydrateUserFromFirestore(signedUser).catch((e) => {
          setAuthBanner(e instanceof Error ? e.message : 'Unable to sync account data.');
        });
      }
      void refreshServerStatus();
    });
    return () => unsub();
  }, [hydrateUserFromFirestore, refreshServerStatus]);

  async function handleSelectConversation(convId: string) {
    setActiveConvId(convId);
    setActiveView('chat');
    setMobileMenuOpen(false);
    if (user && !messagesByConv[convId]) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'users', user.uid, 'conversations', convId, 'messages'),
            orderBy('createdAt', 'asc'),
            limit(60),
          ),
        );
        const msgs: ChatMessageItem[] = snap.docs.map((d) => {
          const m = d.data();
          const urls = Array.isArray(m.sourceUrls) ? (m.sourceUrls as string[]) : [];
          return {
            id: String(m.id || d.id),
            conversationId: convId,
            role: m.role === 'user' ? 'user' : 'assistant',
            content: String(m.content || ''),
            agentId: (m.agentId as AgentId) || 'general',
            attachmentNames: Array.isArray(m.attachmentNames) ? (m.attachmentNames as string[]) : [],
            sources: urls.map((u) => ({ title: u, uri: u })),
            createdAt: m.createdAt?.toMillis?.() ?? Date.now(),
            updatedAt: m.updatedAt?.toMillis?.() ?? Date.now(),
          };
        });
        setMessagesByConv((prev) => ({ ...prev, [convId]: msgs }));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/conversations/${convId}/messages`);
      }
    }
  }

  async function handleNewChat(agentId: AgentId = 'general') {
    const fresh = createInitialConversation(language, agentId);
    setConversations((prev) => [fresh, ...prev]);
    setMessagesByConv((prev) => ({ ...prev, [fresh.id]: [] }));
    setActiveConvId(fresh.id);
    setActiveView('chat');
    setMobileMenuOpen(false);

    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'conversations', fresh.id), {
          id: fresh.id,
          userId: user.uid,
          title: fresh.title,
          agentId: fresh.agentId,
          language: fresh.language,
          lastMessagePreview: '',
          messageCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/conversations/${fresh.id}`);
      }
    }
  }

  async function handleRenameConversation(title: string) {
    const clean = title.slice(0, 120);
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversation.id ? { ...c, title: clean, updatedAt: Date.now() } : c)),
    );
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid, 'conversations', activeConversation.id), {
          title: clean,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/conversations/${activeConversation.id}`);
      }
    }
  }

  async function handleChangeAgent(agentId: AgentId) {
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversation.id ? { ...c, agentId, updatedAt: Date.now() } : c)),
    );
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid, 'conversations', activeConversation.id), {
          agentId,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/conversations/${activeConversation.id}`);
      }
    }
  }

  async function handleDeleteConversation() {
    const targetId = activeConversation.id;
    const remaining = conversations.filter((c) => c.id !== targetId);
    const nextList = remaining.length > 0 ? remaining : [createInitialConversation(language)];
    setConversations(nextList);
    setActiveConvId(nextList[0].id);
    setMessagesByConv((prev) => {
      const copy = { ...prev };
      delete copy[targetId];
      return copy;
    });

    if (user) {
      try {
        const msgsSnap = await getDocs(collection(db, 'users', user.uid, 'conversations', targetId, 'messages'));
        const batch = writeBatch(db);
        msgsSnap.docs.forEach((d) => batch.delete(d.ref));
        batch.delete(doc(db, 'users', user.uid, 'conversations', targetId));
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/conversations/${targetId}`);
      }
    }
  }

  async function handleSaveTurn(
    userMsg: ChatMessageItem,
    assistantMsg: ChatMessageItem,
    replaceFromId?: string,
  ) {
    const convId = activeConversation.id;
    const currentMsgs = messagesByConv[convId] ?? [];
    const baseMsgs = replaceFromId
      ? currentMsgs.slice(
          0,
          Math.max(
            0,
            currentMsgs.findIndex((m) => m.id === replaceFromId),
          ),
        )
      : currentMsgs;

    const updatedMsgs = [...baseMsgs, userMsg, assistantMsg];
    const autoTitle =
      baseMsgs.length === 0
        ? userMsg.content.slice(0, 48) + (userMsg.content.length > 48 ? '...' : '')
        : activeConversation.title;

    setMessagesByConv((prev) => ({ ...prev, [convId]: updatedMsgs }));
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              title: autoTitle,
              lastMessagePreview: assistantMsg.content.slice(0, 120),
              messageCount: updatedMsgs.length,
              updatedAt: Date.now(),
            }
          : c,
      ),
    );

    if (user) {
      try {
        const convRef = doc(db, 'users', user.uid, 'conversations', convId);
        const convSnap = await getDoc(convRef);
        if (!convSnap.exists()) {
          await setDoc(convRef, {
            id: convId,
            userId: user.uid,
            title: autoTitle.slice(0, 120),
            agentId: activeConversation.agentId,
            language,
            lastMessagePreview: assistantMsg.content.slice(0, 200),
            messageCount: updatedMsgs.length,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(convRef, {
            title: autoTitle.slice(0, 120),
            lastMessagePreview: assistantMsg.content.slice(0, 200),
            messageCount: updatedMsgs.length,
            updatedAt: serverTimestamp(),
          });
        }

        if (replaceFromId) {
          const replacedSlice = currentMsgs.slice(
            Math.max(
              0,
              currentMsgs.findIndex((m) => m.id === replaceFromId),
            ),
          );
          for (const old of replacedSlice) {
            await deleteDoc(doc(db, 'users', user.uid, 'conversations', convId, 'messages', old.id));
          }
        }

        for (const m of [userMsg, assistantMsg]) {
          await setDoc(doc(db, 'users', user.uid, 'conversations', convId, 'messages', m.id), {
            id: m.id,
            userId: user.uid,
            conversationId: convId,
            role: m.role,
            content: m.content.slice(0, 49000),
            agentId: m.agentId,
            attachmentNames: m.attachmentNames.slice(0, 10),
            sourceUrls: m.sources.slice(0, 10).map((s) => s.uri),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/conversations/${convId}/messages`);
      }
    }
  }

  async function handleChangeLanguage(nextLang: AppLanguage) {
    setLanguage(nextLang);
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          language: nextLang,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }
  }

  async function handleChangeAvatar(nextCfg: AvatarConfig) {
    setAvatarConfig(nextCfg);
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          avatarStyle: nextCfg.style,
          avatarOutfit: nextCfg.outfit,
          avatarVoice: nextCfg.voice,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }
  }

  async function handleToggleMasterMemory(enabled: boolean) {
    setMemoryEnabled(enabled);
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          memoryEnabled: enabled,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }
  }

  async function handleAddMemory(content: string, category: PersonalMemoryItem['category']) {
    const item: PersonalMemoryItem = {
      id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      content: content.slice(0, 1000),
      category,
      enabled: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setMemories((prev) => [item, ...prev]);
    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'memories', item.id), {
          id: item.id,
          userId: user.uid,
          content: item.content,
          category: item.category,
          enabled: item.enabled,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/memories/${item.id}`);
      }
    }
  }

  async function handleUpdateMemory(id: string, updates: Partial<PersonalMemoryItem>) {
    setMemories((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...updates, updatedAt: Date.now() } : m)),
    );
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid, 'memories', id), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/memories/${id}`);
      }
    }
  }

  async function handleDeleteMemory(id: string) {
    setMemories((prev) => prev.filter((m) => m.id !== id));
    if (user) {
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'memories', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/memories/${id}`);
      }
    }
  }

  async function handleSaveFileToLibrary(file: KnowledgeFileItem) {
    setFiles((prev) => [file, ...prev]);
    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'files', file.id), {
          id: file.id,
          userId: user.uid,
          name: file.name.slice(0, 160),
          folder: file.folder.slice(0, 80),
          mimeType: file.mimeType.slice(0, 100),
          sizeBytes: Math.max(0, Math.round(file.sizeBytes)),
          extractedSummary: file.extractedSummary.slice(0, 19500),
          extractedText: file.extractedText.slice(0, 99000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/files/${file.id}`);
      }
    }
  }

  async function handleRenameFile(id: string, name: string) {
    const clean = name.slice(0, 160);
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, name: clean, updatedAt: Date.now() } : f)));
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid, 'files', id), {
          name: clean,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/files/${id}`);
      }
    }
  }

  async function handleDeleteFile(id: string) {
    setFiles((prev) => prev.filter((f) => f.id !== id));
    if (user) {
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'files', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/files/${id}`);
      }
    }
  }

  async function handleSaveMeeting(note: MeetingNoteItem) {
    setMeetings((prev) => [note, ...prev]);
    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'meetings', note.id), {
          id: note.id,
          userId: user.uid,
          title: note.title.slice(0, 160),
          consentConfirmed: true,
          transcript: note.transcript.slice(0, 99000),
          summary: note.summary.slice(0, 19500),
          actionItems: note.actionItems.slice(0, 9500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/meetings/${note.id}`);
      }
    }
  }

  async function handleDeleteMeeting(id: string) {
    setMeetings((prev) => prev.filter((m) => m.id !== id));
    if (user) {
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'meetings', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/meetings/${id}`);
      }
    }
  }

  async function handleSaveSearch(record: SearchRecordItem) {
    setSearchHistory((prev) => [record, ...prev.slice(0, 19)]);
    if (user) {
      try {
        await setDoc(doc(db, 'users', user.uid, 'searchHistory', record.id), {
          id: record.id,
          userId: user.uid,
          query: record.query.slice(0, 500),
          summary: record.summary.slice(0, 9500),
          sources: record.sources.slice(0, 10).map((s) => s.uri),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/searchHistory/${record.id}`);
      }
    }
  }

  async function handleSaveStudioProject(proj: StudioProjectItem) {
    if (!user) return;
    try {
      await setDoc(doc(db, 'users', user.uid, 'studioProjects', proj.id), {
        id: proj.id,
        userId: user.uid,
        kind: proj.kind,
        title: proj.title.slice(0, 160),
        prompt: proj.prompt.slice(0, 3900),
        codeHtml: proj.codeHtml.slice(0, 99000),
        language: proj.language.slice(0, 40),
        status: proj.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/studioProjects/${proj.id}`);
    }
  }

  async function handleSubmitAbuseReport(reason: string) {
    if (!user) return;
    const reportId = `rep_${Date.now()}`;
    try {
      await setDoc(doc(db, 'abuseReports', reportId), {
        id: reportId,
        reporterId: user.uid,
        reason: reason.slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `abuseReports/${reportId}`);
    }
  }

  async function handleDeleteAccount() {
    if (!user) return;
    const uid = user.uid;
    try {
      const subNames = ['memories', 'files', 'meetings', 'searchHistory', 'studioProjects'] as const;
      for (const sub of subNames) {
        const snap = await getDocs(collection(db, 'users', uid, sub));
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      const convSnap = await getDocs(collection(db, 'users', uid, 'conversations'));
      for (const convDoc of convSnap.docs) {
        const msgsSnap = await getDocs(collection(db, 'users', uid, 'conversations', convDoc.id, 'messages'));
        const batch = writeBatch(db);
        msgsSnap.docs.forEach((m) => batch.delete(m.ref));
        batch.delete(convDoc.ref);
        await batch.commit();
      }
      await deleteDoc(doc(db, 'users', uid));
      await deleteUser(user);
      window.localStorage.removeItem(GUEST_STORAGE_KEY);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
    }
  }

  async function handlePreviewAvatarVoice() {
    if (testingVoice) {
      voicePreviewAudioRef.current?.pause();
      cancelAnimationFrame(voicePreviewRafRef.current);
      setTestingVoice(false);
      setAvatarSpeaking(false);
      setAvatarExpression('neutral');
      avatarEnergyRef.current = 0;
      return;
    }

    setTestingVoice(true);
    setAvatarExpression('thinking');
    try {
      const sampleText =
        language === 'bn'
          ? 'নমস্কার ও আসসালামু আলাইকুম! আমি নাসির এআই, আপনার বুদ্ধিমান ডিজিটাল হিউম্যান সহকারী।'
          : 'Hello! I am NASIR AI, your intelligent Digital Human Assistant. Start small, think big, invent the future.';
      const data = await apiJson<{ audioBase64: string; mimeType: string }>('/api/tts', {
        method: 'POST',
        body: JSON.stringify({ text: sampleText, voice: avatarConfig.voice }),
      });

      const audio = new Audio(`data:${data.mimeType};base64,${data.audioBase64}`);
      voicePreviewAudioRef.current = audio;
      const ctx = voicePreviewCtxRef.current ?? new AudioContext();
      voicePreviewCtxRef.current = ctx;
      const src = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      const bins = new Uint8Array(analyser.frequencyBinCount);

      const pump = () => {
        if (audio.paused || audio.ended) return;
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 0; i < bins.length; i += 1) sum += bins[i];
        avatarEnergyRef.current = Math.min(1, (sum / (bins.length * 255)) * 2.8);
        voicePreviewRafRef.current = requestAnimationFrame(pump);
      };

      audio.onplay = () => {
        setAvatarSpeaking(true);
        setAvatarExpression('speaking');
        pump();
      };
      audio.onended = () => {
        cancelAnimationFrame(voicePreviewRafRef.current);
        avatarEnergyRef.current = 0;
        setTestingVoice(false);
        setAvatarSpeaking(false);
        setAvatarExpression('neutral');
      };

      await audio.play();
    } catch {
      setTestingVoice(false);
      setAvatarSpeaking(false);
      setAvatarExpression('neutral');
    }
  }

  const navItems: Array<{ id: WorkspaceView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'chat', label: language === 'bn' ? 'আমার AI চ্যাট' : 'AI Chat', icon: MessageSquare },
    { id: 'files', label: strings.myFiles, icon: FolderOpen },
    { id: 'agents', label: strings.aiAgents, icon: Bot },
    { id: 'search', label: strings.webSearch, icon: Globe },
    { id: 'translator', label: strings.translator, icon: Languages },
    { id: 'education', label: strings.education, icon: BookOpen },
    { id: 'meetings', label: strings.meetings, icon: ClipboardList },
    { id: 'image-studio', label: strings.imageStudio, icon: ImageIcon },
    { id: 'video-studio', label: strings.videoStudio, icon: Video },
    { id: 'coding-studio', label: strings.codingStudio, icon: Code2 },
    { id: 'memory', label: strings.memory, icon: Brain },
    { id: 'performance', label: strings.performance, icon: Activity },
    { id: 'plans', label: strings.plans, icon: CreditCard },
    { id: 'settings', label: strings.settings, icon: Settings },
    ...(isAdmin ? [{ id: 'admin' as WorkspaceView, label: strings.admin, icon: ShieldCheck }] : []),
  ];

  const filteredConversations = conversations.filter((c) =>
    !convSearch.trim() ? true : c.title.toLowerCase().includes(convSearch.toLowerCase()),
  );

  const handleUpdateShortcutPrefs = useCallback((next: ShortcutPreferences) => {
    setShortcutPrefs(next);
    saveShortcutPreferences(next);
  }, []);

  const getComboFor = useCallback(
    (id: ShortcutActionId) => {
      const def = SHORTCUT_DEFINITIONS.find((d) => d.id === id);
      return def ? getEffectiveCombo(def, shortcutPrefs) : undefined;
    },
    [shortcutPrefs],
  );

  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const viewShortcutMap: Partial<Record<WorkspaceView, ShortcutActionId>> = {
      chat: 'nav-chat',
      files: 'nav-files',
      agents: 'nav-agents',
      search: 'nav-search',
      translator: 'nav-translator',
      education: 'nav-education',
      meetings: 'nav-meetings',
      'coding-studio': 'nav-coding',
      performance: 'nav-performance',
      settings: 'nav-settings',
    };

    const actionItems: CommandPaletteItem[] = [
      {
        id: 'action_new_chat',
        group: 'action',
        title: strings.newChat,
        subtitle:
          language === 'bn'
            ? 'নতুন কথোপকথন শুরু করুন'
            : 'Start a fresh AI conversation',
        keywords: 'new chat conversation reset create start',
        shortcutCombo: getComboFor('new-chat'),
        execute: () => {
          void handleNewChat('general');
        },
      },
      {
        id: 'action_video_call',
        group: 'action',
        title: strings.videoCall,
        subtitle:
          language === 'bn'
            ? '৩ডি অ্যাভাটারের সাথে লাইভ ভিডিও কল'
            : 'Launch live 3D avatar video call',
        keywords: 'video call camera live avatar stream',
        shortcutCombo: getComboFor('start-video-call'),
        execute: () => {
          setActiveView('video-call');
          setMobileMenuOpen(false);
          setMobileAvatarOpen(false);
        },
      },
      {
        id: 'action_voice_call',
        group: 'action',
        title: strings.voiceCall,
        subtitle:
          language === 'bn'
            ? 'রিয়েল-টাইম ভয়েস কল শুরু করুন'
            : 'Launch live audio conversation',
        keywords: 'voice audio call talk mic',
        shortcutCombo: getComboFor('start-voice-call'),
        execute: () => {
          setActiveView('voice-call');
          setMobileMenuOpen(false);
          setMobileAvatarOpen(false);
        },
      },
      {
        id: 'action_toggle_lang',
        group: 'action',
        title:
          language === 'en'
            ? 'Switch Language to বাংলা (Bengali)'
            : 'Switch Language to English',
        subtitle:
          language === 'bn'
            ? 'ইন্টারফেসের ভাষা পরিবর্তন করুন'
            : 'Toggle EN / বাংলা interface language',
        keywords: 'language english bengali bangla translate locale',
        shortcutCombo: getComboFor('toggle-language'),
        execute: () => {
          void handleChangeLanguage(language === 'en' ? 'bn' : 'en');
        },
      },
      {
        id: 'action_shortcuts_manager',
        group: 'action',
        title:
          language === 'bn'
            ? 'কিবোর্ড শর্টকাট ম্যানেজার'
            : 'Keyboard Shortcuts Manager',
        subtitle:
          language === 'bn'
            ? 'সব শর্টকাট দেখুন বা কাস্টমাইজ করুন'
            : 'View, toggle, or rebind keyboard shortcuts',
        keywords: 'keyboard shortcuts hotkeys keybindings help rebind',
        shortcutCombo: getComboFor('open-shortcuts-help'),
        execute: () => {
          setShortcutsModalOpen(true);
        },
      },
    ];

    const workspaceItems: CommandPaletteItem[] = navItems.map((item) => {
      const actionId = viewShortcutMap[item.id];
      return {
        id: `view_${item.id}`,
        group: 'workspace',
        title: item.label,
        subtitle:
          language === 'bn' ? 'ওয়ার্কস্পেসে যান' : `Switch to ${item.label}`,
        keywords: `${item.id} ${item.label} workspace view navigate`,
        shortcutCombo: actionId ? getComboFor(actionId) : undefined,
        execute: () => {
          setActiveView(item.id);
          setMobileMenuOpen(false);
          setMobileAvatarOpen(false);
        },
      };
    });

    const convItems: CommandPaletteItem[] = conversations.slice(0, 15).map((conv) => ({
      id: `conv_${conv.id}`,
      group: 'conversation',
      title: conv.title,
      subtitle:
        conv.lastMessagePreview ||
        (language === 'bn' ? 'সংরক্ষিত চ্যাট' : 'Saved conversation'),
      keywords: `chat history conversation ${conv.agentId} ${conv.title}`,
      execute: () => {
        void handleSelectConversation(conv.id);
      },
    }));

    return [...actionItems, ...workspaceItems, ...convItems];
  }, [
    conversations,
    getComboFor,
    handleChangeLanguage,
    handleNewChat,
    handleSelectConversation,
    language,
    navItems,
    strings.newChat,
    strings.videoCall,
    strings.voiceCall,
  ]);

  const shortcutDispatchRef = useRef<(actionId: ShortcutActionId, targetView?: WorkspaceView) => void>(
    () => {},
  );
  shortcutDispatchRef.current = (actionId, targetView) => {
    switch (actionId) {
      case 'open-command-palette':
        setShortcutsModalOpen(false);
        setCommandPaletteOpen((prev) => !prev);
        break;
      case 'open-shortcuts-help':
        setCommandPaletteOpen(false);
        setShortcutsModalOpen((prev) => !prev);
        break;
      case 'new-chat':
        setCommandPaletteOpen(false);
        setShortcutsModalOpen(false);
        void handleNewChat('general');
        break;
      case 'focus-chat-search':
        setCommandPaletteOpen(false);
        setShortcutsModalOpen(false);
        if (window.innerWidth < 1024) {
          setMobileMenuOpen(true);
        }
        window.setTimeout(() => {
          convSearchInputRef.current?.focus();
          convSearchInputRef.current?.select();
        }, 20);
        break;
      case 'focus-chat-input':
        setActiveView('chat');
        setComposerFocusSignal((n) => n + 1);
        break;
      case 'toggle-language':
        void handleChangeLanguage(language === 'en' ? 'bn' : 'en');
        break;
      case 'start-video-call':
        setCommandPaletteOpen(false);
        setShortcutsModalOpen(false);
        setActiveView('video-call');
        setMobileAvatarOpen(false);
        break;
      case 'start-voice-call':
        setCommandPaletteOpen(false);
        setShortcutsModalOpen(false);
        setActiveView('voice-call');
        setMobileAvatarOpen(false);
        break;
      default:
        if (targetView) {
          setCommandPaletteOpen(false);
          setShortcutsModalOpen(false);
          setActiveView(targetView);
          setMobileMenuOpen(false);
          setMobileAvatarOpen(false);
        }
        break;
    }
  };

  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if (e.isComposing) return;

      // Close mobile drawers on Escape when no modal is open
      if (e.key === 'Escape' && !commandPaletteOpen && !shortcutsModalOpen) {
        if (mobileMenuOpen) setMobileMenuOpen(false);
        if (mobileAvatarOpen) setMobileAvatarOpen(false);
        return;
      }

      // When Shortcuts Modal is open, let it handle rebinding & Escape without firing background shortcuts
      if (shortcutsModalOpen) {
        const match = resolveMatchedShortcut(e, e.target, shortcutPrefs);
        if (match?.id === 'open-shortcuts-help') {
          e.preventDefault();
          e.stopPropagation();
          setShortcutsModalOpen(false);
        }
        return;
      }

      // When Command Palette is open, allow toggling itself closed or switching to shortcuts
      if (commandPaletteOpen) {
        const match = resolveMatchedShortcut(e, e.target, shortcutPrefs);
        if (match?.id === 'open-command-palette') {
          e.preventDefault();
          e.stopPropagation();
          setCommandPaletteOpen(false);
        }
        return;
      }

      const matched = resolveMatchedShortcut(e, e.target, shortcutPrefs);
      if (!matched) return;

      e.preventDefault();
      e.stopPropagation();
      shortcutDispatchRef.current(matched.id, matched.targetView);
    }

    window.addEventListener('keydown', handleGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown, true);
  }, [commandPaletteOpen, shortcutsModalOpen, mobileMenuOpen, mobileAvatarOpen, shortcutPrefs]);

  const avatarPanelContent = (
    <div className="flex flex-col h-full p-4 gap-4 overflow-y-auto">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-white">NASIR 3D Avatar</h2>
          <p className="text-[11px] text-slate-400 capitalize">State: {avatarExpression}</p>
        </div>
        <button
          type="button"
          onClick={() => void handlePreviewAvatarVoice()}
          className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] font-medium text-slate-200 flex items-center gap-1.5"
        >
          <Volume2 className="w-3.5 h-3.5 text-blue-400" />
          <span>{testingVoice ? 'Stop' : 'Speak'}</span>
        </button>
      </div>

      <div className="h-[290px] w-full rounded-2xl border border-slate-800 bg-[#060b19] overflow-hidden shrink-0">
        <DigitalHumanAvatar
          config={avatarConfig}
          expression={avatarExpression}
          isSpeaking={avatarSpeaking}
          audioEnergyRef={avatarEnergyRef}
          compact
        />
      </div>

      {/* Primary Live Call Controls */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setActiveView('video-call');
            setMobileAvatarOpen(false);
          }}
          className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-all"
        >
          <Video className="w-4 h-4" />
          <span>{strings.videoCall}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveView('voice-call');
            setMobileAvatarOpen(false);
          }}
          className="py-2.5 px-3 rounded-xl border border-blue-500/50 bg-blue-950/40 hover:bg-blue-900/50 text-xs font-semibold text-blue-100 flex items-center justify-center gap-1.5 transition-colors"
        >
          <Phone className="w-4 h-4" />
          <span>{strings.voiceCall}</span>
        </button>
      </div>

      {/* Avatar Customization */}
      <div className="rounded-xl border border-slate-800 bg-[#0b1224] p-3.5 space-y-3">
        <h3 className="text-xs font-semibold text-slate-200">{strings.avatarControls}</h3>

        <div className="space-y-1">
          <label htmlFor="right-avatar-style" className="text-[11px] text-slate-400">
            {strings.faceStyle}
          </label>
          <select
            id="right-avatar-style"
            value={avatarConfig.style}
            onChange={(e) => void handleChangeAvatar({ ...avatarConfig, style: e.target.value as AvatarStyle })}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            <option value="executive">Executive (Glasses)</option>
            <option value="casual">Casual Natural</option>
            <option value="cyber">Futuristic Cyber Visor</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="right-avatar-outfit" className="text-[11px] text-slate-400">
            {strings.outfit}
          </label>
          <select
            id="right-avatar-outfit"
            value={avatarConfig.outfit}
            onChange={(e) => void handleChangeAvatar({ ...avatarConfig, outfit: e.target.value as AvatarOutfit })}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            <option value="navy_suit">Deep Navy Suit</option>
            <option value="slate_blazer">Slate Executive Blazer</option>
            <option value="teal_turtleneck">Teal Tech Collar</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="right-avatar-voice" className="text-[11px] text-slate-400">
            {strings.voiceSelection}
          </label>
          <select
            id="right-avatar-voice"
            value={avatarConfig.voice}
            onChange={(e) => void handleChangeAvatar({ ...avatarConfig, voice: e.target.value as AvatarVoice })}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            <option value="Zephyr">Zephyr (Warm Bilingual)</option>
            <option value="Kore">Kore (Clear Studio)</option>
            <option value="Puck">Puck (Energetic)</option>
            <option value="Charon">Charon (Deep Professional)</option>
            <option value="Fenrir">Fenrir (Confident)</option>
          </select>
        </div>
      </div>

      {usage && (
        <div className="rounded-xl border border-slate-800 bg-[#0b1224] p-3.5 text-xs space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-400">{strings.dailyQuota}</span>
            <span className="font-semibold text-blue-400 uppercase">{usage.plan}</span>
          </div>
          <div className="flex justify-between tabular-nums text-slate-300">
            <span>{strings.chatMessagesLabel}</span>
            <span>
              {usage.chatMessages} / {usage.limits.chatMessages}
            </span>
          </div>
          <div className="flex justify-between tabular-nums text-slate-300">
            <span>{strings.fileAnalysesLabel}</span>
            <span>
              {usage.fileUploads} / {usage.limits.fileUploads}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-screen w-full overflow-hidden flex flex-col bg-[#050914] text-slate-100">
      {/* Mobile / Tablet Header */}
      <header className="lg:hidden flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800 bg-[#070c1a] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="p-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-200"
          >
            <Menu className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-base tracking-tight text-white truncate">NASIR AI</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label={language === 'bn' ? 'কুইক সার্চ ও কমান্ড' : 'Quick search and commands'}
            className="p-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-200"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleChangeLanguage(language === 'en' ? 'bn' : 'en')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-xs font-medium text-slate-200"
          >
            {language === 'en' ? 'বাংলা' : 'EN'}
          </button>
          <button
            type="button"
            onClick={() => setMobileAvatarOpen(true)}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white flex items-center gap-1"
          >
            <Video className="w-3.5 h-3.5" />
            <span>3D & Call</span>
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar (Desktop fixed + Mobile Drawer) */}
        <aside
          className={`${
            mobileMenuOpen ? 'fixed inset-0 z-50 flex' : 'hidden'
          } lg:static lg:flex lg:w-[264px] shrink-0`}
        >
          {mobileMenuOpen && (
            <div
              className="fixed inset-0 bg-black/70 lg:hidden"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
          )}
          <div className="relative z-10 w-[264px] h-full flex flex-col border-r border-slate-800/80 bg-[#070c1a]">
            {/* Brand */}
            <div className="p-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center font-display font-bold text-lg text-white shrink-0">
                  N
                </div>
                <div className="min-w-0">
                  <p className="font-display font-bold text-base text-white leading-tight">{strings.brandName}</p>
                  <p className="text-[10px] text-blue-300/90 leading-snug">{strings.slogan}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* New Chat + Search */}
            <div className="p-3 space-y-2 border-b border-slate-800/70">
              <button
                type="button"
                onClick={() => void handleNewChat('general')}
                className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>{strings.newChat}</span>
              </button>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={convSearchInputRef}
                  type="search"
                  value={convSearch}
                  onChange={(e) => setConvSearch(e.target.value)}
                  placeholder={strings.searchChats}
                  aria-label={strings.searchChats}
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Workspace Navigation & History */}
            <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
              <nav aria-label="Workspace sections" className="space-y-0.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveView(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                        active
                          ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                          : 'text-slate-300 hover:bg-slate-900 hover:text-white border border-transparent'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="space-y-1.5 pt-2 border-t border-slate-800/70">
                <p className="px-2 text-[11px] font-semibold text-slate-400">{strings.history}</p>
                <div className="space-y-1">
                  {filteredConversations.slice(0, 15).map((conv) => {
                    const isCurrent = conv.id === activeConversation.id && activeView === 'chat';
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => void handleSelectConversation(conv.id)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs truncate transition-colors ${
                          isCurrent
                            ? 'bg-slate-800 text-white font-medium'
                            : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                        }`}
                      >
                        {conv.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* User Account Footer */}
            <div className="p-3 border-t border-slate-800/80 bg-[#060a17]">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {user.photoURL ? (
                      <img src={user.photoURL} alt={user.displayName || 'User'} className="w-8 h-8 rounded-full shrink-0" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-xs font-bold text-white shrink-0">
                        {(user.displayName || user.email || 'U')[0]}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">{user.displayName || 'Account'}</p>
                      <p className="text-[10px] text-slate-400 truncate">{user.email}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutAccount()}
                    aria-label={strings.signOut}
                    title={strings.signOut}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setAuthBanner('');
                      await signInWithGoogle();
                    } catch (err) {
                      setAuthBanner(err instanceof Error ? err.message : 'Google Sign-In cancelled or blocked.');
                    }
                  }}
                  className="w-full py-2 px-3 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-100 flex items-center justify-center gap-2"
                >
                  <LogIn className="w-3.5 h-3.5 text-blue-400" />
                  <span>{strings.signInGoogle}</span>
                </button>
              )}
              {!user && (
                <p className="mt-1.5 text-[10px] text-slate-400 flex items-center justify-center gap-1">
                  <UserIcon className="w-3 h-3" />
                  <span>{strings.guestMode}</span>
                </p>
              )}
            </div>
          </div>
        </aside>

        {/* Center Workspace */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Desktop Top Utility Bar */}
          <div className="hidden lg:flex items-center justify-between gap-4 px-6 py-2.5 border-b border-slate-800/80 bg-[#070c1a] shrink-0">
            <div className="min-w-0">
              <p className="text-xs text-slate-300 truncate">{strings.subtitle}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveView('video-call')}
                className="xl:hidden px-3 py-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white flex items-center gap-1.5"
              >
                <Video className="w-3.5 h-3.5" />
                <span>{strings.videoCall}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveView('voice-call')}
                className="xl:hidden px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 flex items-center gap-1.5"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>{strings.voiceCall}</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileAvatarOpen(true)}
                className="xl:hidden px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200"
              >
                3D Avatar
              </button>

              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={
                  language === 'bn'
                    ? 'কুইক সার্চ ও কমান্ড প্যালেট খুলুন'
                    : 'Open quick search and command palette'
                }
                className="px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-xs text-slate-300 flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <span>{language === 'bn' ? 'কুইক সার্চ' : 'Quick Search'}</span>
                <kbd className="px-1.5 py-0.5 rounded border border-slate-700 bg-slate-950 font-mono text-[10px] text-slate-300">
                  {isMac ? '⌘K' : 'Ctrl+K'}
                </kbd>
              </button>

              <button
                type="button"
                onClick={() => setShortcutsModalOpen(true)}
                aria-label={
                  language === 'bn' ? 'কিবোর্ড শর্টকাট ম্যানেজার' : 'Keyboard shortcuts manager'
                }
                title={
                  language === 'bn'
                    ? 'কিবোর্ড শর্টকাট ম্যানেজার (Ctrl+/)'
                    : 'Keyboard shortcuts manager (Ctrl+/)'
                }
                className="p-2 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white shrink-0"
              >
                <Keyboard className="w-3.5 h-3.5" />
              </button>

              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => void handleChangeLanguage('en')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                    language === 'en' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => void handleChangeLanguage('bn')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                    language === 'bn' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  বাংলা
                </button>
              </div>
            </div>
          </div>

          {authBanner && (
            <div className="px-4 py-2 bg-amber-950/70 border-b border-amber-800/60 text-xs text-amber-200 flex items-center justify-between">
              <span>{authBanner}</span>
              <button type="button" onClick={() => setAuthBanner('')} aria-label="Dismiss notice">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active View Router */}
          <div className="flex-1 min-h-0">
            {activeView === 'chat' && (
              <ChatWorkspace
                conversation={activeConversation}
                messages={activeMessages}
                language={language}
                memories={memories}
                memoryEnabled={memoryEnabled}
                avatarVoice={avatarConfig.voice}
                onChangeAgent={(id) => void handleChangeAgent(id)}
                onRenameConversation={(t) => void handleRenameConversation(t)}
                onDeleteConversation={() => void handleDeleteConversation()}
                onSaveTurn={handleSaveTurn}
                onSaveFileToLibrary={handleSaveFileToLibrary}
                onAvatarSpeakState={(speaking, expr, energy = 0) => {
                  setAvatarSpeaking(speaking);
                  setAvatarExpression(expr);
                  avatarEnergyRef.current = energy;
                }}
                onUsageRefresh={() => void refreshServerStatus()}
                composerFocusSignal={composerFocusSignal}
              />
            )}

            {activeView === 'video-call' && (
              <LiveCallView
                mode="video"
                language={language}
                avatarConfig={avatarConfig}
                onExit={() => setActiveView('chat')}
              />
            )}

            {activeView === 'voice-call' && (
              <LiveCallView
                mode="voice"
                language={language}
                avatarConfig={avatarConfig}
                onExit={() => setActiveView('chat')}
              />
            )}

            {activeView === 'files' && (
              <FilesLibraryView
                files={files}
                language={language}
                onAddFile={handleSaveFileToLibrary}
                onRenameFile={handleRenameFile}
                onDeleteFile={handleDeleteFile}
                onAskAboutFile={(file, question) => {
                  void handleNewChat('document').then(() => {
                    setAuthBanner(
                      `Loaded "${file.name}" context. Ask in Document Assistant chat: ${question}`,
                    );
                  });
                }}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'agents' && (
              <AgentsDirectoryView
                activeAgentId={activeConversation.agentId}
                language={language}
                onSelectAgent={(agentId, targetView) => {
                  void handleChangeAgent(agentId);
                  setActiveView(targetView);
                }}
              />
            )}

            {activeView === 'search' && (
              <InternetSearchView
                history={searchHistory}
                language={language}
                onSaveSearch={handleSaveSearch}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'translator' && (
              <TranslatorView
                language={language}
                avatarVoice={avatarConfig.voice}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'education' && (
              <EducationView
                files={files}
                language={language}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'meetings' && (
              <MeetingsView
                meetings={meetings}
                language={language}
                onSaveMeeting={handleSaveMeeting}
                onDeleteMeeting={handleDeleteMeeting}
              />
            )}

            {activeView === 'image-studio' && (
              <ImageStudioView
                services={services}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'video-studio' && (
              <VideoStudioView
                services={services}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'coding-studio' && (
              <CodingStudioView
                onSaveProject={handleSaveStudioProject}
                onUsageRefresh={() => void refreshServerStatus()}
              />
            )}

            {activeView === 'memory' && (
              <MemoryView
                memories={memories}
                memoryEnabled={memoryEnabled}
                onToggleMasterMemory={handleToggleMasterMemory}
                onAddMemory={handleAddMemory}
                onUpdateMemory={handleUpdateMemory}
                onDeleteMemory={handleDeleteMemory}
              />
            )}

            {activeView === 'performance' && (
              <PerformanceDashboardView usage={usage} services={services} language={language} />
            )}

            {activeView === 'plans' && <PlansAndBillingView usage={usage} services={services} />}

            {activeView === 'settings' && (
              <SettingsView
                user={user}
                language={language}
                avatarConfig={avatarConfig}
                services={services}
                onChangeLanguage={(l) => void handleChangeLanguage(l)}
                onChangeAvatar={(cfg) => void handleChangeAvatar(cfg)}
                onSignIn={async () => {
                  await signInWithGoogle();
                }}
                onSignOut={signOutAccount}
                onSubmitAbuseReport={handleSubmitAbuseReport}
                onDeleteAccount={handleDeleteAccount}
              />
            )}

            {activeView === 'admin' && (
              <AdminDashboardView
                isAdmin={isAdmin}
                onFeaturesUpdated={(next) => setFeatures(next)}
              />
            )}
          </div>
        </main>

        {/* Right 3D Avatar & Live Call Dock (Desktop xl+) */}
        <aside className="hidden xl:flex w-[328px] shrink-0 border-l border-slate-800/80 bg-[#070c1a] flex-col">
          {avatarPanelContent}
        </aside>
      </div>

      {/* Mobile / Tablet 3D Avatar Drawer */}
      {mobileAvatarOpen && (
        <div className="fixed inset-0 z-50 xl:hidden flex justify-end">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileAvatarOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-sm h-full bg-[#070c1a] border-l border-slate-800 flex flex-col">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold text-white">NASIR AI Digital Human</span>
              <button
                type="button"
                onClick={() => setMobileAvatarOpen(false)}
                aria-label="Close 3D Avatar panel"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">{avatarPanelContent}</div>
          </div>
        </div>
      )}
      <CommandPaletteModal
        open={commandPaletteOpen}
        language={language}
        items={commandPaletteItems}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenShortcutsHelp={() => setShortcutsModalOpen(true)}
      />

      <KeyboardShortcutsModal
        open={shortcutsModalOpen}
        language={language}
        preferences={shortcutPrefs}
        onUpdatePreferences={handleUpdateShortcutPrefs}
        onClose={() => setShortcutsModalOpen(false)}
      />
    </div>
  );
}
