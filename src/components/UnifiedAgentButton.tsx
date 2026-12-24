import React, {useEffect, useMemo, useState} from 'react';
import {Check, Download, Trash2, X} from 'lucide-react';
import {loadStoredAgentSettings} from '../lib/agentConfig';
import {
  downloadRemoteScreenAgentPs1,
  fetchRemoteHostsOverview,
  issueRemoteAgentToken,
  revokeAllRemoteAgentTokens,
} from '../lib/remoteApi';
import type {AuthSession, HostOverview, HostRuleProfile} from '../types/smartshell';

interface UnifiedAgentButtonProps {
  session: AuthSession | null;
  hosts: HostOverview[];
  hostRuleProfiles: Record<number, HostRuleProfile>;
}

export const UnifiedAgentButton: React.FC<UnifiedAgentButtonProps> = ({
  session,
  hosts,
  hostRuleProfiles,
}) => {
  const [open, setOpen] = useState(false);
  const [selectedHostId, setSelectedHostId] = useState('');
  const [serverOrigin, setServerOrigin] = useState(() =>
    typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
  );
  const [busy, setBusy] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [agentStats, setAgentStats] = useState<{registered: number; online: number} | null>(null);
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const refreshAgentStats = async () => {
    if (!session || session.accountMode === 'client') return;
    try {
      const overview = await fetchRemoteHostsOverview(session);
      setAgentStats({
        registered: overview.registeredAgentsCount,
        online: overview.items.length,
      });
    } catch {
      setAgentStats(null);
    }
  };

  useEffect(() => {
    if (!open) {
      setConfirmRevokeAll(false);
      return;
    }
    if (!hosts.some((h) => String(h.id) === selectedHostId) && hosts[0]) {
      setSelectedHostId(String(hosts[0].id));
    }
  }, [open, hosts, selectedHostId]);

  useEffect(() => {
    if (!open) return;
    void refreshAgentStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const isLocalOnly = useMemo(() => {
    try {
      const host = new URL(serverOrigin).hostname.toLowerCase();
      return host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
    } catch {
      return true;
    }
  }, [serverOrigin]);

  if (!session || session.accountMode === 'client') return null;

  const activeHost = hosts.find((h) => String(h.id) === selectedHostId) ?? hosts[0] ?? null;
  const activeProfile = activeHost
    ? hostRuleProfiles[activeHost.id] ?? {
        rulesEnabled: true,
        blockInstallers: true,
        blockDownloads: true,
        autoAllowMic: true,
        profanityMonitor: true,
      }
    : null;
  const stored = open ? loadStoredAgentSettings() : null;

  const handleDownload = async () => {
    setFeedback(null);
    if (!activeHost) {
      setFeedback({type: 'err', text: 'Сначала загрузите список ПК во вкладке «Зал и ПК».'});
      return;
    }
    const cleanOrigin = serverOrigin.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/.+/.test(cleanOrigin)) {
      setFeedback({type: 'err', text: 'Укажите корректный адрес сервера (http:// или https://).'});
      return;
    }

    const label = activeHost.alias || `ПК #${activeHost.position ?? activeHost.id}`;
    const settings = loadStoredAgentSettings();
    const profile = hostRuleProfiles[activeHost.id] ?? {
      rulesEnabled: true,
      blockInstallers: true,
      blockDownloads: true,
      autoAllowMic: true,
      profanityMonitor: true,
    };

    setBusy(true);
    try {
      const issued = await issueRemoteAgentToken(session, activeHost.id);
      downloadRemoteScreenAgentPs1({
        serverOrigin: cleanOrigin,
        hostId: activeHost.id,
        hostLabel: label,
        agentToken: issued.token,
        policies: profile.rulesEnabled
          ? {
              blockInstallers: settings.blockInstallers && profile.blockInstallers,
              blockBrowserDownloads: settings.blockBrowserDownloads && profile.blockDownloads,
              autoAllowMicPolicy: settings.autoAllowMicPolicy && profile.autoAllowMic,
              allowNotifications: settings.allowNotifications,
              allowAutoplay: settings.allowAutoplay,
              allowCamera: settings.allowCamera,
              allowlist: settings.allowlist,
            }
          : undefined,
        moderationWords:
          profile.rulesEnabled && profile.profanityMonitor ? settings.moderationWords : [],
        autoMonitorOffOnViolation:
          profile.rulesEnabled && profile.profanityMonitor
            ? settings.autoMonitorOffOnViolation
            : false,
      });
      setFeedback({
        type: 'ok',
        text: `Единый файл для ${label} скачан. Запустите его один раз от имени администратора — он настроит всё и добавится в автозагрузку Windows.`,
      });
      void refreshAgentStats();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось сформировать единый файл агента.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    setRevokingAll(true);
    setFeedback(null);
    try {
      const result = await revokeAllRemoteAgentTokens(session, true);
      setConfirmRevokeAll(false);
      await refreshAgentStats();
      setFeedback({
        type: 'ok',
        text:
          result.revokedCount > 0 || result.activeSessionsCleared > 0 || result.voiceTokensCleared > 0
            ? `Отменено агентов: ${result.revokedCount}. Активные подключения закрыты, команда на самоудаление отправлена всем ПК (включая те, что выйдут в сеть позже).`
            : 'Активных агентов на сервере не было. Все сессии очищены.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось отменить и удалить агенты.',
      });
    } finally {
      setRevokingAll(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setFeedback(null);
          setOpen(true);
        }}
        className="px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-2 whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Скачать агент</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1521] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Единый агент ShellDeck (.ps1)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Один файл — один запуск от имени администратора.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Закрыть"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="global-agent-host"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Игровой ПК
                </label>
                <select
                  id="global-agent-host"
                  value={activeHost ? String(activeHost.id) : ''}
                  onChange={(e) => setSelectedHostId(e.target.value)}
                  disabled={hosts.length === 0}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                >
                  {hosts.length === 0 ? (
                    <option value="">Загрузите станции во вкладке «Зал и ПК»</option>
                  ) : (
                    hosts.map((h) => (
                      <option key={h.id} value={String(h.id)}>
                        {h.alias || `ПК #${h.position ?? h.id}`} ({h.online ? 'В сети' : 'Офлайн'})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="global-agent-origin"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Адрес сервера ShellDeck
                </label>
                <input
                  id="global-agent-origin"
                  type="url"
                  value={serverOrigin}
                  onChange={(e) => setServerOrigin(e.target.value)}
                  placeholder="http://192.168.1.10:3000"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
                />
                {isLocalOnly && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                    Указан localhost — для игровых ПК впишите IP или домен сервера клуба.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              <div className="font-medium text-slate-900 dark:text-white mb-1">
                Что включено в файл:
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Живой экран и управление мышью / клавиатурой</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Телеметрия CPU, GPU, SSD и всех дисков</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  Политики Windows и браузеров{' '}
                  {activeProfile?.rulesEnabled === false ? '(выкл. для этого ПК)' : '(вкл.)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  Локальный контроль лексики{' '}
                  {activeProfile?.rulesEnabled && activeProfile?.profanityMonitor
                    ? `(${stored?.moderationWords.length ?? 0} слов)`
                    : '(выкл. для этого ПК)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  Блокировка клавиатуры/мыши и откл. монитора 5 сек
                  {stored?.autoMonitorOffOnViolation ? ' (авто при нарушении)' : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Автозапуск скрыто после каждой перезагрузки Windows</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy || !activeHost}
              onClick={() => void handleDownload()}
              className="w-full h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>{busy ? 'Генерация файла...' : 'Скачать единый агент (.ps1)'}</span>
            </button>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Управление всеми агентами</span>
                {agentStats && (
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    ключей: {agentStats.registered} · в сети: {agentStats.online}
                  </span>
                )}
              </div>

              {!confirmRevokeAll ? (
                <button
                  type="button"
                  disabled={revokingAll || busy}
                  onClick={() => setConfirmRevokeAll(true)}
                  className="w-full h-9 px-3 rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Отменить и удалить все агенты</span>
                </button>
              ) : (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 space-y-2.5">
                  <p className="text-[11px] text-red-800 dark:text-red-200 leading-relaxed">
                    Все ключи агентов будут немедленно отозваны, а установленные агенты на всех ПК
                    автоматически удалятся из автозагрузки и сотрут свой файл при следующем отклике.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={revokingAll}
                      onClick={() => void handleRevokeAll()}
                      className="flex-1 h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      {revokingAll ? 'Удаление...' : 'Подтвердить удаление'}
                    </button>
                    <button
                      type="button"
                      disabled={revokingAll}
                      onClick={() => setConfirmRevokeAll(false)}
                      className="h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              )}
            </div>

            {feedback && (
              <div
                className={`p-3 rounded-lg border text-xs leading-relaxed ${
                  feedback.type === 'ok'
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
