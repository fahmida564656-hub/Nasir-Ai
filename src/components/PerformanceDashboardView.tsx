import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  Globe,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {
  AppLanguage,
  PerformanceTelemetryResponse,
  ServiceHealthStatus,
  TelemetryOperationStats,
  UsageCounters,
} from '../shared/types';
import { apiJson } from '../lib/apiClient';

interface BrowserNetworkInfo {
  effectiveType?: string;
  rtt?: number;
}

function formatDurationMs(value: number | null, emptyLabel: string): string {
  if (value === null || !Number.isFinite(value)) return emptyLabel;
  if (value >= 1000) {
    return `${(value / 1000).toFixed(2)} s`;
  }
  return `${Math.round(value)} ms`;
}

function formatPct(value: number | null, emptyLabel: string): string {
  if (value === null || !Number.isFinite(value)) return emptyLabel;
  return `${value.toFixed(1)}%`;
}

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function PerformanceDashboardView({
  usage,
  services,
  language,
}: {
  usage: UsageCounters | null;
  services: ServiceHealthStatus | null;
  language: AppLanguage;
}) {
  const [telemetry, setTelemetry] = useState<PerformanceTelemetryResponse | null>(null);
  const [clientRttMs, setClientRttMs] = useState<number | null>(null);
  const [online, setOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [netInfo, setNetInfo] = useState<BrowserNetworkInfo>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const isBn = language === 'bn';
  const noSamplesLabel = isBn ? 'এখনো কোনো তথ্য নেই' : 'No samples yet';

  const refreshMetrics = useCallback(async () => {
    setErrorMsg('');
    try {
      const pingStart = performance.now();
      const healthPromise = fetch('/api/health', { cache: 'no-store' });
      const telemetryPromise = apiJson<PerformanceTelemetryResponse>('/api/telemetry');

      const [healthRes, telemetryRes] = await Promise.all([healthPromise, telemetryPromise]);
      if (healthRes.ok) {
        setClientRttMs(Math.round((performance.now() - pingStart) * 10) / 10);
      }
      setTelemetry(telemetryRes);
      setLastUpdatedAt(Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load live telemetry');
    } finally {
      setLoading(false);
    }

    if (typeof navigator !== 'undefined') {
      setOnline(navigator.onLine);
      const conn = (navigator as unknown as { connection?: BrowserNetworkInfo }).connection;
      if (conn) {
        setNetInfo({
          effectiveType: conn.effectiveType,
          rtt: conn.rtt,
        });
      }
    }
  }, []);

  useEffect(() => {
    void refreshMetrics();
    const timer = window.setInterval(() => {
      void refreshMetrics();
    }, 10000);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshMetrics]);

  const latencyRows: Array<{
    key: string;
    label: string;
    stats: TelemetryOperationStats | undefined;
  }> = [
    {
      key: 'firstToken',
      label: isBn ? 'প্রথম টোকেন লেটেন্সি (Chat TTFB)' : 'First Token Latency (Chat TTFB)',
      stats: telemetry?.metrics.firstToken,
    },
    {
      key: 'chatResponse',
      label: isBn ? 'সম্পূর্ণ AI চ্যাট রেসপন্স সময়' : 'Full AI Chat Response Time',
      stats: telemetry?.metrics.chatResponse,
    },
    {
      key: 'translation',
      label: isBn ? 'ইনস্ট্যান্ট অনুবাদ সময়' : 'Translation Latency',
      stats: telemetry?.metrics.translation,
    },
    {
      key: 'voiceResponse',
      label: isBn ? 'ভয়েস TTS স্ট্রিমিং লেটেন্সি' : 'Voice TTS Streaming Latency',
      stats: telemetry?.metrics.voiceResponse,
    },
    {
      key: 'fileProcessing',
      label: isBn ? 'ফাইল ও ডকুমেন্ট প্রসেসিং সময়' : 'File & Document Processing',
      stats: telemetry?.metrics.fileProcessing,
    },
    {
      key: 'webSearch',
      label: isBn ? 'লাইভ ওয়েব সার্চ সময়' : 'Live Web Search Latency',
      stats: telemetry?.metrics.webSearch,
    },
    {
      key: 'visionAnalysis',
      label: isBn ? 'ইমেজ ও OCR বিশ্লেষণ সময়' : 'Image & OCR Vision Analysis',
      stats: telemetry?.metrics.visionAnalysis,
    },
  ];

  const modelEntries = Object.entries(telemetry?.modelUsage ?? {}).sort((a, b) => b[1] - a[1]);

  const usageRows = usage
    ? [
        {
          label: isBn ? 'AI চ্যাট মেসেজ' : 'Chat Messages',
          used: usage.chatMessages,
          limit: usage.limits.chatMessages,
        },
        {
          label: isBn ? 'ফাইল বিশ্লেষণ' : 'File Analyses',
          used: usage.fileUploads,
          limit: usage.limits.fileUploads,
        },
        {
          label: isBn ? 'ওয়েব সার্চ' : 'Web Searches',
          used: usage.webSearches,
          limit: usage.limits.webSearches,
        },
        {
          label: isBn ? 'স্টুডিও অ্যাকশন' : 'Studio Actions',
          used: usage.studioActions,
          limit: usage.limits.studioActions,
        },
      ]
    : [];

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6 bg-[#050914]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-blue-400" />
            <span>{isBn ? 'লাইভ পারফরম্যান্স ও টেলিমেট্রি' : 'Live Performance & Telemetry Dashboard'}</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {isBn
              ? 'সার্ভার ও নেটওয়ার্ক থেকে প্রাপ্ত প্রকৃত রিয়েল-টাইম গতি ও নির্ভরযোগ্যতার পরিমাপ'
              : 'Real server-measured latency, cache efficiency, model routing, and network health'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {lastUpdatedAt && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              {isBn ? 'আপডেট:' : 'Updated:'} {new Date(lastUpdatedAt).toLocaleTimeString()}
            </span>
          )}
          <button
            type="button"
            onClick={() => void refreshMetrics()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${loading ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-800/70 bg-red-950/40 px-4 py-3 text-xs text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Top Real-Time KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isBn ? 'API প্রাপ্যতা (Availability)' : 'API Availability'}</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">
            {formatPct(telemetry?.apiAvailabilityPct ?? null, '—')}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {telemetry
              ? `${telemetry.successfulRequests} / ${telemetry.totalRequests} ${isBn ? 'সফল রিকোয়েস্ট' : 'requests ok'}`
              : noSamplesLabel}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isBn ? 'ক্যাশ হিট রেট' : 'Safe Cache Hit Rate'}</span>
            <Database className="w-4 h-4 text-blue-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">
            {formatPct(telemetry?.cacheHitRatePct ?? null, '—')}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {telemetry
              ? `${telemetry.cacheHits} / ${telemetry.cacheChecks} ${isBn ? 'ক্যাশ হিট' : 'cache hits'}`
              : noSamplesLabel}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isBn ? 'নেটওয়ার্ক ও ক্লায়েন্ট RTT' : 'Network & Client RTT'}</span>
            {online ? <Wifi className="w-4 h-4 text-emerald-400" /> : <WifiOff className="w-4 h-4 text-red-400" />}
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">
            {clientRttMs !== null ? `${clientRttMs} ms` : '—'}
          </p>
          <p className="text-[11px] text-slate-400">
            {online ? (isBn ? 'অনলাইন' : 'Online') : isBn ? 'অফলাইন' : 'Offline'}
            {netInfo.effectiveType ? ` · ${netInfo.effectiveType.toUpperCase()}` : ''}
            {typeof netInfo.rtt === 'number' ? ` · Est ${netInfo.rtt} ms` : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isBn ? 'ত্রুটির হার ও ফলব্যাক' : 'Error Rate & Fallbacks'}</span>
            <Zap className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">
            {formatPct(telemetry?.errorRatePct ?? null, '—')}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {telemetry
              ? `${telemetry.fallbackCount} ${isBn ? 'ফলব্যাক' : 'fallbacks'} · Uptime ${formatUptime(telemetry.uptimeSec)}`
              : noSamplesLabel}
          </p>
        </div>
      </div>

      {/* Measured Operation Latencies Table */}
      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-white">
              {isBn ? 'প্রকৃত রেসপন্স লেটেন্সি (Operation Breakdown)' : 'Measured Latency by Capability'}
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">
            {isBn ? 'শুধু বাস্তব API কল থেকে পরিমাপকৃত' : 'Recorded from live API executions only'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800/90 text-slate-400 bg-[#070d1d]">
                <th className="py-2.5 px-4 font-medium">{isBn ? 'অপারেশন' : 'Operation'}</th>
                <th className="py-2.5 px-4 font-medium text-right">{isBn ? 'গড় (Avg)' : 'Avg'}</th>
                <th className="py-2.5 px-4 font-medium text-right">p95</th>
                <th className="py-2.5 px-4 font-medium text-right">{isBn ? 'সর্বশেষ (Last)' : 'Last'}</th>
                <th className="py-2.5 px-4 font-medium text-right">{isBn ? 'ন্যূনতম / সর্বোচ্চ' : 'Min / Max'}</th>
                <th className="py-2.5 px-4 font-medium text-right">{isBn ? 'স্যাম্পল' : 'Samples'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {latencyRows.map((row) => {
                const s = row.stats;
                const hasSamples = Boolean(s && s.count > 0);
                return (
                  <tr key={row.key} className="hover:bg-slate-900/40">
                    <td className="py-3 px-4 font-medium text-slate-200">{row.label}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-300">
                      {hasSamples ? formatDurationMs(s!.avgMs, '—') : noSamplesLabel}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {hasSamples ? formatDurationMs(s!.p95Ms, '—') : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-300">
                      {hasSamples ? formatDurationMs(s!.lastMs, '—') : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">
                      {hasSamples
                        ? `${formatDurationMs(s!.minMs, '—')} / ${formatDurationMs(s!.maxMs, '—')}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {s?.count ?? 0}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Model Routing Breakdown + Live Service Connections & Plan Usage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Model Routing Breakdown */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">
              {isBn ? 'স্মার্ট AI মডেল রাউটিং ব্যবহার' : 'Smart Model Routing Usage'}
            </h3>
          </div>
          {modelEntries.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">{noSamplesLabel}</p>
          ) : (
            <div className="space-y-2.5">
              {modelEntries.map(([model, count]) => {
                const maxCount = modelEntries[0][1] || 1;
                const widthPct = Math.max(8, Math.round((count / maxCount) * 100));
                return (
                  <div key={model} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-200">{model}</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {count} {isBn ? 'বার' : 'calls'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                      <div className="h-full bg-indigo-500" style={{ width: `${widthPct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Service Connections & Quota Usage */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">
              {isBn ? 'সার্ভিস স্ট্যাটাস ও দৈনিক কোটা' : 'Backend Service Health & Quota'}
            </h3>
          </div>

          {services && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-800 bg-[#070d1d] p-2.5">
                <p className="text-slate-400">Gemini Standard</p>
                <p className={`font-semibold mt-0.5 ${services.geminiStandard.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {services.geminiStandard.connected ? 'Connected' : 'Not Connected'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070d1d] p-2.5">
                <p className="text-slate-400">Gemini Live Audio/Video</p>
                <p className={`font-semibold mt-0.5 ${services.geminiLive.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {services.geminiLive.connected ? 'Connected' : 'Not Connected'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070d1d] p-2.5">
                <p className="text-slate-400">Firebase Persistence</p>
                <p className={`font-semibold mt-0.5 ${services.firebase.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {services.firebase.connected ? 'Connected' : 'Not Connected'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070d1d] p-2.5">
                <p className="text-slate-400">Stripe Billing</p>
                <p className={`font-semibold mt-0.5 ${services.stripeBilling.connected ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {services.stripeBilling.connected ? 'Connected' : 'Not Connected'}
                </p>
              </div>
            </div>
          )}

          {usageRows.length > 0 && (
            <div className="pt-2 border-t border-slate-800 grid grid-cols-2 gap-2 text-xs">
              {usageRows.map((u) => (
                <div key={u.label} className="flex items-center justify-between rounded-lg bg-slate-900/70 px-2.5 py-1.5">
                  <span className="text-slate-400">{u.label}</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {u.used}/{u.limit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Measured Events Log */}
      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            {isBn ? 'সাম্প্রতিক API রিকোয়েস্ট লগ' : 'Recent Live Requests'}
          </h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {telemetry?.recentEvents.length ?? 0} {isBn ? 'টি রেকর্ড' : 'records'}
          </span>
        </div>

        {!telemetry || telemetry.recentEvents.length === 0 ? (
          <p className="p-5 text-xs text-slate-400">{noSamplesLabel}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 bg-[#070d1d]">
                  <th className="py-2 px-4 font-medium">{isBn ? 'সময়' : 'Time'}</th>
                  <th className="py-2 px-4 font-medium">{isBn ? 'ক্যাটাগরি' : 'Category'}</th>
                  <th className="py-2 px-4 font-medium">{isBn ? 'মডেল' : 'Model'}</th>
                  <th className="py-2 px-4 font-medium text-right">{isBn ? 'প্রথম টোকেন' : '1st Token'}</th>
                  <th className="py-2 px-4 font-medium text-right">{isBn ? 'মোট সময়' : 'Duration'}</th>
                  <th className="py-2 px-4 font-medium text-right">{isBn ? 'স্ট্যাটাস' : 'Outcome'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {telemetry.recentEvents.slice(0, 15).map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-4 uppercase text-slate-200">{ev.category}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-300">{ev.model}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {typeof ev.firstTokenMs === 'number' ? formatDurationMs(ev.firstTokenMs, '—') : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-blue-300">
                      {formatDurationMs(ev.durationMs, '—')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className={ev.success ? 'text-emerald-400' : 'text-red-400'}>
                        {ev.success ? (ev.cacheHit ? 'Cache Hit' : ev.fallbackUsed ? 'Fallback OK' : 'OK') : 'Error'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
