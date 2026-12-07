import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Lock,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppLanguage,
  AvatarConfig,
  FeatureFlags,
  ServiceHealthStatus,
  UsageCounters,
} from '../shared/types';
import { apiJson } from '../lib/apiClient';

/* -------------------------------------------------------------------------- */
/* Plans & Real Server-Side Usage Metering                                    */
/* -------------------------------------------------------------------------- */
export function PlansAndBillingView({
  usage,
  services,
}: {
  usage: UsageCounters | null;
  services: ServiceHealthStatus | null;
}) {
  const [ownerConsent, setOwnerConsent] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleAttemptCheckout() {
    setCheckoutNotice('');
    setLoading(true);
    try {
      const res = await apiJson<{ connected: boolean; error?: string }>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ ownerConsent }),
      });
      if (!res.connected) {
        setCheckoutNotice(res.error || 'Payment provider not connected.');
      }
    } catch (err) {
      setCheckoutNotice(err instanceof Error ? err.message : 'Checkout unavailable.');
    } finally {
      setLoading(false);
    }
  }

  const rows = usage
    ? [
        ['AI Chat Messages (Today)', usage.chatMessages, usage.limits.chatMessages],
        ['Voice Call Minutes (Today)', usage.voiceMinutes, usage.limits.voiceMinutes],
        ['File Uploads & OCR (Today)', usage.fileUploads, usage.limits.fileUploads],
        ['Web Searches (Today)', usage.webSearches, usage.limits.webSearches],
        ['Studio Actions (Today)', usage.studioActions, usage.limits.studioActions],
      ]
    : [];

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">Plans, Usage Quotas & Billing</h2>
        <p className="text-xs text-slate-400 mt-1">
          Real server-side enforced usage limits and transparent payment provider status
        </p>
      </div>

      {/* Usage Meters */}
      {usage && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              Active Tier: <span className="text-blue-400 uppercase">{usage.plan}</span>
            </h3>
            <span className="text-xs text-slate-400 tabular-nums">Date: {usage.dateKey}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {rows.map(([label, used, limit]) => {
              const pct = Math.min(100, Math.round((Number(used) / Math.max(1, Number(limit))) * 100));
              return (
                <div key={String(label)} className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-300">{label}</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {used} / {limit}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                    <div className="h-full bg-blue-500 transition-all" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Plan Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
          <p className="text-xs font-medium text-slate-400">For everyday explorers</p>
          <h3 className="text-lg font-bold text-white">Free Plan</h3>
          <ul className="space-y-2 text-xs text-slate-300">
            <li>60 AI Chat messages per day</li>
            <li>15 Voice Call minutes per day</li>
            <li>10 File uploads & document analyses per day</li>
            <li>20 Live Internet searches per day</li>
            <li>12 Studio & Coding actions per day</li>
          </ul>
        </div>

        <div className="rounded-2xl border border-blue-600/60 bg-[#0b1224] p-5 space-y-4">
          <div>
            <p className="text-xs font-medium text-blue-400">For power users & teams</p>
            <h3 className="text-lg font-bold text-white">Premium Plan</h3>
          </div>
          <ul className="space-y-2 text-xs text-slate-300">
            <li>2,000 AI Chat messages per day</li>
            <li>300 Voice Call minutes per day</li>
            <li>250 File uploads & deep document analyses per day</li>
            <li>500 Live Internet searches per day</li>
            <li>400 Studio, Image, Video & Coding actions per day</li>
          </ul>

          <div className="pt-2 border-t border-slate-800 space-y-3">
            <div className="text-xs text-slate-300 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-slate-400" />
              <span>
                Payment Provider (Stripe):{' '}
                <strong className={services?.stripeBilling.connected ? 'text-emerald-400' : 'text-amber-300'}>
                  {services?.stripeBilling.connected ? 'Connected' : 'Not Connected'}
                </strong>
              </span>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={ownerConsent}
                onChange={(e) => setOwnerConsent(e.target.checked)}
                className="mt-0.5 accent-blue-500"
              />
              <span>
                I confirm I am the authorized account owner or guardian approving billing changes.
              </span>
            </label>

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleAttemptCheckout()}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
            >
              {loading ? 'Checking Payment Provider...' : 'Upgrade via Payment Provider'}
            </button>

            {checkoutNotice && (
              <p className="text-xs text-amber-300 bg-amber-950/50 border border-amber-700/50 rounded-lg p-2.5">
                {checkoutNotice}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Settings, Privacy & Account Deletion                                       */
/* -------------------------------------------------------------------------- */
export function SettingsView({
  user,
  language,
  avatarConfig,
  services,
  onChangeLanguage,
  onChangeAvatar,
  onSignIn,
  onSignOut,
  onSubmitAbuseReport,
  onDeleteAccount,
}: {
  user: User | null;
  language: AppLanguage;
  avatarConfig: AvatarConfig;
  services: ServiceHealthStatus | null;
  onChangeLanguage: (lang: AppLanguage) => void;
  onChangeAvatar: (cfg: AvatarConfig) => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSubmitAbuseReport: (reason: string) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}) {
  const [reportText, setReportText] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-xl font-bold text-white">Settings, Privacy & Service Connections</h2>
        <p className="text-xs text-slate-400 mt-1">
          Language preferences, Digital Human Avatar configuration, Account & API connections
        </p>
      </div>

      {/* Account */}
      <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">User Account</h3>
        {user ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {user.photoURL ? (
                <img src={user.photoURL} alt={user.displayName || 'User'} className="w-10 h-10 rounded-full" />
              ) : (
                <div className="w-10 h-10 rounded-full bg-blue-600 flex items-center justify-center font-bold text-white">
                  {(user.displayName || user.email || 'U')[0]}
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-white">{user.displayName || 'Authenticated User'}</p>
                <p className="text-xs text-slate-400">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white"
            >
              Sign Out
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-300">
              Sign in with Google via Firebase Authentication to sync chats, files, and memories across devices.
            </p>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              Sign in with Google
            </button>
          </div>
        )}
      </div>

      {/* Language & Avatar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Interface & AI Language</h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              className={`px-4 py-2 rounded-xl text-xs font-medium border ${
                language === 'en'
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('bn')}
              className={`px-4 py-2 rounded-xl text-xs font-medium border ${
                language === 'bn'
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              বাংলা (Bengali)
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">3D Avatar Appearance</h3>
          <div className="grid grid-cols-3 gap-2">
            <select
              aria-label="Avatar style"
              value={avatarConfig.style}
              onChange={(e) => onChangeAvatar({ ...avatarConfig, style: e.target.value as AvatarConfig['style'] })}
              className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="executive">Executive</option>
              <option value="casual">Casual</option>
              <option value="cyber">Cyber</option>
            </select>
            <select
              aria-label="Avatar outfit"
              value={avatarConfig.outfit}
              onChange={(e) => onChangeAvatar({ ...avatarConfig, outfit: e.target.value as AvatarConfig['outfit'] })}
              className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="navy_suit">Navy Suit</option>
              <option value="slate_blazer">Slate Blazer</option>
              <option value="teal_turtleneck">Teal Collar</option>
            </select>
            <select
              aria-label="Avatar voice"
              value={avatarConfig.voice}
              onChange={(e) => onChangeAvatar({ ...avatarConfig, voice: e.target.value as AvatarConfig['voice'] })}
              className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              {(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'] as const).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Honest Service Connection Status */}
      {services && (
        <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Real Service Integration Status</h3>
          <div className="space-y-2 text-xs">
            {[
              ['Gemini Standard AI (Chat, Search, Docs, Vision, Audio, Code)', services.geminiStandard.connected, services.geminiStandard.detail],
              ['Gemini Live API (Real-Time Voice & Video Calls)', services.geminiLive.connected, services.geminiLive.detail],
              ['Paid Media Generation (Image Studio & Video Studio)', services.paidMediaModels.connected, services.paidMediaModels.detail],
              ['Stripe Payment Provider', services.stripeBilling.connected, services.stripeBilling.detail],
              ['Firebase Auth & Firestore', services.firebase.connected, `Project: ${services.firebase.projectId || 'Not Configured'}`],
            ].map(([name, ok, detail]) => (
              <div key={String(name)} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-800/80 last:border-0">
                <div>
                  <p className="font-medium text-slate-200">{name}</p>
                  <p className="text-slate-400">{detail}</p>
                </div>
                <span className={ok ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {ok ? 'Connected' : 'Not Connected'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Safety Report & Account Deletion */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reportText.trim()) return;
            await onSubmitAbuseReport(reportText.trim());
            setReportText('');
            setReportSent(true);
          }}
          className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3"
        >
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <span>Submit Safety / Abuse Report</span>
          </h3>
          <textarea
            rows={2}
            value={reportText}
            onChange={(e) => setReportText(e.target.value)}
            placeholder="Report an issue or unsafe output..."
            aria-label="Safety report reason"
            className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs text-white"
          />
          <button
            type="submit"
            disabled={!user || !reportText.trim()}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white disabled:opacity-40"
          >
            Submit Report
          </button>
          {reportSent && <p className="text-xs text-emerald-400">Report recorded for admin review.</p>}
        </form>

        <div className="rounded-2xl border border-red-900/50 bg-[#0b1224] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-red-300 flex items-center gap-2">
            <Trash2 className="w-4 h-4" />
            <span>Delete Account & Personal Data</span>
          </h3>
          <p className="text-xs text-slate-400">
            Permanently deletes your stored profile, conversations, memories, and files from Firebase.
          </p>
          {!confirmDelete ? (
            <button
              type="button"
              disabled={!user}
              onClick={() => setConfirmDelete(true)}
              className="px-4 py-2 rounded-xl border border-red-700/60 text-xs font-medium text-red-300 hover:bg-red-950/50 disabled:opacity-40"
            >
              Delete My Account
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await onDeleteAccount();
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : 'Re-sign in required before account deletion.');
                  }
                }}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
              >
                Confirm Permanent Deletion
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 rounded-xl bg-slate-800 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          )}
          {statusMsg && <p className="text-xs text-amber-300">{statusMsg}</p>}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Admin Dashboard (Strictly Authorized Admin Only)                           */
/* -------------------------------------------------------------------------- */
interface AdminOverviewResponse {
  totalUsers: number;
  activeUsers: number;
  totalStorageBytes: number;
  users: Array<{
    userId: string;
    email: string;
    displayName: string;
    plan: 'free' | 'premium';
    chatMessages: number;
    fileUploads: number;
    totalBytesStored: number;
  }>;
  errors: Array<{ id: string; route: string; message: string; createdAt: number }>;
  features: FeatureFlags;
  services: ServiceHealthStatus;
}

export function AdminDashboardView({
  isAdmin,
  onFeaturesUpdated,
}: {
  isAdmin: boolean;
  onFeaturesUpdated: (features: FeatureFlags) => void;
}) {
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function loadOverview() {
    setError('');
    setLoading(true);
    try {
      const res = await apiJson<AdminOverviewResponse>('/api/admin/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isAdmin) {
      void loadOverview();
    }
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-800 bg-[#0b1224] p-6 text-center space-y-3">
          <Lock className="w-8 h-8 text-amber-400 mx-auto" />
          <h2 className="text-lg font-semibold text-white">Authorized Admin Access Only</h2>
          <p className="text-xs text-slate-400">
            Sign in with the verified administrator account to access user management, analytics, error logs, and feature flags.
          </p>
        </div>
      </div>
    );
  }

  async function toggleFeature(key: keyof FeatureFlags) {
    if (!data) return;
    const next = { ...data.features, [key]: !data.features[key] };
    await apiJson('/api/admin/features', {
      method: 'POST',
      body: JSON.stringify(next),
    });
    setData({ ...data, features: next });
    onFeaturesUpdated(next);
  }

  async function toggleUserPlan(targetUserId: string, currentPlan: 'free' | 'premium') {
    const nextPlan = currentPlan === 'free' ? 'premium' : 'free';
    await apiJson('/api/admin/user-plan', {
      method: 'POST',
      body: JSON.stringify({ targetUserId, plan: nextPlan }),
    });
    await loadOverview();
  }

  return (
    <div className="h-full overflow-y-auto p-5 lg:p-8 space-y-6">
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">Admin Control Dashboard</h2>
          <p className="text-xs text-slate-400 mt-1">
            Real-time user telemetry, subscription overrides, service health, error logs & feature flags
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-medium text-white"
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-800/60 text-xs text-red-200">{error}</div>
      )}

      {data && (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-slate-800 bg-[#0b1224]">
              <p className="text-xs text-slate-400">Total Users & Sessions</p>
              <p className="text-2xl font-bold text-white mt-1 tabular-nums">{data.totalUsers}</p>
            </div>
            <div className="p-4 rounded-xl border border-slate-800 bg-[#0b1224]">
              <p className="text-xs text-slate-400">Active (Last 24h)</p>
              <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{data.activeUsers}</p>
            </div>
            <div className="p-4 rounded-xl border border-slate-800 bg-[#0b1224]">
              <p className="text-xs text-slate-400">Processed Storage</p>
              <p className="text-2xl font-bold text-blue-400 mt-1 tabular-nums">
                {(data.totalStorageBytes / (1024 * 1024)).toFixed(2)} MB
              </p>
            </div>
          </div>

          {/* Feature Management */}
          <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Feature Management</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(Object.keys(data.features) as Array<keyof FeatureFlags>).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => void toggleFeature(key)}
                  className="flex items-center justify-between p-3 rounded-xl border border-slate-800 bg-slate-950 text-xs"
                >
                  <span className="text-slate-200">{key}</span>
                  <span className={data.features[key] ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                    {data.features[key] ? 'Enabled' : 'Disabled'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* User Management Table */}
          <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3 overflow-x-auto">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-400" />
              <span>User & Subscription Management</span>
            </h3>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4">User</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4 text-right">Chats</th>
                  <th className="py-2 pr-4 text-right">Uploads</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.userId} className="border-b border-slate-800/60">
                    <td className="py-2.5 pr-4">
                      <p className="font-medium text-white">{u.displayName}</p>
                      <p className="text-slate-400">{u.email || u.userId}</p>
                    </td>
                    <td className="py-2.5 pr-4 uppercase font-semibold text-blue-400">{u.plan}</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums">{u.chatMessages}</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums">{u.fileUploads}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleUserPlan(u.userId, u.plan)}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:text-white"
                      >
                        Switch to {u.plan === 'free' ? 'Premium' : 'Free'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Error Logs */}
          <div className="rounded-2xl border border-slate-800 bg-[#0b1224] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <span>Server Error Logs</span>
            </h3>
            {data.errors.length === 0 ? (
              <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>No recent server errors recorded.</span>
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {data.errors.map((err) => (
                  <div key={err.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span className="font-mono text-amber-300">{err.route}</span>
                      <span className="tabular-nums">{new Date(err.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="text-slate-200 mt-1">{err.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
