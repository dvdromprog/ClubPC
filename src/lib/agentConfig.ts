export interface StoredAgentSettings {
  blockInstallers: boolean;
  blockBrowserDownloads: boolean;
  autoAllowMicPolicy: boolean;
  allowNotifications: boolean;
  allowAutoplay: boolean;
  allowCamera: boolean;
  allowlist: string[];
  moderationWords: string[];
  autoMonitorOffOnViolation: boolean;
}

export const DEFAULT_AGENT_SETTINGS: StoredAgentSettings = {
  blockInstallers: true,
  blockBrowserDownloads: true,
  autoAllowMicPolicy: true,
  allowNotifications: true,
  allowAutoplay: true,
  allowCamera: false,
  allowlist: [
    'C:\\Program Files\\SmartShell\\*',
    'C:\\Program Files (x86)\\Steam\\*',
    'C:\\Games\\*',
    'discord.exe',
    'chrome.exe',
  ],
  moderationWords: ['дурак', 'идиот', 'блин', 'чёрт'],
  autoMonitorOffOnViolation: false,
};

const STORAGE_KEY = 'shelldeck_unified_agent_settings_v1';

export function loadStoredAgentSettings(): StoredAgentSettings {
  if (typeof window === 'undefined') return DEFAULT_AGENT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AGENT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StoredAgentSettings>;
    return {
      blockInstallers:
        typeof parsed.blockInstallers === 'boolean'
          ? parsed.blockInstallers
          : DEFAULT_AGENT_SETTINGS.blockInstallers,
      blockBrowserDownloads:
        typeof parsed.blockBrowserDownloads === 'boolean'
          ? parsed.blockBrowserDownloads
          : DEFAULT_AGENT_SETTINGS.blockBrowserDownloads,
      autoAllowMicPolicy:
        typeof parsed.autoAllowMicPolicy === 'boolean'
          ? parsed.autoAllowMicPolicy
          : DEFAULT_AGENT_SETTINGS.autoAllowMicPolicy,
      allowNotifications:
        typeof parsed.allowNotifications === 'boolean'
          ? parsed.allowNotifications
          : DEFAULT_AGENT_SETTINGS.allowNotifications,
      allowAutoplay:
        typeof parsed.allowAutoplay === 'boolean'
          ? parsed.allowAutoplay
          : DEFAULT_AGENT_SETTINGS.allowAutoplay,
      allowCamera:
        typeof parsed.allowCamera === 'boolean'
          ? parsed.allowCamera
          : DEFAULT_AGENT_SETTINGS.allowCamera,
      allowlist: Array.isArray(parsed.allowlist)
        ? parsed.allowlist.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : DEFAULT_AGENT_SETTINGS.allowlist,
      moderationWords: Array.isArray(parsed.moderationWords)
        ? parsed.moderationWords.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : DEFAULT_AGENT_SETTINGS.moderationWords,
      autoMonitorOffOnViolation:
        typeof parsed.autoMonitorOffOnViolation === 'boolean'
          ? parsed.autoMonitorOffOnViolation
          : DEFAULT_AGENT_SETTINGS.autoMonitorOffOnViolation,
    };
  } catch {
    return DEFAULT_AGENT_SETTINGS;
  }
}

export function saveStoredAgentSettings(patch: Partial<StoredAgentSettings>): StoredAgentSettings {
  const next = {...loadStoredAgentSettings(), ...patch};
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
