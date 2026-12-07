import type { AppLanguage } from '../shared/types';

export interface UiStrings {
  brandName: string;
  slogan: string;
  subtitle: string;
  newChat: string;
  history: string;
  searchChats: string;
  myFiles: string;
  aiAgents: string;
  imageStudio: string;
  videoStudio: string;
  codingStudio: string;
  translator: string;
  education: string;
  meetings: string;
  webSearch: string;
  memory: string;
  plans: string;
  performance: string;
  settings: string;
  admin: string;
  videoCall: string;
  voiceCall: string;
  startVideoCall: string;
  startVoiceCall: string;
  avatarControls: string;
  voiceSelection: string;
  faceStyle: string;
  outfit: string;
  dailyQuota: string;
  chatMessagesLabel: string;
  fileAnalysesLabel: string;
  askPlaceholder: string;
  send: string;
  attachFile: string;
  webSearchToggle: string;
  signInGoogle: string;
  signOut: string;
  guestMode: string;
}

const EN: UiStrings = {
  brandName: 'NASIR AI',
  slogan: 'Start Small. Think Big. Invent the Future.',
  subtitle: 'Your Intelligent Digital Human Assistant',
  newChat: 'New Chat',
  history: 'History',
  searchChats: 'Search conversations...',
  myFiles: 'My Files',
  aiAgents: 'AI Agents',
  imageStudio: 'Image Studio',
  videoStudio: 'Video Studio',
  codingStudio: 'Coding Studio',
  translator: 'Translator',
  education: 'AI Teacher',
  meetings: 'Meetings',
  webSearch: 'Web Search',
  memory: 'Memory',
  plans: 'Plans & Usage',
  performance: 'Performance',
  settings: 'Settings',
  admin: 'Admin Panel',
  videoCall: 'Video Call',
  voiceCall: 'Voice Call',
  startVideoCall: 'Start Video Call',
  startVoiceCall: 'Start Voice Call',
  avatarControls: 'Avatar Appearance',
  voiceSelection: 'Voice Selection',
  faceStyle: 'Face Style',
  outfit: 'Outfit',
  dailyQuota: 'Daily Plan Quota',
  chatMessagesLabel: 'Chat Messages',
  fileAnalysesLabel: 'File Analyses',
  askPlaceholder: 'Ask in English or বাংলা...',
  send: 'Send',
  attachFile: 'Attach files',
  webSearchToggle: 'Web Search',
  signInGoogle: 'Sign in with Google',
  signOut: 'Sign Out',
  guestMode: 'Guest Preview',
};

const BN: UiStrings = {
  brandName: 'NASIR AI',
  slogan: 'Start Small. Think Big. Invent the Future.',
  subtitle: 'আপনার বুদ্ধিমান ডিজিটাল হিউম্যান সহকারী',
  newChat: 'নতুন চ্যাট',
  history: 'ইতিহাস',
  searchChats: 'কথোপকথন খুঁজুন...',
  myFiles: 'আমার ফাইল',
  aiAgents: 'AI এজেন্ট',
  imageStudio: 'ইমেজ স্টুডিও',
  videoStudio: 'ভিডিও স্টুডিও',
  codingStudio: 'কোডিং স্টুডিও',
  translator: 'অনুবাদক',
  education: 'AI শিক্ষক',
  meetings: 'মিটিং সহকারী',
  webSearch: 'ইন্টারনেট সার্চ',
  memory: 'পার্সোনাল মেমোরি',
  plans: 'প্ল্যান ও ব্যবহার',
  performance: 'পারফরম্যান্স',
  settings: 'সেটিংস',
  admin: 'অ্যাডমিন প্যানেল',
  videoCall: 'ভিডিও কল',
  voiceCall: 'ভয়েস কল',
  startVideoCall: 'ভিডিও কল শুরু করুন',
  startVoiceCall: 'ভয়েস কল শুরু করুন',
  avatarControls: 'অ্যাভাটার কাস্টমাইজেশন',
  voiceSelection: 'কণ্ঠ নির্বাচন',
  faceStyle: 'চেহারার ধরন',
  outfit: 'পোশাক',
  dailyQuota: 'দৈনিক ব্যবহারের সীমা',
  chatMessagesLabel: 'চ্যাট মেসেজ',
  fileAnalysesLabel: 'ফাইল বিশ্লেষণ',
  askPlaceholder: 'বাংলা বা ইংরেজিতে লিখুন...',
  send: 'পাঠান',
  attachFile: 'ফাইল যুক্ত করুন',
  webSearchToggle: 'ওয়েব সার্চ',
  signInGoogle: 'Google দিয়ে সাইন ইন',
  signOut: 'সাইন আউট',
  guestMode: 'গেস্ট প্রিভিউ',
};

export function getStrings(lang: AppLanguage): UiStrings {
  return lang === 'bn' ? BN : EN;
}
