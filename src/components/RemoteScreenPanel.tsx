import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Download,
  Hand,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointerClick,
  PowerOff,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  downloadRemoteScreenAgentPs1,
  fetchRemoteFrame,
  issueRemoteAgentToken,
  revokeRemoteAgentToken,
  sendRemoteControlCommand,
} from '../lib/remoteApi';
import type {AuthSession, RemoteHotkey} from '../types/smartshell';

interface RemoteScreenPanelProps {
  session: AuthSession;
  hostId: number;
  hostLabel: string;
}

const HOTKEY_BUTTONS: Array<{key: RemoteHotkey; label: string}> = [
  {key: 'esc', label: 'Esc'},
  {key: 'enter', label: 'Enter'},
  {key: 'alt_tab', label: 'Alt+Tab'},
  {key: 'win', label: 'Win'},
  {key: 'task_mgr', label: 'Диспетчер задач'},
  {key: 'backspace', label: 'Backspace'},
  {key: 'tab', label: 'Tab'},
];

export const RemoteScreenPanel: React.FC<RemoteScreenPanelProps> = ({
  session,
  hostId,
  hostLabel,
}) => {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameMeta, setFrameMeta] = useState<{width: number; height: number; updatedAt: number} | null>(null);
  const [agentOnline, setAgentOnline] = useState(false);
  const [controlEnabled, setControlEnabled] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [lastIssuedAt, setLastIssuedAt] = useState<string | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastMoveSentRef = useRef(0);

  const pollFrame = useCallback(async () => {
    try {
      const data = await fetchRemoteFrame(session, hostId);
      if (data.active && data.frameDataUrl) {
        setFrameUrl(data.frameDataUrl);
        setFrameMeta({
          width: data.width ?? 1280,
          height: data.height ?? 720,
          updatedAt: data.updatedAt ?? Date.now(),
        });
        setAgentOnline(true);
      } else {
        setAgentOnline(false);
      }
    } catch {
      setAgentOnline(false);
    }
  }, [session, hostId]);

  useEffect(() => {
    setFrameUrl(null);
    setFrameMeta(null);
    setAgentOnline(false);
    setControlEnabled(false);
    setFeedback(null);
    setFullscreen(false);
    setLastIssuedAt(null);

    let active = true;
    const run = async () => {
      if (!active) return;
      await pollFrame();
    };
    void run();
    const timer = window.setInterval(() => {
      void run();
    }, 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pollFrame]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const handleDownloadAgent = async () => {
    setIssuing(true);
    setFeedback(null);
    try {
      const issued = await issueRemoteAgentToken(session, hostId);
      downloadRemoteScreenAgentPs1({
        serverOrigin: window.location.origin,
        hostId,
        hostLabel,
        agentToken: issued.token,
      });
      setLastIssuedAt(
        new Date().toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})
      );
      setFeedback({
        type: 'ok',
        text: `Единый агент для ${hostLabel} скачан. Запустите его один раз от имени администратора — он сам пропишется в автозагрузку Windows и будет работать после каждой перезагрузки.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось создать агент экрана.',
      });
    } finally {
      setIssuing(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    setFeedback(null);
    try {
      await revokeRemoteAgentToken(session, hostId);
      setAgentOnline(false);
      setControlEnabled(false);
      setFrameUrl(null);
      setFeedback({type: 'ok', text: `Сеанс трансляции экрана для ${hostLabel} остановлен.`});
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось остановить агент.',
      });
    } finally {
      setRevoking(false);
    }
  };

  const getNormalizedCoords = (e: React.MouseEvent<HTMLImageElement>): {x: number; y: number} | null => {
    const el = imgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return {x, y};
  };

  const sendInput = useCallback(
    async (payload: Parameters<typeof sendRemoteControlCommand>[1]) => {
      try {
        await sendRemoteControlCommand(session, payload);
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Команда не доставлена.',
        });
      }
    },
    [session]
  );

  const handleMouseMove = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!controlEnabled || !agentOnline) return;
    const now = Date.now();
    if (now - lastMoveSentRef.current < 180) return;
    lastMoveSentRef.current = now;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({hostId, type: 'mouse_move', x: coords.x, y: coords.y});
  };

  const handleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!controlEnabled || !agentOnline) return;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    const button = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    void sendInput({hostId, type: 'mouse_click', x: coords.x, y: coords.y, button});
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!controlEnabled || !agentOnline) return;
    e.preventDefault();
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({hostId, type: 'mouse_click', x: coords.x, y: coords.y, button: 'right'});
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!controlEnabled || !agentOnline) return;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({hostId, type: 'mouse_dblclick', x: coords.x, y: coords.y});
  };

  const handleWheel = (e: React.WheelEvent<HTMLImageElement>) => {
    if (!controlEnabled || !agentOnline) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -120 : 120;
    void sendInput({hostId, type: 'mouse_wheel', delta});
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || !agentOnline) return;
    await sendInput({hostId, type: 'text', text: textInput});
    setTextInput('');
  };

  const ageSeconds = frameMeta ? Math.max(0, Math.round((Date.now() - frameMeta.updatedAt) / 1000)) : null;

  const renderViewport = (isExpanded: boolean) => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Monitor className="w-3.5 h-3.5 text-blue-500" />
          <span className="font-semibold text-slate-900 dark:text-white">
            Экран клиента — {hostLabel}
          </span>
          <span
            className={`font-mono text-[11px] ${
              agentOnline
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {agentOnline
              ? `В эфире${ageSeconds !== null ? ` · ${ageSeconds}с назад` : ''}`
              : 'Агент не подключён'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!agentOnline}
            onClick={() => setControlEnabled((prev) => !prev)}
            className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50 ${
              controlEnabled
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
            }`}
          >
            {controlEnabled ? (
              <>
                <Hand className="w-3.5 h-3.5" />
                <span>Управление активно</span>
              </>
            ) : (
              <>
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>Взять управление</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((prev) => !prev)}
            title={isExpanded ? 'Свернуть экран' : 'Развернуть на весь экран'}
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Screen Canvas */}
      <div
        className={`relative rounded-xl border overflow-hidden bg-slate-950 flex items-center justify-center ${
          controlEnabled && agentOnline
            ? 'border-amber-500 ring-2 ring-amber-500/30'
            : 'border-slate-200 dark:border-slate-800'
        } ${isExpanded ? 'h-[72vh]' : 'aspect-video'}`}
      >
        {frameUrl && agentOnline ? (
          <img
            ref={imgRef}
            src={frameUrl}
            alt={`Экран ${hostLabel}`}
            draggable={false}
            onMouseMove={handleMouseMove}
            onClick={handleClick}
            onContextMenu={handleContextMenu}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheel}
            className={`w-full h-full object-contain select-none ${
              controlEnabled ? 'cursor-crosshair' : 'cursor-default'
            }`}
          />
        ) : (
          <div className="p-6 text-center max-w-sm space-y-2">
            <Monitor className="w-8 h-8 text-slate-600 mx-auto" />
            <div className="text-xs font-medium text-slate-200">
              Трансляция экрана пока не запущена
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Скачайте единый агент для {hostLabel} и запустите один раз — он сам добавится в
              автозагрузку Windows и будет постоянно передавать экран, управление и телеметрию.
            </p>
          </div>
        )}
      </div>

      {/* Control Input Bar (shown only when Takeover is enabled & online) */}
      {controlEnabled && agentOnline && (
        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>
              Клик, двойной клик, ПКМ, прокрутка и клавиши ниже передаются на {hostLabel}.
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {HOTKEY_BUTTONS.map((btn) => (
              <button
                key={btn.key}
                type="button"
                onClick={() => void sendInput({hostId, type: 'hotkey', key: btn.key})}
                className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {btn.label}
              </button>
            ))}
          </div>
          <form onSubmit={handleSendText} className="flex gap-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Ввести текст на экране клиента..."
              className="flex-1 h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
            />
            <button
              type="submit"
              disabled={!textInput.trim()}
              className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Send className="w-3 h-3" />
              <span>Ввести</span>
            </button>
          </form>
        </div>
      )}

      {/* Agent Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={issuing}
          onClick={() => void handleDownloadAgent()}
          className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{issuing ? 'Генерация...' : 'Скачать единый агент (.ps1)'}</span>
        </button>

        {(agentOnline || lastIssuedAt) && (
          <button
            type="button"
            disabled={revoking}
            onClick={() => void handleRevoke()}
            className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <PowerOff className="w-3.5 h-3.5" />
            <span>{revoking ? 'Отзыв...' : 'Отозвать ключ агента'}</span>
          </button>
        )}

        {lastIssuedAt && (
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Постоянный ключ выдан в {lastIssuedAt} (автозапуск после перезагрузки)
          </span>
        )}
      </div>

      {feedback && (
        <div
          className={`p-2.5 rounded-lg border text-[11px] leading-relaxed ${
            feedback.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800">
        {renderViewport(false)}
      </div>

      {fullscreen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-6xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1521] p-5 shadow-2xl">
            {renderViewport(true)}
          </div>
        </div>
      )}
    </>
  );
};
