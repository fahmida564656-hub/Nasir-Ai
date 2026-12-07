import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Languages,
  Mic,
  MicOff,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
  Zap,
} from 'lucide-react';
import { AGENTS } from '../shared/agents';
import type {
  AgentId,
  AppLanguage,
  AvatarVoice,
  DocumentChunk,
  GroundingSource,
  KnowledgeFileItem,
  MeetingNoteItem,
  PersonalMemoryItem,
  ResponseMode,
  SearchRecordItem,
  ServiceHealthStatus,
  StudioProjectItem,
  TranslationTone,
  WorkspaceView,
} from '../shared/types';
import { apiJson, apiUpload, streamTtsAudio } from '../lib/apiClient';
import { float32ToPcm16Base64, LivePcmPlayer } from '../lib/pcmAudio';

/* -------------------------------------------------------------------------- */
/* 1. Knowledge Library & Document Reader                                     */
/* -------------------------------------------------------------------------- */
export function FilesLibraryView({
  files,
  language,
  onAddFile,
  onRenameFile,
  onDeleteFile,
  onAskAboutFile,
  onUsageRefresh,
}: {
  files: KnowledgeFileItem[];
  language: AppLanguage;
  onAddFile: (file: KnowledgeFileItem) => Promise<void>;
  onRenameFile: (id: string, name: string) => Promise<void>;
  onDeleteFile: (id: string) => Promise<void>;
  onAskAboutFile: (file: KnowledgeFileItem, question: string) => void;
  onUsageRefresh: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const visionInputRef = useRef<HTMLInputElement | null>(null);
  const [folders, setFolders] = useState<string[]>(['All', 'Chat Uploads', 'Research', 'Study']);
  const [activeFolder, setActiveFolder] = useState('All');
  const [newFolderName, setNewFolderName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(files[0]?.id ?? null);
  const [question, setQuestion] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadQuality, setUploadQuality] = useState<'fast' | 'high'>('fast');
  const [chunksByFileId, setChunksByFileId] = useState<Record<string, DocumentChunk[]>>({});
  const [docQueryAnswer, setDocQueryAnswer] = useState<{
    fileId: string;
    answer: string;
    model: string;
    latencyMs: number;
    matchedCount: number;
    totalChunks: number;
  } | null>(null);
  const [queryLoading, setQueryLoading] = useState(false);

  // Multi-image comparison & OCR state
  const [visionFiles, setVisionFiles] = useState<File[]>([]);
  const [visionPrompt, setVisionPrompt] = useState('');
  const [visionQuality, setVisionQuality] = useState<'fast' | 'high'>('fast');
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionResult, setVisionResult] = useState<{
    analysis: string;
    model: string;
    latencyMs: number;
    imageCount: number;
  } | null>(null);

  const [error, setError] = useState('');

  const selectedFile = files.find((f) => f.id === selectedId) ?? files[0] ?? null;

  const filtered = files.filter((f) => {
    const matchesFolder = activeFolder === 'All' || f.folder === activeFolder;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      f.name.toLowerCase().includes(q) ||
      f.extractedSummary.toLowerCase().includes(q) ||
      f.extractedText.toLowerCase().includes(q);
    return matchesFolder && matchesSearch;
  });

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    if (!picked) return;
    setError('');
    setUploading(true);
    try {
      const fileId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const fd = new FormData();
      fd.append('file', picked);
      fd.append('language', language);
      fd.append('quality', uploadQuality);
      fd.append('fileId', fileId);

      const res = await apiUpload<{
        file: {
          id: string;
          name: string;
          mimeType: string;
          sizeBytes: number;
          extractedSummary: string;
          extractedText: string;
          chunks?: DocumentChunk[];
        };
      }>('/api/files/analyze', fd);

      const created: KnowledgeFileItem = {
        id: fileId,
        name: res.file.name,
        folder: activeFolder === 'All' ? 'Research' : activeFolder,
        mimeType: res.file.mimeType,
        sizeBytes: res.file.sizeBytes,
        extractedSummary: res.file.extractedSummary,
        extractedText: res.file.extractedText,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      if (Array.isArray(res.file.chunks)) {
        setChunksByFileId((prev) => ({ ...prev, [fileId]: res.file.chunks! }));
      }
      await onAddFile(created);
      setSelectedId(created.id);
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleIndexedDocumentQuery(file: KnowledgeFileItem, qText: string) {
    setError('');
    setQueryLoading(true);
    try {
      const res = await apiJson<{
        answer: string;
        matchedChunks: Array<{ chunkId: string; index: number; score: number }>;
        totalChunksIndexed: number;
        model: string;
        latencyMs: number;
      }>('/api/files/query', {
        method: 'POST',
        body: JSON.stringify({
          fileId: file.id,
          fileName: file.name,
          question: qText,
          extractedText: file.extractedText || file.extractedSummary,
          chunks: chunksByFileId[file.id],
          language,
          responseMode: uploadQuality === 'high' ? 'balanced' : 'fast',
        }),
      });
      setDocQueryAnswer({
        fileId: file.id,
        answer: res.answer,
        model: res.model,
        latencyMs: res.latencyMs,
        matchedCount: res.matchedChunks.length,
        totalChunks: res.totalChunksIndexed,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document query failed.');
    } finally {
      setQueryLoading(false);
    }
  }

  async function handleCompareImages(e: React.FormEvent) {
    e.preventDefault();
    if (visionFiles.length === 0) return;
    setError('');
    setVisionLoading(true);
    try {
      const fd = new FormData();
      visionFiles.slice(0, 4).forEach((f) => fd.append('images', f));
      fd.append('prompt', visionPrompt.trim());
      fd.append('quality', visionQuality);
      fd.append('language', language);
      const res = await apiUpload<{
        analysis: string;
        imageCount: number;
        model: string;
        latencyMs: number;
      }>('/api/vision/compare', fd);
      setVisionResult(res);
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image comparison failed.');
    } finally {
      setVisionLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">
            {language === 'bn' ? 'নলেজ লাইব্রেরি ও ডকুমেন্ট রিডার' : 'Knowledge Library & Document Reader'}
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Fast Indexed PDF (OCR), DOCX, XLSX, PPTX, Audio/Video + Multi-Image Vision Comparison
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5">
            {(['fast', 'high'] as const).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setUploadQuality(q)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                  uploadQuality === q ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {q === 'fast' ? 'Fast Extract' : 'High Detail'}
              </button>
            ))}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.xlsx,.csv,.pptx,.jpg,.jpeg,.png,.webp,.mp3,.wav,.mp4,.mov"
            onChange={(e) => void handleUpload(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-2 disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Indexing & Analyzing...' : 'Upload & Index File'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {/* Folder & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {folders.map((folder) => (
            <button
              key={folder}
              type="button"
              onClick={() => setActiveFolder(folder)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeFolder === folder
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              {folder}
            </button>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = newFolderName.trim();
              if (trimmed && !folders.includes(trimmed)) {
                setFolders((prev) => [...prev, trimmed]);
                setActiveFolder(trimmed);
              }
              setNewFolderName('');
            }}
            className="flex items-center gap-1 ml-2"
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder..."
              aria-label="New folder name"
              className="w-28 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              aria-label="Create folder"
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search inside files..."
            aria-label="Search inside files"
            className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      {/* Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-2">
          {filtered.length === 0 ? (
            <div className="p-6 rounded-2xl border border-slate-800 bg-[#0b1224] text-center space-y-2">
              <FileText className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-sm font-medium text-slate-200">No files in this folder yet</p>
              <p className="text-xs text-slate-400">
                Upload PDF, DOCX, TXT, XLSX, CSV, PPTX, Images, Audio, or Video to index & query instantly.
              </p>
            </div>
          ) : (
            filtered.map((file) => (
              <div
                key={file.id}
                className={`p-3.5 rounded-xl border transition-colors ${
                  selectedFile?.id === file.id
                    ? 'bg-blue-950/30 border-blue-500/60'
                    : 'bg-[#0b1224] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(file.id)}
                    className="text-left flex-1 min-w-0"
                  >
                    <p className="text-sm font-semibold text-white truncate">{file.name}</p>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {file.folder} · {(file.sizeBytes / 1024).toFixed(1)} KB
                      {chunksByFileId[file.id] ? ` · ${chunksByFileId[file.id].length} indexed chunks` : ''}
                    </p>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const next = window.prompt('Rename file:', file.name);
                        if (next && next.trim()) void onRenameFile(file.id, next.trim());
                      }}
                      className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-white hover:bg-slate-800"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${file.name}`}
                      onClick={() => void onDeleteFile(file.id)}
                      className="p-1.5 rounded text-slate-400 hover:text-red-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="lg:col-span-7">
          {selectedFile ? (
            <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
              <div className="border-b border-slate-800 pb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">{selectedFile.name}</h3>
                  <p className="text-xs text-slate-400 mt-0.5">{selectedFile.mimeType}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAskAboutFile(selectedFile, `Summarize and analyze "${selectedFile.name}"`)
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200"
                >
                  Open in Document Chat
                </button>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-blue-400">Extracted Summary</h4>
                <div className="prose prose-invert prose-sm max-w-none text-slate-200 max-h-56 overflow-y-auto">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{selectedFile.extractedSummary}</ReactMarkdown>
                </div>
              </div>

              {selectedFile.extractedText && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-400">Extracted Content Preview</h4>
                  <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap">
                    {selectedFile.extractedText.slice(0, 6000)}
                  </pre>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!question.trim()) return;
                  void handleIndexedDocumentQuery(selectedFile, question.trim());
                  setQuestion('');
                }}
                className="flex gap-2 pt-2 border-t border-slate-800"
              >
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask an instant indexed question about this file..."
                  aria-label="Ask AI about this file"
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={queryLoading || !question.trim()}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap disabled:opacity-50"
                >
                  {queryLoading ? 'Searching Index...' : 'Instant Chunk Q&A'}
                </button>
              </form>

              {docQueryAnswer && docQueryAnswer.fileId === selectedFile.id && (
                <div className="rounded-xl border border-blue-800/50 bg-slate-950 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-300 font-mono tabular-nums">
                    <span>
                      Matched {docQueryAnswer.matchedCount} of {docQueryAnswer.totalChunks} indexed chunks
                    </span>
                    <span>
                      {docQueryAnswer.latencyMs}ms · {docQueryAnswer.model}
                    </span>
                  </div>
                  <div className="prose prose-invert prose-sm max-w-none text-slate-100">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{docQueryAnswer.answer}</ReactMarkdown>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-8 text-center text-xs text-slate-400">
              Select a file on the left to inspect its indexed content and run instant chunk Q&A.
            </div>
          )}
        </div>
      </div>

      {/* Multi-Image Understanding & Comparison */}
      <form
        onSubmit={(e) => void handleCompareImages(e)}
        className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              {language === 'bn'
                ? 'দ্রুত ইমেজ বিশ্লেষণ ও একাধিক ছবি তুলনা (OCR)'
                : 'Fast Image Understanding & Multi-Image Comparison (OCR)'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Select 1 to 4 images for rapid text extraction (OCR), VQA, or side-by-side visual comparison.
            </p>
          </div>
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5">
            {(['fast', 'high'] as const).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setVisionQuality(q)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                  visionQuality === q ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {q === 'fast' ? 'Fast Vision' : 'High Detail'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={visionInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={(e) => setVisionFiles(Array.from(e.target.files ?? []).slice(0, 4))}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => visionInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <ImageIcon className="w-4 h-4 text-blue-400" />
            <span>
              {visionFiles.length > 0
                ? `${visionFiles.length} image(s) selected`
                : 'Select 1–4 Images'}
            </span>
          </button>

          <input
            type="text"
            value={visionPrompt}
            onChange={(e) => setVisionPrompt(e.target.value)}
            placeholder="Compare diagrams, extract all Bengali/English text, or inspect differences..."
            aria-label="Image comparison question"
            className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
          />

          <button
            type="submit"
            disabled={visionLoading || visionFiles.length === 0}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-40"
          >
            {visionLoading ? 'Analyzing...' : 'Analyze / Compare'}
          </button>
        </div>

        {visionResult && (
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-2">
            <p className="text-[11px] font-mono text-blue-300 tabular-nums">
              {visionResult.imageCount} image(s) · {visionResult.latencyMs}ms · {visionResult.model}
            </p>
            <div className="prose prose-invert prose-sm max-w-none text-slate-100">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{visionResult.analysis}</ReactMarkdown>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. AI Internet Search Engine                                               */
/* -------------------------------------------------------------------------- */
export function InternetSearchView({
  history,
  language,
  onSaveSearch,
  onUsageRefresh,
}: {
  history: SearchRecordItem[];
  language: AppLanguage;
  onSaveSearch: (record: SearchRecordItem) => Promise<void>;
  onUsageRefresh: () => void;
}) {
  const [mode, setMode] = useState<'web' | 'news' | 'research' | 'url'>('web');
  const [responseMode, setResponseMode] = useState<ResponseMode>('balanced');
  const [query, setQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeResult, setActiveResult] = useState<{
    summary: string;
    sources: GroundingSource[];
    latencyMs?: number;
    model?: string;
  } | null>(null);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiJson<{
        summary: string;
        sources: GroundingSource[];
        latencyMs?: number;
        model?: string;
      }>('/api/search', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          query,
          url: mode === 'url' ? urlInput : undefined,
          language,
          responseMode,
        }),
      });
      setActiveResult({
        summary: data.summary,
        sources: data.sources,
        latencyMs: data.latencyMs,
        model: data.model,
      });
      await onSaveSearch({
        id: `srch_${Date.now()}`,
        query: mode === 'url' ? urlInput : query,
        summary: data.summary,
        sources: data.sources,
        createdAt: Date.now(),
      });
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">
          {language === 'bn' ? 'AI ইন্টারনেট সার্চ ইঞ্জিন' : 'AI Internet Search Engine'}
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Fast Live Google Search grounding, News, Research & Website URL analysis with verified citations
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['web', 'Web Search'],
              ['news', 'News Search'],
              ['research', 'Research'],
              ['url', 'Website Link Analysis'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                mode === key
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5">
          {(['fast', 'balanced', 'deep'] as const).map((rm) => (
            <button
              key={rm}
              type="button"
              onClick={() => setResponseMode(rm)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium capitalize ${
                responseMode === rm ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              {rm}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={(e) => void handleSearch(e)} className="flex flex-col sm:flex-row gap-2">
        {mode === 'url' && (
          <input
            type="url"
            required
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/article"
            aria-label="Website URL to analyze"
            className="sm:w-72 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
          />
        )}
        <input
          type="text"
          required={mode !== 'url'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            mode === 'url' ? 'Optional question about this page...' : 'Search real-time web information...'
          }
          aria-label="Search query"
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <Globe className="w-4 h-4" />
          <span>{loading ? 'Searching...' : 'Search Live'}</span>
        </button>
      </form>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {activeResult && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
          {typeof activeResult.latencyMs === 'number' && (
            <p className="text-[11px] font-mono text-blue-300 tabular-nums">
              {activeResult.latencyMs}ms · {activeResult.model} · {activeResult.sources.length} source(s)
            </p>
          )}
          <div className="prose prose-invert prose-sm max-w-none">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeResult.summary}</ReactMarkdown>
          </div>
          {activeResult.sources.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <h3 className="text-xs font-semibold text-slate-400">Source Citations</h3>
              <ul className="space-y-1">
                {activeResult.sources.map((src) => (
                  <li key={src.uri}>
                    <a
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 underline"
                    >
                      <span>{src.title}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-white">Recent Search History</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {history.slice(0, 8).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveResult({ summary: item.summary, sources: item.sources })}
                className="text-left p-3.5 rounded-xl border border-slate-800 bg-[#0b1224] hover:border-blue-500/60 transition-colors"
              >
                <p className="text-sm font-medium text-white truncate">{item.query}</p>
                <p className="text-xs text-slate-400 mt-1 line-clamp-2">{item.summary}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. AI Multilingual Translator + Live Voice Translation                     */
/* -------------------------------------------------------------------------- */
export function TranslatorView({
  language,
  avatarVoice,
  onUsageRefresh,
}: {
  language: AppLanguage;
  avatarVoice: AvatarVoice;
  onUsageRefresh: () => void;
}) {
  const [sourceLang, setSourceLang] = useState('Auto Detect');
  const [targetLang, setTargetLang] = useState('Bengali');
  const [tone, setTone] = useState<TranslationTone>('formal');
  const [sourceText, setSourceText] = useState('');
  const [translated, setTranslated] = useState('');
  const [notes, setNotes] = useState('');
  const [detectedLang, setDetectedLang] = useState('');
  const [latencyInfo, setLatencyInfo] = useState('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');
  const [liveActive, setLiveActive] = useState(false);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveCtxRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const playerRef = useRef<LivePcmPlayer | null>(null);
  const ttsPlayerRef = useRef<LivePcmPlayer | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      ttsAbortRef.current?.abort();
      ttsPlayerRef.current?.dispose();
    };
  }, []);

  const languagesList = [
    'Bengali',
    'English',
    'Arabic',
    'Hindi',
    'Urdu',
    'Spanish',
    'French',
    'German',
    'Japanese',
    'Turkish',
  ];

  const langCodes: Record<string, string> = {
    Bengali: 'bn',
    English: 'en',
    Arabic: 'ar',
    Hindi: 'hi',
    Urdu: 'ur',
    Spanish: 'es',
    French: 'fr',
    German: 'de',
    Japanese: 'ja',
    Turkish: 'tr',
  };

  async function handleTranslate(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceText.trim()) return;
    setError('');
    setLoading(true);
    try {
      const data = await apiJson<{
        translatedText: string;
        detectedSourceLanguage: string;
        pronunciationOrNotes: string;
        chunkCount?: number;
        cacheHit?: boolean;
        latencyMs?: number;
        model?: string;
        completeness?: { complete: boolean; note: string };
      }>('/api/translate', {
        method: 'POST',
        body: JSON.stringify({ text: sourceText, sourceLang, targetLang, tone }),
      });
      setTranslated(data.translatedText);
      setDetectedLang(data.detectedSourceLanguage);
      setNotes(data.pronunciationOrNotes);
      setLatencyInfo(
        [
          typeof data.latencyMs === 'number' ? `${data.latencyMs}ms` : '',
          data.model || '',
          data.cacheHit ? 'Cached' : '',
          data.completeness && !data.completeness.complete ? 'Check completeness' : '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setLoading(false);
    }
  }

  async function speakTranslation() {
    if (!translated.trim()) return;
    if (speaking) {
      ttsAbortRef.current?.abort();
      ttsPlayerRef.current?.interrupt();
      setSpeaking(false);
      return;
    }

    setError('');
    setSpeaking(true);
    ttsAbortRef.current?.abort();
    ttsPlayerRef.current?.dispose();

    const ac = new AbortController();
    ttsAbortRef.current = ac;
    const player = new LivePcmPlayer({
      onSpeakingChange: (active) => {
        if (!active) setSpeaking(false);
      },
    });
    ttsPlayerRef.current = player;

    try {
      await streamTtsAudio(
        { text: translated.slice(0, 2200), voice: avatarVoice },
        (chunk) => player.enqueuePcmBase64(chunk),
        ac.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSpeaking(false);
        setError(err instanceof Error ? err.message : 'Voice playback failed.');
      }
    }
  }

  function handleCopyTranslation() {
    if (!translated) return;
    void navigator.clipboard.writeText(translated);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function toggleLiveInterpreter() {
    if (liveActive) {
      liveWsRef.current?.close();
      liveStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (liveCtxRef.current && liveCtxRef.current.state !== 'closed') {
        void liveCtxRef.current.close();
      }
      playerRef.current?.dispose();
      setLiveActive(false);
      return;
    }

    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveStreamRef.current = stream;
      const ctx = new AudioContext({ sampleRate: 16000 });
      liveCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      src.connect(proc);
      proc.connect(ctx.destination);

      const player = new LivePcmPlayer();
      playerRef.current = player;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const code = langCodes[targetLang] || 'en';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live?mode=translate&targetLang=${code}`);
      liveWsRef.current = ws;

      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data) as { type: string; data?: string; text?: string; error?: string };
        if (msg.type === 'audio' && msg.data) player.enqueuePcmBase64(msg.data);
        if (msg.type === 'inputTranscript' && msg.text) {
          setLiveLog((prev) => [...prev.slice(-12), `Heard: ${msg.text}`]);
        }
        if (msg.type === 'outputTranscript' && msg.text) {
          setLiveLog((prev) => [...prev.slice(-12), `${targetLang}: ${msg.text}`]);
        }
        if (msg.type === 'error' && msg.error) setError(msg.error);
      };

      proc.onaudioprocess = (ev) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ audio: float32ToPcm16Base64(ev.inputBuffer.getChannelData(0)) }));
        }
      };

      setLiveActive(true);
    } catch {
      setError('Microphone permission is required for Live Conversation Translation.');
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">
            {language === 'bn' ? 'AI ইনস্ট্যান্ট বহুভাষিক অনুবাদক' : 'AI Instant Multilingual Translator'}
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Bengali · English · Arabic · Hindi · Urdu + Formal/Informal Tone & Chunked Long-Text Translation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5" role="group" aria-label="Translation tone">
            {(
              [
                ['formal', language === 'bn' ? 'আনুষ্ঠানিক (Formal)' : 'Formal'],
                ['informal', language === 'bn' ? 'সহজ/আন্তরিক (Informal)' : 'Informal'],
              ] as const
            ).map(([tKey, label]) => (
              <button
                key={tKey}
                type="button"
                onClick={() => setTone(tKey)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  tone === tKey ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void toggleLiveInterpreter()}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors ${
              liveActive
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white'
            }`}
          >
            {liveActive ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>{liveActive ? 'Stop Live Voice Translation' : 'Start Live Voice Translation'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {liveLog.length > 0 && (
        <div className="p-4 rounded-xl bg-[#0b1224] border border-indigo-800/60 space-y-1 text-xs text-slate-200">
          <p className="font-semibold text-indigo-300 mb-1">Live Interpreter Feed</p>
          {liveLog.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      )}

      <form onSubmit={(e) => void handleTranslate(e)} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Side-by-side Original Text Panel */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label htmlFor="src-lang" className="text-xs font-semibold text-slate-200 block">
                Original Text
              </label>
              {detectedLang && sourceLang === 'Auto Detect' && (
                <span className="text-[11px] text-blue-400">Detected: {detectedLang}</span>
              )}
            </div>
            <select
              id="src-lang"
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="Auto Detect">Auto Detect</option>
              {languagesList.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={8}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="Paste short or multi-paragraph text in Bengali, English, Arabic, Hindi, Urdu..."
            aria-label="Original text"
            className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-sm text-white focus:outline-none focus:border-blue-500"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 tabular-nums">
              {sourceText.trim().length} chars
            </span>
            <button
              type="submit"
              disabled={loading || !sourceText.trim()}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{loading ? 'Translating Chunks...' : `Translate (${tone})`}</span>
            </button>
          </div>
        </div>

        {/* Side-by-side Translated Text Panel */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label htmlFor="tgt-lang" className="text-xs font-semibold text-slate-200 block">
                Translated Text
              </label>
              {latencyInfo && (
                <span className="text-[11px] font-mono text-emerald-400 tabular-nums">{latencyInfo}</span>
              )}
            </div>
            <select
              id="tgt-lang"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              {languagesList.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="min-h-[196px] rounded-xl bg-slate-950 border border-slate-800 p-3 text-sm text-slate-100 whitespace-pre-wrap">
            {translated || <span className="text-slate-500">Translation output will appear here.</span>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400 truncate max-w-[260px]">{notes}</p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!translated}
                onClick={handleCopyTranslation}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1.5 disabled:opacity-40"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Translation'}</span>
              </button>
              <button
                type="button"
                disabled={!translated}
                onClick={() => void speakTranslation()}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1.5 disabled:opacity-40"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>{speaking ? 'Stop' : 'Voice Output'}</span>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. AI Image Generation Studio                                              */
/* -------------------------------------------------------------------------- */
export function ImageStudioView({
  services,
  onUsageRefresh,
}: {
  services: ServiceHealthStatus | null;
  onUsageRefresh: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('Photorealistic Editorial');
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [gallery, setGallery] = useState<Array<{ id: string; prompt: string; url: string }>>([]);
  const [refBase64, setRefBase64] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function enhancePrompt() {
    if (!prompt.trim()) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiJson<{ enhancedPrompt: string }>('/api/studio/image', {
        method: 'POST',
        body: JSON.stringify({ mode: 'enhance', prompt, style }),
      });
      setPrompt(res.enhancedPrompt);
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt enhancement failed.');
    } finally {
      setLoading(false);
    }
  }

  async function generateImage() {
    if (!prompt.trim()) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiJson<{ imageUrl: string }>('/api/studio/image', {
        method: 'POST',
        body: JSON.stringify({
          mode: refBase64 ? 'edit' : 'generate',
          prompt,
          style,
          aspectRatio,
          referenceImageBase64: refBase64 || undefined,
        }),
      });
      setGallery((prev) => [{ id: `img_${Date.now()}`, prompt, url: res.imageUrl }, ...prev]);
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image generation failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">AI Image Generation Studio</h2>
        <p className="text-xs text-slate-400 mt-1">
          Text-to-Image, Reference Image Editing, Prompt Enhancement & High-Resolution Export
        </p>
      </div>

      {!services?.paidMediaModels.connected && (
        <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-700/50 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Image Generation Model Status: Paid API Key Required (Not Connected)</p>
            <p className="text-amber-300/80 mt-0.5">
              Prompt Enhancement works immediately via Gemini Hydrogen. Pixel generation (`gemini-3.1-flash-lite-image`) requires a billing-enabled `GEMINI_API_KEY` in Settings &gt; Secrets.
            </p>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the image you want to create or edit..."
          aria-label="Image prompt"
          className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-sm text-white focus:outline-none focus:border-blue-500"
        />
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            aria-label="Image style"
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            {['Photorealistic Editorial', 'Architectural 3D', 'Minimalist Studio', 'Oil Painting', 'Digital Illustration'].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>

          <select
            value={aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value as typeof aspectRatio)}
            aria-label="Aspect ratio"
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            {(['1:1', '16:9', '9:16', '4:3', '3:4'] as const).map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <label className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-300 cursor-pointer hover:text-white">
            <span>{refBase64 ? 'Reference Loaded' : 'Upload Reference (Optional)'}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const reader = new FileReader();
                reader.onload = () => setRefBase64(String(reader.result || ''));
                reader.readAsDataURL(f);
              }}
            />
          </label>

          <div className="flex-1" />

          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void enhancePrompt()}
            className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center gap-1.5 disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>Enhance Prompt</span>
          </button>

          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void generateImage()}
            className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-40"
          >
            <ImageIcon className="w-4 h-4" />
            <span>{loading ? 'Generating...' : 'Generate Image'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {gallery.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {gallery.map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-800 bg-[#0b1224] overflow-hidden">
              <img src={item.url} alt={item.prompt} className="w-full aspect-square object-cover" />
              <div className="p-3 flex items-center justify-between gap-2">
                <p className="text-xs text-slate-300 truncate">{item.prompt}</p>
                <a
                  href={item.url}
                  download={`nasir-ai-${item.id}.png`}
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:text-white"
                  aria-label="Download generated image"
                >
                  <Download className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. AI Video Generation Studio                                              */
/* -------------------------------------------------------------------------- */
export function VideoStudioView({
  services,
  onUsageRefresh,
}: {
  services: ServiceHealthStatus | null;
  onUsageRefresh: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState('5s');
  const [storyboard, setStoryboard] = useState('');
  const [jobs, setJobs] = useState<Array<{ id: string; prompt: string; status: string; url?: string; error?: string }>>([]);
  const [loading, setLoading] = useState(false);

  async function planScenes() {
    if (!prompt.trim()) return;
    setLoading(true);
    try {
      const res = await apiJson<{ storyboard: string }>('/api/studio/video', {
        method: 'POST',
        body: JSON.stringify({ mode: 'plan', prompt, aspectRatio, duration }),
      });
      setStoryboard(res.storyboard);
      onUsageRefresh();
    } finally {
      setLoading(false);
    }
  }

  async function generateVideo() {
    if (!prompt.trim()) return;
    const jobId = `vid_${Date.now()}`;
    setJobs((prev) => [{ id: jobId, prompt, status: 'Processing' }, ...prev]);
    setLoading(true);
    try {
      const res = await apiJson<{ status: string; videoUrl?: string }>('/api/studio/video', {
        method: 'POST',
        body: JSON.stringify({ mode: 'generate', prompt, aspectRatio, duration }),
      });
      setJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, status: 'Completed', url: res.videoUrl } : j)),
      );
      onUsageRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video generation failed.';
      setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, status: 'Failed', error: msg } : j)));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">AI Video Generation Studio</h2>
        <p className="text-xs text-slate-400 mt-1">
          Text-to-Video, Scene Storyboard Planning & Real-Time Job Status
        </p>
      </div>

      {!services?.paidMediaModels.connected && (
        <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-700/50 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Video Rendering Model Status: Paid API Key Required (Not Connected)</p>
            <p className="text-amber-300/80 mt-0.5">
              Scene Planning & Video Prompt Architecture run immediately. Full video synthesis (`gemini-omni-1.2-flash`) requires a billing-enabled `GEMINI_API_KEY`.
            </p>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe your video scene, camera movement, and atmosphere..."
          aria-label="Video prompt"
          className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-sm text-white focus:outline-none focus:border-blue-500"
        />
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16')}
            aria-label="Video aspect ratio"
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            <option value="16:9">16:9 Landscape</option>
            <option value="9:16">9:16 Portrait</option>
          </select>
          <select
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            aria-label="Video duration"
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            <option value="5s">5 seconds</option>
            <option value="8s">8 seconds</option>
            <option value="10s">10 seconds</option>
          </select>
          <div className="flex-1" />
          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void planScenes()}
            className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 disabled:opacity-40"
          >
            Plan Scene Storyboard
          </button>
          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void generateVideo()}
            className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-40"
          >
            <Video className="w-4 h-4" />
            <span>Generate Video</span>
          </button>
        </div>
      </div>

      {storyboard && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 prose prose-invert prose-sm max-w-none">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{storyboard}</ReactMarkdown>
        </div>
      )}

      {jobs.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-white">Video Generation History</h3>
          {jobs.map((job) => (
            <div key={job.id} className="p-4 rounded-xl border border-slate-800 bg-[#0b1224] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-white truncate">{job.prompt}</span>
                <span className={job.status === 'Failed' ? 'text-red-400' : 'text-blue-400'}>
                  Status: {job.status}
                </span>
              </div>
              {job.error && <p className="text-xs text-red-300">{job.error}</p>}
              {job.url && (
                <div className="space-y-2">
                  <video src={job.url} controls className="w-full max-w-lg rounded-lg" />
                  <a
                    href={job.url}
                    download={`${job.id}.mp4`}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-400 underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Video</span>
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. AI Coding Studio (Sandboxed Preview)                                    */
/* -------------------------------------------------------------------------- */
export function CodingStudioView({
  onSaveProject,
  onUsageRefresh,
}: {
  onSaveProject: (proj: StudioProjectItem) => Promise<void>;
  onUsageRefresh: () => void;
}) {
  const [language, setLanguage] = useState('HTML/CSS/JS');
  const [prompt, setPrompt] = useState('');
  const [code, setCode] = useState(
    `<!doctype html>
<html>
  <head>
    <style>
      body { font-family: system-ui; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 90vh; margin: 0; }
      .card { padding: 24px 32px; border-radius: 16px; background: #1e293b; border: 1px solid #334155; text-align: center; }
      button { margin-top: 12px; padding: 10px 18px; border-radius: 10px; border: 0; background: #3b82f6; color: white; font-weight: 600; cursor: pointer; }
    </style>
  </head>
  <body>
    <div class="card">
      <h2>NASIR AI Sandbox</h2>
      <p id="count">Clicks: 0</p>
      <button onclick="window._c=(window._c||0)+1;document.getElementById('count').textContent='Clicks: '+window._c">Run Interactive Test</button>
    </div>
  </body>
</html>`,
  );
  const [previewHtml, setPreviewHtml] = useState(code);
  const [explanation, setExplanation] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runCodeAction(action: 'generate' | 'explain' | 'debug') {
    setError('');
    setLoading(true);
    try {
      const res = await apiJson<{ code: string; explanation: string; previewHtml: string }>(
        '/api/studio/code',
        {
          method: 'POST',
          body: JSON.stringify({ action, language, prompt, currentCode: code }),
        },
      );
      setCode(res.code);
      setExplanation(res.explanation);
      if (res.previewHtml) setPreviewHtml(res.previewHtml);
      onUsageRefresh();
      await onSaveProject({
        id: `code_${Date.now()}`,
        kind: 'code',
        title: prompt.slice(0, 60) || `${language} Sandbox`,
        prompt,
        codeHtml: res.code.slice(0, 90000),
        language,
        status: 'ready',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coding assistant failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">AI Coding Studio</h2>
          <p className="text-xs text-slate-400 mt-1">
            HTML · CSS · JavaScript · React · Python with Sandboxed Live Preview
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            aria-label="Programming language"
            className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          >
            {['HTML/CSS/JS', 'React', 'Python', 'TypeScript'].map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setPreviewHtml(code)}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Sandbox</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe a website, component, or bug to fix..."
          aria-label="Coding instruction"
          className="flex-1 min-w-[240px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCodeAction('generate')}
          className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-40"
        >
          Generate
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCodeAction('explain')}
          className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 disabled:opacity-40"
        >
          Explain
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCodeAction('debug')}
          className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 disabled:opacity-40"
        >
          Debug
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-3 flex flex-col">
          <div className="flex items-center justify-between text-xs text-slate-400 pb-2">
            <span className="flex items-center gap-1.5">
              <Code2 className="w-4 h-4 text-blue-400" />
              <span>Source Code</span>
            </span>
          </div>
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-label="Code editor"
            rows={16}
            className="w-full flex-1 rounded-xl bg-slate-950 border border-slate-800 p-3 font-mono text-xs text-blue-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-3 flex flex-col">
          <p className="text-xs text-slate-400 pb-2">Sandboxed Live Preview</p>
          <iframe
            title="NASIR AI Code Sandbox"
            sandbox="allow-scripts"
            srcDoc={previewHtml}
            className="w-full h-[340px] rounded-xl border border-slate-800 bg-slate-950"
          />
        </div>
      </div>

      {explanation && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 prose prose-invert prose-sm max-w-none">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{explanation}</ReactMarkdown>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. AI Education Teacher                                                    */
/* -------------------------------------------------------------------------- */
export function EducationView({
  files,
  language,
  onUsageRefresh,
}: {
  files: KnowledgeFileItem[];
  language: AppLanguage;
  onUsageRefresh: () => void;
}) {
  const [mode, setMode] = useState<'explain' | 'quiz' | 'study-plan'>('explain');
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState('High School');
  const [selectedFileId, setSelectedFileId] = useState('');
  const [lesson, setLesson] = useState('');
  const [quiz, setQuiz] = useState<{
    title: string;
    questions: Array<{
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
    }>;
  } | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runTeacher(e: React.FormEvent) {
    e.preventDefault();
    if (!topic.trim()) return;
    setError('');
    setLoading(true);
    setQuiz(null);
    setLesson('');
    setAnswers({});

    try {
      const refFile = files.find((f) => f.id === selectedFileId);
      const data = await apiJson<{ lesson?: string; quiz?: typeof quiz }>('/api/education', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          topic,
          level,
          language,
          documentText: refFile?.extractedText || refFile?.extractedSummary || '',
        }),
      });
      if (data.quiz) setQuiz(data.quiz);
      if (data.lesson) setLesson(data.lesson);
      onUsageRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Education request failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">
          {language === 'bn' ? 'ব্যক্তিগত AI শিক্ষক' : 'Personal AI Education Teacher'}
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Bengali & English Lessons · Math & Science Solver · Quiz Generation · Study Plans
        </p>
      </div>

      <form onSubmit={(e) => void runTeacher(e)} className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['explain', 'Explain Topic'],
              ['quiz', 'Generate Quiz'],
              ['study-plan', '7-Day Study Plan'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium ${
                mode === k
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g., Quadratic Equations, Photosynthesis, English Grammar..."
            aria-label="Study topic"
            className="md:col-span-2 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
          />
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            aria-label="Education level"
            className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
          >
            {['Primary School', 'High School', 'College / HSC', 'University', 'Professional'].map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <select
            value={selectedFileId}
            onChange={(e) => setSelectedFileId(e.target.value)}
            aria-label="Reference document"
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 max-w-xs"
          >
            <option value="">No reference document</option>
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                Use File: {f.name}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-2 disabled:opacity-40"
          >
            <BookOpen className="w-4 h-4" />
            <span>{loading ? 'Preparing...' : 'Start Learning'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {lesson && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-6 prose prose-invert prose-sm max-w-none">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{lesson}</ReactMarkdown>
        </div>
      )}

      {quiz && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-6 space-y-5">
          <h3 className="text-lg font-semibold text-white">{quiz.title}</h3>
          {quiz.questions.map((q, qi) => {
            const chosen = answers[qi];
            return (
              <div key={qi} className="space-y-2 pb-4 border-b border-slate-800 last:border-0">
                <p className="text-sm font-medium text-white">
                  {qi + 1}. {q.question}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {q.options.map((opt, oi) => {
                    const isPicked = chosen === oi;
                    const isRight = oi === q.correctIndex;
                    return (
                      <button
                        key={oi}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [qi]: oi }))}
                        className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                          chosen === undefined
                            ? 'bg-slate-900 border-slate-800 text-slate-200 hover:border-blue-500'
                            : isRight
                              ? 'bg-emerald-950/60 border-emerald-600 text-emerald-200'
                              : isPicked
                                ? 'bg-red-950/60 border-red-600 text-red-200'
                                : 'bg-slate-900/50 border-slate-800 text-slate-400'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {chosen !== undefined && <p className="text-xs text-slate-300 mt-1">{q.explanation}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. AI Meeting Assistant                                                    */
/* -------------------------------------------------------------------------- */
export function MeetingsView({
  meetings,
  language,
  onSaveMeeting,
  onDeleteMeeting,
}: {
  meetings: MeetingNoteItem[];
  language: AppLanguage;
  onSaveMeeting: (note: MeetingNoteItem) => Promise<void>;
  onDeleteMeeting: (id: string) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [consent, setConsent] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [summary, setSummary] = useState('');
  const [actionItems, setActionItems] = useState('');
  const [recording, setRecording] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!consent) {
      setError('Participant consent must be confirmed before recording any meeting.');
      return;
    }
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setLoading(true);
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'meeting.webm');
          fd.append('summarizeMeeting', 'true');
          fd.append('language', language);
          const res = await apiUpload<{ transcript: string; summary: string; actionItems: string }>(
            '/api/transcribe',
            fd,
          );
          setTranscript((prev) => `${prev ? `${prev}\n` : ''}${res.transcript}`);
          if (res.summary) setSummary(res.summary);
          if (res.actionItems) setActionItems(res.actionItems);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Meeting transcription failed.');
        } finally {
          setLoading(false);
        }
      };
      rec.start();
      setRecording(true);
    } catch {
      setError('Microphone access denied.');
    }
  }

  async function summarizeAndSave() {
    if (!consent) {
      setError('Confirm participant consent before saving meeting notes.');
      return;
    }
    if (!transcript.trim()) {
      setError('Provide or record a transcript first.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await apiJson<{ summary: string; actionItems: string }>('/api/meetings/summarize', {
        method: 'POST',
        body: JSON.stringify({ transcript, consentConfirmed: true, language }),
      });
      setSummary(res.summary);
      setActionItems(res.actionItems);
      await onSaveMeeting({
        id: `mtg_${Date.now()}`,
        title: title.trim() || `Meeting ${new Date().toLocaleDateString()}`,
        consentConfirmed: true,
        transcript,
        summary: res.summary,
        actionItems: res.actionItems,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Summarization failed.');
    } finally {
      setLoading(false);
    }
  }

  function exportMarkdown(note: { title: string; summary: string; actionItems: string; transcript: string }) {
    const md = `# ${note.title}\n\n## Summary\n${note.summary}\n\n## Action Items\n${note.actionItems}\n\n## Transcript\n${note.transcript}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${note.title.replace(/\s+/g, '-').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">AI Meeting Assistant</h2>
        <p className="text-xs text-slate-400 mt-1">
          Consent-Required Recording · Transcription · Summary · Action Items · Export
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
        <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer p-3 rounded-xl bg-slate-900 border border-slate-800">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 accent-blue-500"
          />
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
            <span>
              I confirm all meeting participants have explicitly consented to audio recording and transcription.
            </span>
          </span>
        </label>

        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Meeting title (e.g., Product Roadmap Sync)"
            aria-label="Meeting title"
            className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
          />
          <button
            type="button"
            onClick={() => void toggleRecording()}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 ${
              recording ? 'bg-red-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>{recording ? 'Stop & Transcribe' : 'Record Consented Audio'}</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void summarizeAndSave()}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-40"
          >
            {loading ? 'Summarizing...' : 'Summarize & Save'}
          </button>
        </div>

        <textarea
          rows={5}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="Recorded transcript appears here, or paste meeting notes to extract summary & action items..."
          aria-label="Meeting transcript"
          className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-sm text-white"
        />

        {(summary || actionItems) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
              <h3 className="text-xs font-semibold text-blue-400">Summary & Important Points</h3>
              <p className="text-xs text-slate-200 whitespace-pre-wrap">{summary}</p>
            </div>
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
              <h3 className="text-xs font-semibold text-emerald-400">Action Items</h3>
              <p className="text-xs text-slate-200 whitespace-pre-wrap">{actionItems}</p>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {meetings.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-white">Saved Meetings</h3>
          {meetings.map((m) => (
            <div key={m.id} className="p-4 rounded-xl border border-slate-800 bg-[#0b1224] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">{m.title}</p>
                <p className="text-xs text-slate-400 truncate">{m.summary}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => exportMarkdown(m)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteMeeting(m.id)}
                  aria-label={`Delete ${m.title}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-300"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 9. AI Personal Memory                                                      */
/* -------------------------------------------------------------------------- */
export function MemoryView({
  memories,
  memoryEnabled,
  onToggleMasterMemory,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
}: {
  memories: PersonalMemoryItem[];
  memoryEnabled: boolean;
  onToggleMasterMemory: (enabled: boolean) => Promise<void>;
  onAddMemory: (content: string, category: PersonalMemoryItem['category']) => Promise<void>;
  onUpdateMemory: (id: string, updates: Partial<PersonalMemoryItem>) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}) {
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<PersonalMemoryItem['category']>('preference');
  const [search, setSearch] = useState('');

  const filtered = memories.filter((m) => m.content.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">AI Personal Memory</h2>
          <p className="text-xs text-slate-400 mt-1">
            Full user control over preferences, facts, and context remembered by NASIR AI
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onToggleMasterMemory(!memoryEnabled)}
          className={`px-4 py-2 rounded-xl border text-xs font-semibold transition-colors ${
            memoryEnabled
              ? 'bg-emerald-950/60 border-emerald-600/60 text-emerald-200'
              : 'bg-slate-900 border-slate-700 text-slate-300'
          }`}
        >
          {memoryEnabled ? 'Memory Active' : 'Memory Paused (Off)'}
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!content.trim()) return;
          void onAddMemory(content.trim(), category);
          setContent('');
        }}
        className="flex flex-col sm:flex-row gap-2"
      >
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as PersonalMemoryItem['category'])}
          aria-label="Memory category"
          className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
        >
          <option value="preference">Preference</option>
          <option value="fact">Fact</option>
          <option value="goal">Goal</option>
          <option value="context">Context</option>
        </select>
        <input
          type="text"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Add something NASIR AI should remember (e.g., 'I prefer concise Bengali explanations')"
          aria-label="New memory content"
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
        />
        <button
          type="submit"
          className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>Save Memory</span>
        </button>
      </form>

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search memories..."
        aria-label="Search memories"
        className="w-full max-w-sm px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
      />

      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <p className="text-xs text-slate-400">No personal memories stored yet.</p>
        ) : (
          filtered.map((mem) => (
            <div
              key={mem.id}
              className="p-4 rounded-xl border border-slate-800 bg-[#0b1224] flex items-center justify-between gap-4"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs text-blue-400 capitalize">{mem.category}</p>
                <p className="text-sm text-slate-100 mt-0.5">{mem.content}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void onUpdateMemory(mem.id, { enabled: !mem.enabled })}
                  className={`px-2.5 py-1 rounded-lg text-xs border ${
                    mem.enabled
                      ? 'bg-blue-950/50 border-blue-600/50 text-blue-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {mem.enabled ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = window.prompt('Edit memory:', mem.content);
                    if (next && next.trim()) void onUpdateMemory(mem.id, { content: next.trim() });
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-300 hover:text-white"
                >
                  Edit
                </button>
                <button
                  type="button"
                  aria-label="Delete memory"
                  onClick={() => void onDeleteMemory(mem.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-300"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 10. AI Multi-Agent Team Directory                                          */
/* -------------------------------------------------------------------------- */
export function AgentsDirectoryView({
  activeAgentId,
  language,
  onSelectAgent,
}: {
  activeAgentId: AgentId;
  language: AppLanguage;
  onSelectAgent: (agentId: AgentId, targetView: WorkspaceView) => void;
}) {
  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">
          {language === 'bn' ? 'NASIR AI মাল্টি-এজেন্ট টিম' : 'NASIR AI Multi-Agent Team'}
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          10 specialized AI assistants configured for research, coding, education, translation, media & productivity
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {AGENTS.map((agent, idx) => {
          const isActive = agent.id === activeAgentId;
          return (
            <div
              key={agent.id}
              className={`p-5 rounded-2xl border transition-colors flex flex-col justify-between gap-4 ${
                isActive
                  ? 'bg-blue-950/30 border-blue-500/70'
                  : 'bg-[#0b1224] border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-blue-400 tabular-nums">
                  {(idx + 1).toString().padStart(2, '0')}. {language === 'bn' ? agent.roleBn : agent.roleEn}
                </p>
                <h3 className="text-base font-semibold text-white">
                  {language === 'bn' ? agent.nameBn : agent.nameEn}
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {language === 'bn' ? agent.descriptionBn : agent.descriptionEn}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectAgent(agent.id, 'chat')}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                >
                  Chat with Agent
                </button>
                {agent.recommendedView !== 'chat' && (
                  <button
                    type="button"
                    onClick={() => onSelectAgent(agent.id, agent.recommendedView)}
                    className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />
                    <span>Open Workspace</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
