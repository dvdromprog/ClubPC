import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AlertTriangle, MessageSquareWarning, MonitorOff, ShieldCheck, XCircle} from 'lucide-react';
import {fetchHostDetails, sendHostsCommand, stopHostClientSession} from '../lib/smartshellApi';
import {loadStoredAgentSettings, saveStoredAgentSettings} from '../lib/agentConfig';
import {sendRemoteControlCommand} from '../lib/remoteApi';
import {
  fetchVoiceModerationEvents,
  type VoiceModerationEvent,
} from '../lib/voiceModerationApi';
import type {AuthSession, HostOverview, HostRuleProfile} from '../types/smartshell';

interface VoiceModerationPanelProps {
  session: AuthSession | null;
  hosts: HostOverview[];
  serverUrl?: string;
  hostRuleProfiles: Record<number, HostRuleProfile>;
}

export const VoiceModerationPanel: React.FC<VoiceModerationPanelProps> = ({
  session,
  hosts,
}) => {
  const [words, setWords] = useState<string[]>(() => loadStoredAgentSettings().moderationWords);
  const [autoMonitorOff, setAutoMonitorOff] = useState<boolean>(
    () => loadStoredAgentSettings().autoMonitorOffOnViolation
  );
  const [newWord, setNewWord] = useState('');
  const [events, setEvents] = useState<VoiceModerationEvent[]>([]);
  const [dismissedEvents, setDismissedEvents] = useState<Set<string>>(new Set());
  const [eventsError, setEventsError] = useState('');
  const [actionFeedback, setActionFeedback] = useState('');
  const [busyEventId, setBusyEventId] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    eventId: string;
    action: 'warn' | 'end-session';
  } | null>(null);
  const seenEventIdsRef = useRef<Set<string> | null>(null);
  const autoMonitorOffRef = useRef(autoMonitorOff);
  const hostsRef = useRef(hosts);

  useEffect(() => {
    hostsRef.current = hosts;
  }, [hosts]);

  useEffect(() => {
    autoMonitorOffRef.current = autoMonitorOff;
    saveStoredAgentSettings({autoMonitorOffOnViolation: autoMonitorOff});
  }, [autoMonitorOff]);

  const normalizedWords = useMemo(
    () => [...new Set(words.map((word) => word.trim().toLocaleLowerCase('ru-RU')).filter(Boolean))],
    [words]
  );

  useEffect(() => {
    saveStoredAgentSettings({moderationWords: normalizedWords});
  }, [normalizedWords]);

  const visibleEvents = events.filter((event) => !dismissedEvents.has(event.id));

  useEffect(() => {
    if (!session) {
      setEvents([]);
      return;
    }
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const nextEvents = await fetchVoiceModerationEvents(session.accessToken);
        if (active) {
          if (seenEventIdsRef.current === null) {
            seenEventIdsRef.current = new Set(nextEvents.map((ev) => ev.id));
          } else if (autoMonitorOffRef.current) {
            const nowMs = Date.now();
            for (const ev of nextEvents) {
              if (!seenEventIdsRef.current.has(ev.id)) {
                seenEventIdsRef.current.add(ev.id);
                const evAgeMs = nowMs - new Date(ev.occurredAt).getTime();
                if (Number.isFinite(evAgeMs) && evAgeMs < 120_000) {
                  void sendRemoteControlCommand(session, {
                    hostId: ev.hostId,
                    type: 'monitor_off',
                    seconds: 5,
                  }).then(() => {
                    if (active) {
                      const host = hostsRef.current.find((item) => item.id === ev.hostId);
                      setActionFeedback(
                        `Авто: монитор на ${host?.alias || `ПК #${ev.hostId}`} отключён на 5 сек после нарушения.`
                      );
                    }
                  }).catch(() => {
                    // Agent may be offline or already handled locally
                  });
                }
              }
            }
          } else {
            for (const ev of nextEvents) seenEventIdsRef.current.add(ev.id);
          }
          setEvents(nextEvents);
          setEventsError('');
        }
      } catch (error) {
        if (active) {
          setEventsError(
            error instanceof Error ? error.message : 'Не удалось получить события голосовой модерации.'
          );
        }
      } finally {
        loading = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session]);

  const addWord = (event: React.FormEvent) => {
    event.preventDefault();
    const word = newWord.trim();
    if (!word || word.length > 64 || /[\u0000-\u001f]/.test(word)) return;
    if (normalizedWords.includes(word.toLocaleLowerCase('ru-RU'))) return;
    setWords((current) => [...current, word]);
    setNewWord('');
  };

  const handleEventAction = async (
    event: VoiceModerationEvent,
    action: 'warn' | 'end-session'
  ) => {
    if (!session) {
      setActionFeedback('Войдите в SmartShell, чтобы выполнить действие.');
      return;
    }
    const host = hosts.find((item) => item.id === event.hostId);
    const hostLabel = host?.alias || `ПК #${event.hostId}`;

    setPendingConfirm(null);
    setBusyEventId(event.id);
    setActionFeedback('');
    try {
      if (action === 'warn') {
        await sendHostsCommand({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: [event.hostId],
          action: 'SHOW_MESSAGE',
          param: 'Администратор просит соблюдать правила общения клуба.',
        });
      } else {
        const details = await fetchHostDetails(
          session.accessToken,
          session.endpointKey,
          event.hostId
        );
        const activeSession = details?.client_sessions?.find(
          (clientSession) => clientSession.id && !clientSession.finished_at
        );
        if (!activeSession?.id) {
          throw new Error(`Для ${hostLabel} не найдена активная игровая сессия.`);
        }
        await stopHostClientSession({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          sessionId: activeSession.id,
        });
      }
      setDismissedEvents((current) => new Set(current).add(event.id));
      setActionFeedback(
        action === 'warn'
          ? `Предупреждение отправлено на ${hostLabel}.`
          : `Сессия на ${hostLabel} завершена.`
      );
    } catch (error) {
      setActionFeedback(
        error instanceof Error ? error.message : 'Не удалось выполнить действие.'
      );
    } finally {
      setBusyEventId(null);
    }
  };

  const handleMonitorOffEvent = async (event: VoiceModerationEvent) => {
    if (!session) {
      setActionFeedback('Войдите в SmartShell, чтобы выполнить действие.');
      return;
    }
    const host = hosts.find((item) => item.id === event.hostId);
    const hostLabel = host?.alias || `ПК #${event.hostId}`;
    setBusyEventId(event.id);
    setActionFeedback('');
    try {
      await sendRemoteControlCommand(session, {
        hostId: event.hostId,
        type: 'monitor_off',
        seconds: 5,
      });
      setActionFeedback(`Монитор на ${hostLabel} отключён на 5 сек.`);
    } catch (error) {
      setActionFeedback(
        error instanceof Error
          ? error.message
          : `Агент не подключён на ${hostLabel} — не удалось отключить монитор.`
      );
    } finally {
      setBusyEventId(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
      <div className="flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 mt-0.5 text-blue-600 dark:text-blue-400 shrink-0" />
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Голосовая модерация с согласия игрока
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Агент распознаёт только настроенные слова локально на игровом ПК. Аудио и полная речь
            не сохраняются и не отправляются; администратору передаются только совпавшее слово, ID
            ПК и время. Каждое последующее действие требует ручного подтверждения.
          </p>
        </div>
      </div>

      <form onSubmit={addWord} className="flex gap-2">
        <input
          value={newWord}
          onChange={(event) => setNewWord(event.target.value)}
          maxLength={64}
          aria-label="Добавить слово для локального распознавания"
          placeholder="Добавить слово или короткую фразу"
          className="h-9 flex-1 min-w-0 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
        />
        <button
          type="submit"
          disabled={!newWord.trim()}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-50"
        >
          Добавить
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {normalizedWords.map((word) => (
          <span
            key={word}
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1 text-xs"
          >
            {word}
            <button
              type="button"
              onClick={() => setWords((current) => current.filter((item) => item !== word))}
              aria-label={`Удалить слово ${word}`}
              className="text-slate-500 hover:text-red-600"
            >
              ×
            </button>
          </span>
        ))}
        {normalizedWords.length === 0 && (
          <span className="text-xs text-slate-500">Добавьте хотя бы одно слово.</span>
        )}
      </div>

      <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={autoMonitorOff}
          onChange={(event) => setAutoMonitorOff(event.target.checked)}
          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-amber-600"
        />
        <span className="text-slate-800 dark:text-slate-200 leading-relaxed">
          <span className="font-medium">Отключать монитор на 5 сек при нарушении правил</span>
          <span className="block text-[11px] text-slate-600 dark:text-slate-400">
            Автоматически гасит монитор на 5 секунд при новом срабатывании (и встраивается прямо в
            единый файл агента для мгновенной реакции без задержек).
          </span>
        </span>
      </label>

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 text-xs text-slate-600 dark:text-slate-400">
        Словарь и настройка отключения монитора сохраняются автоматически и встраиваются в единый
        файл при нажатии кнопки «Скачать агент» в верхней панели. Распознавание работает локально и
        не мешает экрану и телеметрии.
      </div>

      {(eventsError || actionFeedback) && (
        <div
          role="status"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 text-xs"
        >
          {eventsError || actionFeedback}
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
          События распознавания (последние 12 часов)
        </h4>
        {!session && (
          <p className="text-xs text-slate-500">Войдите в аккаунт SmartShell для просмотра событий.</p>
        )}
        {session && visibleEvents.length === 0 && !eventsError && (
          <p className="text-xs text-slate-500">Новых событий нет.</p>
        )}
        {visibleEvents.map((event) => {
          const host = hosts.find((item) => item.id === event.hostId);
          const hostLabel = host?.alias || `ПК #${event.hostId}`;
          return (
            <div
              key={event.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3"
            >
              <div className="min-w-0 text-xs">
                <div className="font-medium text-slate-900 dark:text-white">
                  {hostLabel} · совпадение «{event.matchedWord}»
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {new Date(event.occurredAt).toLocaleString('ru-RU')}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!session || busyEventId !== null}
                  onClick={() => void handleMonitorOffEvent(event)}
                  className="h-8 px-2.5 rounded-md border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <MonitorOff className="w-3.5 h-3.5" />
                  Монитор 5 сек
                </button>
                {pendingConfirm?.eventId === event.id ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 mr-1">
                      {pendingConfirm.action === 'warn'
                        ? 'Отправить предупреждение?'
                        : 'Завершить сессию?'}
                    </span>
                    <button
                      type="button"
                      disabled={!session || busyEventId !== null}
                      onClick={() => void handleEventAction(event, pendingConfirm.action)}
                      className={`h-8 px-2.5 rounded-md text-xs font-medium text-white disabled:opacity-50 ${
                        pendingConfirm.action === 'warn'
                          ? 'bg-blue-600 hover:bg-blue-700'
                          : 'bg-red-600 hover:bg-red-700'
                      }`}
                    >
                      Подтвердить
                    </button>
                    <button
                      type="button"
                      disabled={busyEventId !== null}
                      onClick={() => setPendingConfirm(null)}
                      className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs"
                    >
                      Отмена
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!session || busyEventId !== null}
                      onClick={() => setPendingConfirm({eventId: event.id, action: 'warn'})}
                      className="h-8 px-2.5 rounded-md border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <MessageSquareWarning className="w-3.5 h-3.5" />
                      Предупредить
                    </button>
                    <button
                      type="button"
                      disabled={!session || busyEventId !== null}
                      onClick={() => setPendingConfirm({eventId: event.id, action: 'end-session'})}
                      className="h-8 px-2.5 rounded-md border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Завершить сессию
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setDismissedEvents((current) => new Set(current).add(event.id))}
                  aria-label={`Скрыть событие ${event.id}`}
                  className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs"
                >
                  Скрыть
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        Отправка предупреждения и завершение сессии требуют подтверждения администратора. Отключение
        монитора на 5 сек доступно вручную на каждом событии или автоматически при включении галочки
        выше (монитор автоматически включается обратно через 5 секунд).
      </p>
    </section>
  );
};
