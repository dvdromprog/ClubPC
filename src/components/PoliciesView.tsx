import React, {useEffect, useMemo, useState} from 'react';
import {
  CheckSquare,
  Plus,
  Trash2,
} from 'lucide-react';
import {VoiceModerationPanel} from './VoiceModerationPanel';
import {loadStoredAgentSettings, saveStoredAgentSettings} from '../lib/agentConfig';
import {sendHostsCommand} from '../lib/smartshellApi';
import type {
  AuthSession,
  HostCommandTemplate,
  HostOverview,
  HostRuleProfile,
} from '../types/smartshell';

interface PoliciesViewProps {
  session: AuthSession | null;
  hosts: HostOverview[];
  templates: HostCommandTemplate[];
  hostRuleProfiles?: Record<number, HostRuleProfile>;
  onUpdateHostRule?: (hostId: number, patch: Partial<HostRuleProfile>) => void;
  onBulkUpdateHostRules?: (hostIds: number[], patch: Partial<HostRuleProfile>) => void;
  initialSubTab?: 'restrictions' | 'remote';
  onRefreshHosts: () => void;
}



export const PoliciesView: React.FC<PoliciesViewProps> = ({
  session,
  hosts,
  hostRuleProfiles = {},
  onUpdateHostRule,
  onBulkUpdateHostRules,
  onRefreshHosts,
}) => {
  // Shared Target Scope: all PCs, online PCs, or manual per-PC selection
  const [scopeMode, setScopeMode] = useState<'all' | 'online' | 'custom'>('all');
  const [customHostIds, setCustomHostIds] = useState<number[]>([]);

  const initialSettings = useMemo(() => loadStoredAgentSettings(), []);

  // Restrictions & automatic permissions builder state (persisted for single global agent download)
  const [blockInstallers, setBlockInstallers] = useState(initialSettings.blockInstallers);
  const [blockBrowserDownloads, setBlockBrowserDownloads] = useState(initialSettings.blockBrowserDownloads);
  const [autoAllowMicPolicy, setAutoAllowMicPolicy] = useState(initialSettings.autoAllowMicPolicy);
  const [allowNotificationsPermission, setAllowNotificationsPermission] = useState(initialSettings.allowNotifications);
  const [allowAutoplayPermission, setAllowAutoplayPermission] = useState(initialSettings.allowAutoplay);
  const [allowCameraPermission, setAllowCameraPermission] = useState(initialSettings.allowCamera);
  const [allowlist, setAllowlist] = useState<string[]>(initialSettings.allowlist);
  const [newAllowedItem, setNewAllowedItem] = useState('');

  useEffect(() => {
    saveStoredAgentSettings({
      blockInstallers,
      blockBrowserDownloads,
      autoAllowMicPolicy,
      allowNotifications: allowNotificationsPermission,
      allowAutoplay: allowAutoplayPermission,
      allowCamera: allowCameraPermission,
      allowlist,
    });
  }, [
    blockInstallers,
    blockBrowserDownloads,
    autoAllowMicPolicy,
    allowNotificationsPermission,
    allowAutoplayPermission,
    allowCameraPermission,
    allowlist,
  ]);

  const [rulesApplyLoading, setRulesApplyLoading] = useState(false);
  const [rulesApplyFeedback, setRulesApplyFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const effectiveHosts = useMemo(() => {
    if (scopeMode === 'all') return hosts;
    if (scopeMode === 'online') return hosts.filter((h) => h.online);
    return hosts.filter((h) => customHostIds.includes(h.id));
  }, [hosts, scopeMode, customHostIds]);

  const effectiveHostIds = useMemo(() => effectiveHosts.map((h) => h.id), [effectiveHosts]);

  const scopeSummaryLabel = useMemo(() => {
    if (scopeMode === 'all') return `Все ПК клуба (${effectiveHostIds.length})`;
    if (scopeMode === 'online') return `Все онлайн ПК (${effectiveHostIds.length})`;
    return `Выбранные ПК (${effectiveHostIds.length})`;
  }, [scopeMode, effectiveHostIds.length]);

  const toggleCustomHost = (id: number) => {
    setScopeMode('custom');
    setCustomHostIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const getRuleForHost = (hostId: number): HostRuleProfile =>
    hostRuleProfiles[hostId] ?? {
      rulesEnabled: true,
      blockInstallers: true,
      blockDownloads: true,
      autoAllowMic: true,
      profanityMonitor: true,
    };

  const enabledRuleHosts = useMemo(
    () => hosts.filter((h) => getRuleForHost(h.id).rulesEnabled),
    [hosts, hostRuleProfiles]
  );

  const handleNotifyRuleHosts = async (targetIds: number[]) => {
    if (targetIds.length === 0) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Нет выбранных ПК с включённым переключателем правил.',
      });
      return;
    }
    if (!session) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Войдите в аккаунт администратора SmartShell, чтобы отправить уведомление.',
      });
      return;
    }
    const onlineTargets = hosts
      .filter((host) => targetIds.includes(host.id) && host.online)
      .map((host) => host.id);
    if (onlineTargets.length === 0) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Среди выбранных ПК нет станций в сети. Уведомление не отправлено.',
      });
      return;
    }

    setRulesApplyLoading(true);
    setRulesApplyFeedback(null);
    try {
      await sendHostsCommand({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostIds: onlineTargets,
        action: 'SHOW_MESSAGE',
        param: 'Администратор обновил настройки правил. Запустите единый агент ShellDeck на станции.',
      });
      setRulesApplyFeedback({
        type: 'ok',
        text: `Уведомление отправлено на ${onlineTargets.length} ПК. Для применения настроек запустите единый агент (.ps1) на станциях.`,
      });
      onRefreshHosts();
    } catch (err) {
      setRulesApplyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось применить правила к станциям.',
      });
    } finally {
      setRulesApplyLoading(false);
    }
  };

  const handleAddAllowed = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAllowedItem.trim();
    if (!trimmed || allowlist.includes(trimmed)) return;
    setAllowlist((prev) => [...prev, trimmed]);
    setNewAllowedItem('');
  };

  return (
    <div className="space-y-6">
      {/* Header + Target Scope Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Настройка ограничений Windows, разрешений браузеров и голосовой модерации. Всё собирается
          в один единый файл агента.
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">Область:</span>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setScopeMode('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Все ПК ({hosts.length})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('online')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'online'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Все онлайн ({hosts.filter((h) => h.online).length})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('custom')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'custom'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Выборочно ({customHostIds.length})
            </button>
          </div>
        </div>
      </div>

      {/* Per-PC Selection Strip (shown when scopeMode === 'custom') */}
      {scopeMode === 'custom' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <CheckSquare className="w-4 h-4 text-blue-500" />
              <span>Применяется к: {scopeSummaryLabel}</span>
            </div>
            {hosts.length > 0 && (
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('custom');
                    setCustomHostIds(hosts.map((h) => h.id));
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Отметить все
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('custom');
                    setCustomHostIds([]);
                  }}
                  className="text-slate-500 hover:underline whitespace-nowrap"
                >
                  Снять выбор
                </button>
              </div>
            )}
          </div>

          {hosts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {session
                ? 'Станции ещё не загружены. Откройте вкладку «Зал и ПК» или обновите данные.'
                : 'Войдите в аккаунт администратора SmartShell, чтобы выбирать конкретные ПК клуба.'}
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2 max-h-40 overflow-y-auto">
              {hosts.map((host) => {
                const isIncluded = customHostIds.includes(host.id);
                return (
                  <button
                    key={host.id}
                    type="button"
                    onClick={() => toggleCustomHost(host.id)}
                    className={`p-2 rounded-lg border text-left transition-colors ${
                      isIncluded
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">
                      {host.alias || `ПК #${host.position ?? host.id}`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                      {host.online ? 'В сети' : 'Офлайн'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Per-PC Rule Toggles & Apply Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Переключатели правил для каждого ПК ({enabledRuleHosts.length} из {hosts.length} вкл.)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Настройте правила ниже и скачайте один единый файл агента для выбранного ПК.
            </p>
          </div>
          {hosts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onBulkUpdateHostRules?.(
                    hosts.map((h) => h.id),
                    {rulesEnabled: true}
                  )
                }
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
              >
                Включить все ПК
              </button>
              <button
                type="button"
                onClick={() =>
                  onBulkUpdateHostRules?.(
                    hosts.map((h) => h.id),
                    {rulesEnabled: false}
                  )
                }
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
              >
                Отключить все
              </button>
              <button
                type="button"
                disabled={rulesApplyLoading || enabledRuleHosts.length === 0}
                onClick={() => void handleNotifyRuleHosts(enabledRuleHosts.map((h) => h.id))}
                className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
              >
                {rulesApplyLoading
                  ? 'Отправка...'
                  : `Уведомить онлайн ПК (${enabledRuleHosts.length})`}
              </button>
            </div>
          )}
        </div>

        {rulesApplyFeedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              rulesApplyFeedback.type === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
            }`}
          >
            {rulesApplyFeedback.text}
          </div>
        )}

        {hosts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {session
              ? 'Загрузите список станций на вкладке «Зал и ПК», чтобы управлять переключателями правил по каждому ПК.'
              : 'Подключите аккаунт SmartShell для отображения списка ПК клуба.'}
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[#0B0F17] border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-3 font-medium">ПК клуба</th>
                  <th className="py-2.5 px-3 font-medium">Правила (Вкл/Выкл)</th>
                  <th className="py-2.5 px-3 font-medium">Установки</th>
                  <th className="py-2.5 px-3 font-medium">Загрузки</th>
                  <th className="py-2.5 px-3 font-medium">Микрофон</th>
                  <th className="py-2.5 px-3 font-medium">Лексика</th>
                  <th className="py-2.5 px-3 font-medium text-right">Действие</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {hosts.map((host) => {
                  const rule = getRuleForHost(host.id);
                  const label = host.alias || `ПК #${host.position ?? host.id}`;
                  return (
                    <tr key={host.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900 dark:text-white">{label}</div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          ID {host.id} · {host.online ? 'В сети' : 'Офлайн'}
                          {rule.lastAppliedAt ? ` · уведомление ${rule.lastAppliedAt}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rule.rulesEnabled}
                          onClick={() =>
                            onUpdateHostRule?.(host.id, {rulesEnabled: !rule.rulesEnabled})
                          }
                          className="inline-flex items-center gap-2 text-xs font-medium"
                        >
                          <span
                            className={`w-9 h-5 rounded-full relative transition-colors ${
                              rule.rulesEnabled
                                ? 'bg-blue-600'
                                : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                                rule.rulesEnabled ? 'left-4.5' : 'left-0.5'
                              }`}
                            />
                          </span>
                          <span
                            className={
                              rule.rulesEnabled
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {rule.rulesEnabled ? 'Вкл' : 'Выкл'}
                          </span>
                        </button>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Запрет установок для ${label}`}
                          checked={rule.blockInstallers}
                          disabled={!rule.rulesEnabled}
                          onChange={(e) =>
                            onUpdateHostRule?.(host.id, {blockInstallers: e.target.checked})
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Запрет загрузок для ${label}`}
                          checked={rule.blockDownloads}
                          disabled={!rule.rulesEnabled}
                          onChange={(e) =>
                            onUpdateHostRule?.(host.id, {blockDownloads: e.target.checked})
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Авторазрешение микрофона для ${label}`}
                          checked={rule.autoAllowMic}
                          disabled={!rule.rulesEnabled}
                          onChange={(e) =>
                            onUpdateHostRule?.(host.id, {autoAllowMic: e.target.checked})
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Контроль лексики для ${label}`}
                          checked={rule.profanityMonitor}
                          disabled={!rule.rulesEnabled}
                          onChange={(e) =>
                            onUpdateHostRule?.(host.id, {profanityMonitor: e.target.checked})
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          disabled={rulesApplyLoading}
                          onClick={() => void handleNotifyRuleHosts([host.id])}
                          className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                        >
                          Уведомить
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Ограничения Windows и разрешения браузеров ({scopeSummaryLabel})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
            Параметры сохраняются автоматически и попадают в единый файл при нажатии кнопки
            «Скачать агент» в верхней панели.
          </p>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={blockInstallers}
              onChange={(e) => setBlockInstallers(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                Запретить установку новых приложений (DisableMSI)
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Блокирует `.msi`-установщики в пользовательских сессиях.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={blockBrowserDownloads}
              onChange={(e) => setBlockBrowserDownloads(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                Запретить загрузку файлов из браузеров
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Chrome, Edge, Яндекс Браузер (`DownloadRestrictions = 3`) и Firefox.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={autoAllowMicPolicy}
              onChange={(e) => setAutoAllowMicPolicy(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                Автоматически разрешить микрофон в Windows и браузерах
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Добавляет адрес панели в список разрешённых для аудиозахвата.
              </div>
            </div>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowNotificationsPermission}
                onChange={(e) => setAllowNotificationsPermission(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
              />
              <span>Уведомления</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowAutoplayPermission}
                onChange={(e) => setAllowAutoplayPermission(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
              />
              <span>Автовоспроизведение</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowCameraPermission}
                onChange={(e) => setAllowCameraPermission(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
              />
              <span>Камера</span>
            </label>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            Белый список разрешённых программ и путей
          </h4>

          <form onSubmit={handleAddAllowed} className="flex gap-2">
            <input
              type="text"
              value={newAllowedItem}
              onChange={(e) => setNewAllowedItem(e.target.value)}
              placeholder="Например: cs2.exe или C:\Games\Valorant\*"
              className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
            />
            <button
              type="submit"
              className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Добавить</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
            {allowlist.map((item) => (
              <div key={item} className="py-2 flex items-center justify-between gap-3">
                <span className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
                  {item}
                </span>
                <button
                  type="button"
                  onClick={() => setAllowlist((prev) => prev.filter((x) => x !== item))}
                  aria-label={`Удалить ${item}`}
                  className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <VoiceModerationPanel
        session={session}
        hosts={hosts}
        hostRuleProfiles={hostRuleProfiles}
      />
    </div>
  );
};
