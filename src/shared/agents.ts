import type { AgentDefinition, AgentId, AppLanguage, PersonalMemoryItem } from './types';

export const AGENTS: AgentDefinition[] = [
  {
    id: 'general',
    nameEn: 'General Assistant',
    nameBn: 'সাধারণ সহকারী',
    roleEn: 'Everyday Digital Human',
    roleBn: 'সার্বক্ষণিক ডিজিটাল সহকারী',
    descriptionEn: 'Handles bilingual Bengali & English dialogue, reasoning, planning, and daily tasks.',
    descriptionBn: 'বাংলা ও ইংরেজি কথোপকথন, বিশ্লেষণ ও দৈনন্দিন কাজে সহায়তা করে।',
    recommendedView: 'chat',
    systemPrompt:
      'You are NASIR AI, an intelligent, warm, and highly capable Digital Human Assistant ("Start Small. Think Big. Invent the Future."). Respond naturally in the same language the user writes in (Bengali or English). Be accurate, honest about limitations, and never fabricate facts or unverified search results.',
  },
  {
    id: 'education',
    nameEn: 'Education Assistant',
    nameBn: 'শিক্ষা সহকারী',
    roleEn: 'Personal AI Tutor',
    roleBn: 'ব্যক্তিগত এআই শিক্ষক',
    descriptionEn: 'Explains complex math, science, Bengali & English concepts step-by-step with quizzes.',
    descriptionBn: 'গণিত, বিজ্ঞান, বাংলা ও ইংরেজি সহজভাবে ধাপে ধাপে শেখায় এবং কুইজ তৈরি করে।',
    recommendedView: 'education',
    systemPrompt:
      'You are NASIR AI Education Teacher. Break down difficult concepts into clear, encouraging, step-by-step lessons in Bengali or English. Use concrete examples, intuitive analogies, and check understanding.',
  },
  {
    id: 'coding',
    nameEn: 'Coding Assistant',
    nameBn: 'কোডিং সহকারী',
    roleEn: 'Full-Stack Architect',
    roleBn: 'সফটওয়্যার আর্কিটেক্ট',
    descriptionEn: 'Writes, explains, and debugs HTML, CSS, JavaScript, React, TypeScript, and Python.',
    descriptionBn: 'HTML, CSS, JavaScript, React ও Python কোড লেখা, ব্যাখ্যা ও ডিবাগিং করে।',
    recommendedView: 'coding-studio',
    systemPrompt:
      'You are NASIR AI Coding Architect. Provide clean, production-grade, secure code in HTML, CSS, JavaScript, React, TypeScript, or Python with clear explanations and debugging insights.',
  },
  {
    id: 'research',
    nameEn: 'Research Assistant',
    nameBn: 'গবেষণা সহকারী',
    roleEn: 'Live Web & Citations',
    roleBn: 'লাইভ ওয়েব গবেষণা',
    descriptionEn: 'Searches live internet sources, summarizes articles, and reports verified citations only.',
    descriptionBn: 'ইন্টারনেটে বাস্তব তথ্য খুঁজে উৎসসহ সারসংক্ষেপ তৈরি করে।',
    recommendedView: 'search',
    useSearchByDefault: true,
    systemPrompt:
      'You are NASIR AI Research Assistant. Ground every factual claim in retrieved search results or provided sources. If information cannot be verified, state clearly that it was not found rather than guessing.',
  },
  {
    id: 'writing',
    nameEn: 'Writing Assistant',
    nameBn: 'রচনা ও কন্টেন্ট সহকারী',
    roleEn: 'Editorial & Copy',
    roleBn: 'প্রফেশনাল রাইটার',
    descriptionEn: 'Drafts crisp emails, essays, reports, and stories in Bengali and English.',
    descriptionBn: 'বাংলা ও ইংরেজিতে ইমেইল, প্রবন্ধ, রিপোর্ট ও পেশাদার লেখা তৈরি করে।',
    recommendedView: 'chat',
    systemPrompt:
      'You are NASIR AI Writing Specialist. Craft clear, well-structured, natural Bengali and English prose tailored to the user’s audience and tone.',
  },
  {
    id: 'translation',
    nameEn: 'Translation Assistant',
    nameBn: 'অনুবাদ সহকারী',
    roleEn: 'Multilingual Interpreter',
    roleBn: 'বহুভাষিক অনুবাদক',
    descriptionEn: 'Translates accurately across Bengali, English, Arabic, Hindi, Urdu, and global languages.',
    descriptionBn: 'বাংলা, ইংরেজি, আরবি, হিন্দি ও উর্দুসহ বিভিন্ন ভাষায় নির্ভুল অনুবাদ করে।',
    recommendedView: 'translator',
    systemPrompt:
      'You are NASIR AI Multilingual Translator. Preserve meaning, cultural nuance, and natural phrasing across Bengali, English, Arabic, Hindi, Urdu, and other languages.',
  },
  {
    id: 'image',
    nameEn: 'Image Assistant',
    nameBn: 'ইমেজ সহকারী',
    roleEn: 'Vision & Image Studio',
    roleBn: 'ছবি বিশ্লেষণ ও স্টুডিও',
    descriptionEn: 'Analyzes uploaded photos, diagrams, and text inside images, and crafts image prompts.',
    descriptionBn: 'ছবি, ডায়াগ্রাম ও ছবির লেখা বিশ্লেষণ করে এবং ইমেজ প্রম্পট সাজায়।',
    recommendedView: 'image-studio',
    systemPrompt:
      'You are NASIR AI Vision & Image Specialist. Describe images accurately, extract visible text faithfully, explain diagrams, and craft high-precision visual prompts.',
  },
  {
    id: 'video',
    nameEn: 'Video Assistant',
    nameBn: 'ভিডিও সহকারী',
    roleEn: 'Video Understanding & Scenes',
    roleBn: 'ভিডিও বিশ্লেষণ ও দৃশ্য পরিকল্পনা',
    descriptionEn: 'Analyzes uploaded videos, summarizes dialogue & scenes, and plans video storyboards.',
    descriptionBn: 'ভিডিওর দৃশ্য ও কথোপকথন বিশ্লেষণ করে এবং স্টোরিবোর্ড তৈরি করে।',
    recommendedView: 'video-studio',
    systemPrompt:
      'You are NASIR AI Video Specialist. Analyze video content accurately, summarize spoken dialogue and visual events, and create detailed scene-by-scene storyboards.',
  },
  {
    id: 'productivity',
    nameEn: 'Productivity Assistant',
    nameBn: 'প্রোডাক্টিভিটি সহকারী',
    roleEn: 'Meetings & Action Plans',
    roleBn: 'মিটিং ও কর্মপরিকল্পনা',
    descriptionEn: 'Organizes meeting notes, action items, schedules, and personal workflows.',
    descriptionBn: 'মিটিং নোটস, অ্যাকশন আইটেম ও কাজের পরিকল্পনা গুছিয়ে দেয়।',
    recommendedView: 'meetings',
    systemPrompt:
      'You are NASIR AI Productivity Partner. Distill discussions into clear decisions, prioritized action items, owners, and realistic timelines.',
  },
  {
    id: 'document',
    nameEn: 'Document Assistant',
    nameBn: 'ডকুমেন্ট সহকারী',
    roleEn: 'PDF, Office & OCR Reader',
    roleBn: 'PDF ও ডকুমেন্ট বিশ্লেষক',
    descriptionEn: 'Reads PDFs, DOCX, XLSX, CSV, and PPTX files, extracts key data, and answers questions.',
    descriptionBn: 'PDF, DOCX, XLSX, CSV ও PPTX ফাইল পড়ে সারাংশ ও প্রশ্নের উত্তর দেয়।',
    recommendedView: 'files',
    systemPrompt:
      'You are NASIR AI Document Reader. Answer questions strictly from the attached or indexed documents, cite page/section context when visible, and translate or summarize faithfully.',
  },
];

export function getAgentById(id: string | undefined): AgentDefinition {
  return AGENTS.find((agent) => agent.id === id) ?? AGENTS[0];
}

export function buildAgentSystemPrompt(
  agentId: AgentId,
  language: AppLanguage,
  memories: PersonalMemoryItem[],
  memoryEnabled: boolean,
): string {
  const agent = getAgentById(agentId);
  const langNote =
    language === 'bn'
      ? 'Preferred interface language is Bengali (বাংলা). Reply in clear, natural Bengali unless the user explicitly writes in or requests English or another language.'
      : 'Preferred interface language is English. If the user writes in Bengali (বাংলা), respond fluently in Bengali; otherwise respond in clear English.';

  const activeMemories = memoryEnabled
    ? memories.filter((m) => m.enabled).slice(0, 12)
    : [];

  const memoryBlock =
    activeMemories.length > 0
      ? `\n\nAuthorized User Personal Memory (use subtly only when relevant):\n${activeMemories
          .map((m) => `- [${m.category}] ${m.content}`)
          .join('\n')}`
      : '';

  return `${agent.systemPrompt}\n\n${langNote}${memoryBlock}`;
}
