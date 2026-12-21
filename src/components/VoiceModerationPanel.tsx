import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, Download, MessageSquareWarning, ShieldCheck, XCircle} from 'lucide-react';
import {fetchHostDetails, sendHostsCommand, stopHostClientSession} from '../lib/smartshellApi';
import {
  createVoiceAgentToken,
  fetchVoiceModerationEvents,
  type VoiceModerationEvent,
} from '../lib/voiceModerationApi';
import type {AuthSession, HostOverview, HostRuleProfile} from '../types/smartshell';

interface VoiceModerationPanelProps {
  session: AuthSession | null;
  hosts: HostOverview[];
  serverUrl: string;
  hostRuleProfiles: Record<number, HostRuleProfile>;
}

const INITIAL_WORDS = ['дурак', 'идиот', 'блин', 'чёрт'];

function powershellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function createAgentScript(serverUrl: string, agentToken: string, hostId: number, words: string[]) {
  const wordList = words.map(powershellLiteral).join(', ');
  return `\uFEFF# ShellDeck voice moderation agent for Windows PowerShell 5.1
# Local speech recognition only. Audio and full transcripts are never saved or sent.
$ErrorActionPreference = 'Stop'
$ShellDeckUrl = ${powershellLiteral(serverUrl)}
$AgentToken = ${powershellLiteral(agentToken)}
$RevokeUrl = "$ShellDeckUrl/api/moderation/agent-token/revoke"
$HostId = ${hostId}
$Words = @(${wordList})

function Revoke-AgentToken {
  try {
    Invoke-RestMethod -Uri $RevokeUrl -Method Post -Headers @{ Authorization = "Bearer $AgentToken" } -TimeoutSec 5 | Out-Null
  } catch {
    Write-Host 'Код агента не отозван сразу и истечёт автоматически через 12 часов.' -ForegroundColor Yellow
  }
}

$consentText = @"
Голосовая модерация будет включена на этом игровом ПК.

Речь с микрофона распознаётся локально на этом ПК. Аудио и полный текст разговора не сохраняются и не отправляются. Администратору передаются только совпавшее слово, ID этого ПК и время события.

Программа работает в видимом окне PowerShell. Нажмите Ctrl+C, чтобы остановить её. Вы согласны?
"@
try {
  Add-Type -AssemblyName System.Windows.Forms
  $consent = [System.Windows.Forms.MessageBox]::Show($consentText, 'ShellDeck — голосовая модерация', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Information)
} catch {
  Revoke-AgentToken
  Write-Host "Не удалось показать окно согласия: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
if ($consent -ne [System.Windows.Forms.DialogResult]::Yes) {
  Revoke-AgentToken
  Write-Host 'Согласие не дано. Микрофон не активирован.'
  exit 0
}

try {
  Add-Type -AssemblyName System.Speech
  $culture = [System.Globalization.CultureInfo]::GetCultureInfo('ru-RU')
  $recognizer = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
  $choices = New-Object System.Speech.Recognition.Choices
  foreach ($word in $Words) { $choices.Add($word) }
  $grammarBuilder = New-Object System.Speech.Recognition.GrammarBuilder($culture)
  $grammarBuilder.Append($choices)
  $recognizer.LoadGrammar((New-Object System.Speech.Recognition.Grammar($grammarBuilder)))
  $recognizer.SetInputToDefaultAudioDevice()
} catch {
  Revoke-AgentToken
  Write-Host "Не удалось запустить локальное распознавание: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}

Write-Host 'Согласие получено. Распознавание выполняется локально; Ctrl+C останавливает агент.'
$lastReported = @{}
try {
  while ($true) {
    $result = $recognizer.Recognize([TimeSpan]::FromSeconds(3))
    if (-not $result -or $result.Confidence -lt 0.70) { continue }
    $matchedWord = $result.Text.Trim().ToLowerInvariant()
    if ($Words -notcontains $matchedWord) { continue }
    $now = [DateTimeOffset]::UtcNow
    if ($lastReported.ContainsKey($matchedWord) -and ($now - $lastReported[$matchedWord]).TotalSeconds -lt 15) {
      continue
    }
    $lastReported[$matchedWord] = $now
    $payload = @{ hostId = $HostId; matchedWord = $matchedWord } | ConvertTo-Json -Compress
    try {
      Invoke-RestMethod -Uri "$ShellDeckUrl/api/moderation/events" -Method Post -Headers @{ Authorization = "Bearer $AgentToken" } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -TimeoutSec 5 | Out-Null
      Write-Host "Совпадение отправлено администратору: $matchedWord"
    } catch {
      Write-Host "Не удалось отправить событие: $($_.Exception.Message)" -ForegroundColor Yellow
    }
  }
} finally {
  Revoke-AgentToken
  $recognizer.Dispose()
}`;
}

export const VoiceModerationPanel: React.FC<VoiceModerationPanelProps> = ({
  session,
  hosts,
  serverUrl,
  hostRuleProfiles,
}) => {
  const [words, setWords] = useState(INITIAL_WORDS);
  const [newWord, setNewWord] = useState('');
  const [selectedHostId, setSelectedHostId] = useState('');
  const [events, setEvents] = useState<VoiceModerationEvent[]>([]);
  const [dismissedEvents, setDismissedEvents] = useState<Set<string>>(new Set());
  const [eventsError, setEventsError] = useState('');
  const [actionFeedback, setActionFeedback] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const [busyEventId, setBusyEventId] = useState<string | null>(null);

  const normalizedWords = useMemo(
    () => [...new Set(words.map((word) => word.trim().toLocaleLowerCase('ru-RU')).filter(Boolean))],
    [words]
  );
  const serverUrlIsLocalOnly = useMemo(() => {
    try {
      const hostname = new URL(serverUrl).hostname.toLowerCase();
      return (
        hostname === 'localhost' ||
        hostname === '[::1]' ||
        /^127(?:\.\d{1,3}){3}$/.test(hostname)
      );
    } catch {
      return true;
    }
  }, [serverUrl]);
  const visibleEvents = events.filter((event) => !dismissedEvents.has(event.id));
  const selectedHostProfile = hostRuleProfiles[Number(selectedHostId)];
  const selectedHostMonitoringEnabled =
    selectedHostProfile?.rulesEnabled !== false && selectedHostProfile?.profanityMonitor !== false;

  useEffect(() => {
    if (!hosts.some((host) => String(host.id) === selectedHostId)) {
      setSelectedHostId(hosts[0] ? String(hosts[0].id) : '');
    }
  }, [hosts, selectedHostId]);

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

  const downloadAgent = async () => {
    const hostId = Number(selectedHostId);
    if (!session || !Number.isInteger(hostId) || hostId <= 0 || normalizedWords.length === 0) return;
    if (serverUrlIsLocalOnly) {
      setActionFeedback('Откройте ShellDeck по IP-адресу или имени сервера, доступному с игрового ПК, а затем скачайте агента.');
      return;
    }
    setAgentBusy(true);
    setActionFeedback('');
    try {
      const {token} = await createVoiceAgentToken(
        session.accessToken,
        hostId,
        normalizedWords
      );
      const script = createAgentScript(serverUrl, token, hostId, normalizedWords);
      const blob = new Blob([script], {type: 'text/plain;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `shelldeck-voice-agent-${hostId}.ps1`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setActionFeedback(
        'Агент привязан к выбранному ПК. Код действует 12 часов; запускайте сценарий только после уведомления и согласия игрока.'
      );
    } catch (error) {
      setActionFeedback(
        error instanceof Error ? error.message : 'Не удалось подготовить агент.'
      );
    } finally {
      setAgentBusy(false);
    }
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
    const confirmation =
      action === 'warn'
        ? `Отправить предупреждение игроку на ${hostLabel}?`
        : `Завершить текущую игровую сессию на ${hostLabel}? Это действие нельзя отменить.`;
    if (!window.confirm(confirmation)) return;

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

      <div className="flex flex-col sm:flex-row gap-2">
        <select
          value={selectedHostId}
          onChange={(event) => setSelectedHostId(event.target.value)}
          aria-label="ПК для агента голосовой модерации"
          className="h-9 flex-1 min-w-0 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
        >
          <option value="">Выберите ПК...</option>
          {hosts.map((host) => (
            <option key={host.id} value={String(host.id)}>
              {host.alias || `ПК #${host.position ?? host.id}`} ({host.online ? 'В сети' : 'Офлайн'})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void downloadAgent()}
          disabled={
            !session ||
            !selectedHostId ||
            !normalizedWords.length ||
            agentBusy ||
            serverUrlIsLocalOnly ||
            !selectedHostMonitoringEnabled
          }
          className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-2"
        >
          <Download className="w-3.5 h-3.5" />
          {agentBusy ? 'Подготовка...' : 'Скачать агента для этого ПК'}
        </button>
      </div>
      {serverUrlIsLocalOnly && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
          Панель открыта через localhost. Игровые ПК не смогут подключиться по этому адресу;
          откройте её по локальному IP или имени сервера клуба.
        </p>
      )}
      {!selectedHostMonitoringEnabled && selectedHostId && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
          Включите «Контроль лексики» и «Правила» для выбранного ПК в таблице выше. Уже запущенный
          агент нужно отдельно остановить на этой станции клавишами Ctrl+C.
        </p>
      )}

      <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
        На игровом ПК нужно запустить скачанный `.ps1` в видимом окне PowerShell и согласиться в
        отдельном окне. Отказ не включает микрофон. Остановка — `Ctrl+C`; агент и события работают
        только пока запущен ShellDeck-сервер. Код агента привязан к одному ПК и истекает через 12
        часов. Совпадение речи может быть ошибочным, поэтому санкции автоматически не применяются.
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
                  onClick={() => void handleEventAction(event, 'warn')}
                  className="h-8 px-2.5 rounded-md border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <MessageSquareWarning className="w-3.5 h-3.5" />
                  Предупредить
                </button>
                <button
                  type="button"
                  disabled={!session || busyEventId !== null}
                  onClick={() => void handleEventAction(event, 'end-session')}
                  className="h-8 px-2.5 rounded-md border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Завершить сессию
                </button>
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
        Отправка предупреждения или завершение сессии доступны только администратору и требуют
        подтверждения. Экран, монитор, мышь и звук автоматически не блокируются.
      </p>
    </section>
  );
};
