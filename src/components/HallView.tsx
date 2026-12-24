import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CalendarPlus,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  LayoutGrid,
  Lock,
  LockOpen,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Monitor,
  MonitorOff,
  Play,
  Power,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  StickyNote,
  Terminal,
  Thermometer,
  Wrench,
  X,
} from 'lucide-react';
import {
  addClientSessionMinutes,
  createClubBooking,
  fetchHostDetails,
  fetchHostEvents,
  fetchLocalTelemetry,
  moveClientSessionHost,
  sendHostPenalty,
  sendHostsCommand,
  sendWakeHosts,
  setHostServiceMode,
  startHostSession,
  stopHostClientSession,
} from '../lib/smartshellApi';
import {sendRemoteControlCommand} from '../lib/remoteApi';
import {RemoteScreenPanel} from './RemoteScreenPanel';
import type {
  AuthSession,
  HostCommandTemplate,
  HostDetail,
  HostEventItem,
  HostGroup,
  HostNote,
  HostOverview,
  HostRuleProfile,
  LocalHardwareTelemetry,
} from '../types/smartshell';

interface HallViewProps {
  session: AuthSession;
  hosts: HostOverview[];
  groups: HostGroup[];
  templates?: HostCommandTemplate[];
  loading: boolean;
  error: string | null;
  hostNotes: HostNote[];
  hostRuleProfiles?: Record<number, HostRuleProfile>;
  onUpdateHostRule?: (hostId: number, patch: Partial<HostRuleProfile>) => void;
  onOpenPermissionsLauncher?: (hostAlias: string) => void;
  onRefresh: () => void;
  onAddHostNote: (hostId: number, hostLabel: string, note: string, severity: 'info' | 'warning' | 'urgent') => void;
}

function downloadRdpFile(address: string, alias: string) {
  const safeFile = alias.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'station';
  const rdpContent = [
    `full address:s:${address}`,
    'prompt for credentials:i:1',
    'smart sizing:i:1',
    'audiomode:i:0',
    'redirectclipboard:i:1',
  ].join('\r\n');
  const blob = new Blob([rdpContent], {type: 'application/x-rdp;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFile}.rdp`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function parseTempValue(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= -20 || num > 150) return null;
  return Math.round(num * 10) / 10;
}

function getTempTone(temp: number | null, kind: 'cpu' | 'gpu' | 'disk'): string {
  if (temp === null) return 'text-slate-400 dark:text-slate-500';
  const hot = kind === 'disk' ? 60 : kind === 'gpu' ? 82 : 80;
  const warm = kind === 'disk' ? 48 : kind === 'gpu' ? 72 : 70;
  if (temp >= hot) return 'text-red-600 dark:text-red-400 font-semibold';
  if (temp >= warm) return 'text-amber-600 dark:text-amber-400 font-semibold';
  return 'text-slate-900 dark:text-white';
}

function getDiskUsageTone(pct: number | null): string {
  if (pct === null) return 'bg-slate-300 dark:bg-slate-700';
  if (pct >= 90) return 'bg-red-500';
  if (pct >= 75) return 'bg-amber-500';
  return 'bg-blue-600 dark:bg-blue-500';
}

export const HallView: React.FC<HallViewProps> = ({
  session,
  hosts,
  groups,
  templates = [],
  loading,
  error,
  hostNotes,
  hostRuleProfiles = {},
  onUpdateHostRule,
  onOpenPermissionsLauncher,
  onRefresh,
  onAddHostNote,
}) => {
  const [search, setSearch] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'busy' | 'service' | 'offline'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'telemetry' | 'map'>('grid');
  const [selectedHost, setSelectedHost] = useState<HostOverview | null>(null);

  // Local Windows hardware telemetry agent state (for GPU temp & disk I/O %)
  const [localTelemetryMap, setLocalTelemetryMap] = useState<Record<string, LocalHardwareTelemetry>>({});
  const [telemetryAutoRefresh, setTelemetryAutoRefresh] = useState(true);
  const [lastTelemetrySync, setLastTelemetrySync] = useState('');
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  // Action drawer states
  const [drawerTab, setDrawerTab] = useState<'screen' | 'control' | 'session' | 'rules'>('screen');
  const [userIdInput, setUserIdInput] = useState('');
  const [postPaid, setPostPaid] = useState(true);
  const [bookingClientId, setBookingClientId] = useState('');
  const [bookingFrom, setBookingFrom] = useState('');
  const [bookingTo, setBookingTo] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteSeverity, setNoteSeverity] = useState<'info' | 'warning' | 'urgent'>('info');
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // Individual PC Live Monitoring & Remote state
  const [hostDetail, setHostDetail] = useState<HostDetail | null>(null);
  const [hostEvents, setHostEvents] = useState<HostEventItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [liveAutoRefresh, setLiveAutoRefresh] = useState(true);
  const [lastDetailSync, setLastDetailSync] = useState('');
  const [remoteMessageText, setRemoteMessageText] = useState('Администратор: проверьте соблюдение правил клуба.');
  const [remoteRunParam, setRemoteRunParam] = useState('');
  const [moveTargetHostId, setMoveTargetHostId] = useState('');

  // Bulk multi-PC / All-PC selection in Hall
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<number[]>([]);
  const [bulkFeedback, setBulkFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);

  // Quick single-PC power toggle state
  const [powerLoadingHostId, setPowerLoadingHostId] = useState<number | null>(null);
  const [hostPowerFeedback, setHostPowerFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const groupMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const g of groups) {
      map.set(g.id, g.title || `Зона #${g.id}`);
    }
    return map;
  }, [groups]);

  const uniqueGroupIds = useMemo(() => {
    const ids = new Set<number>();
    for (const h of hosts) {
      if (typeof h.group_id === 'number') {
        ids.add(h.group_id);
      }
    }
    return Array.from(ids).sort((a, b) => a - b);
  }, [hosts]);

  const stats = useMemo(() => {
    let onlineCount = 0;
    let serviceCount = 0;
    let activeSessionsCount = 0;
    for (const h of hosts) {
      if (h.online) onlineCount += 1;
      if (h.in_service) serviceCount += 1;
      if (h.client_sessions && h.client_sessions.length > 0) activeSessionsCount += 1;
    }
    return {
      total: hosts.length,
      online: onlineCount,
      service: serviceCount,
      activeSessions: activeSessionsCount,
    };
  }, [hosts]);

  const filteredHosts = useMemo(() => {
    return hosts.filter((h) => {
      if (selectedGroupId !== 'all' && String(h.group_id ?? '') !== selectedGroupId) {
        return false;
      }
      const hasSession = Boolean(h.client_sessions && h.client_sessions.length > 0);
      if (statusFilter === 'online' && !h.online) return false;
      if (statusFilter === 'offline' && h.online) return false;
      if (statusFilter === 'service' && !h.in_service) return false;
      if (statusFilter === 'busy' && !hasSession) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const label = (h.alias || `ПК #${h.position ?? h.id}`).toLowerCase();
        const idMatch = String(h.id).includes(q);
        if (!label.includes(q) && !idMatch) return false;
      }
      return true;
    });
  }, [hosts, selectedGroupId, statusFilter, search]);

  const mapBounds = useMemo(() => {
    const withCoords = filteredHosts.filter(
      (h) => typeof h.coord_x === 'number' && typeof h.coord_y === 'number'
    );
    if (withCoords.length === 0) return null;
    const maxX = Math.max(...withCoords.map((h) => h.coord_x ?? 0), 10);
    const maxY = Math.max(...withCoords.map((h) => h.coord_y ?? 0), 10);
    return {maxX, maxY};
  }, [filteredHosts]);

  const loadLocalTelemetryData = useCallback(async () => {
    setTelemetryError(null);
    try {
      const items = await fetchLocalTelemetry(session.accessToken);
      const next: Record<string, LocalHardwareTelemetry> = {};
      for (const item of items) {
        if (item.hostId) {
          next[`id:${item.hostId}`] = item;
        }
        if (item.hostAlias) {
          next[`alias:${item.hostAlias.toLowerCase()}`] = item;
        }
      }
      setLocalTelemetryMap(next);
      setLastTelemetrySync(
        new Date().toLocaleTimeString('ru-RU', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    } catch (err) {
      setTelemetryError(
        err instanceof Error ? err.message : 'Не удалось загрузить данные агента мониторинга.'
      );
    }
  }, [session.accessToken]);

  useEffect(() => {
    void loadLocalTelemetryData();
  }, [loadLocalTelemetryData]);

  useEffect(() => {
    if (viewMode !== 'telemetry' || !telemetryAutoRefresh) return;
    const timer = window.setInterval(() => {
      void loadLocalTelemetryData();
      onRefresh();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [viewMode, telemetryAutoRefresh, loadLocalTelemetryData, onRefresh]);

  const getMergedHardwareMetrics = useCallback(
    (host: HostOverview) => {
      const aliasKey = host.alias ? `alias:${host.alias.trim().toLowerCase()}` : '';
      const local = localTelemetryMap[`id:${host.id}`] ?? (aliasKey ? localTelemetryMap[aliasKey] : undefined);

      const cleanSpec = (val: string | null | undefined): string | null => {
        if (!val) return null;
        const s = String(val).trim();
        if (!s || /^(unknown|n\/a|none|null|undefined|0|-|—)$/i.test(s)) return null;
        return s;
      };
      const hw = local?.hardware ?? null;
      const cpuTemp = parseTempValue(host.counters?.cpu_temp) ?? parseTempValue(local?.cpuTemp);
      const gpuTemp = parseTempValue(local?.gpuTemp);
      const gpuModel = hw?.gpuName || local?.gpuName || cleanSpec(host.info?.video);
      const diskTemp = parseTempValue(host.counters?.disk_temp) ?? parseTempValue(local?.diskTemp);
      const isLiveAgent = Boolean(local && local.updatedAt && Date.now() - local.updatedAt < 120_000);

      const diskMap = new Map<
        string,
        {
          letter: string;
          usedPct: number | null;
          ioPct: number | null;
          usedRaw?: number;
          totalRaw?: number;
          usedGb?: number;
          totalGb?: number;
        }
      >();

      for (const d of host.counters?.disk_status ?? []) {
        const cleanLetter = (d.letter || '').replace(/[:\\/]+$/g, '').toUpperCase() || '?';
        const usedPct =
          typeof d.total === 'number' && d.total > 0 && typeof d.used === 'number'
            ? Math.min(100, Math.max(0, Math.round((d.used / d.total) * 100)))
            : null;
        diskMap.set(cleanLetter, {
          letter: cleanLetter,
          usedPct,
          ioPct: null,
          usedRaw: d.used,
          totalRaw: d.total,
        });
      }

      for (const ld of local?.disks ?? []) {
        const cleanLetter = (ld.letter || '').replace(/[:\\/]+$/g, '').toUpperCase() || '?';
        const existing = diskMap.get(cleanLetter);
        if (existing) {
          diskMap.set(cleanLetter, {
            ...existing,
            usedPct: existing.usedPct ?? (typeof ld.usedPct === 'number' ? ld.usedPct : null),
            ioPct: typeof ld.ioPct === 'number' ? ld.ioPct : existing.ioPct,
            usedGb: ld.usedGb,
            totalGb: ld.totalGb,
          });
        } else {
          diskMap.set(cleanLetter, {
            letter: cleanLetter,
            usedPct: typeof ld.usedPct === 'number' ? ld.usedPct : null,
            ioPct: typeof ld.ioPct === 'number' ? ld.ioPct : null,
            usedGb: ld.usedGb,
            totalGb: ld.totalGb,
          });
        }
      }

      const disks = Array.from(diskMap.values()).sort((a, b) => a.letter.localeCompare(b.letter));
      return {
        cpuTemp,
        gpuTemp,
        gpuModel,
        diskTemp,
        disks,
        hardware: hw,
        hasAgent: isLiveAgent,
      };
    },
    [localTelemetryMap]
  );

  const loadSelectedHostLive = useCallback(
    async (hostId: number) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const [detailRes, eventsRes] = await Promise.allSettled([
          fetchHostDetails(session.accessToken, session.endpointKey, hostId),
          fetchHostEvents(session.accessToken, session.endpointKey, hostId),
        ]);
        if (detailRes.status === 'fulfilled' && detailRes.value) {
          setHostDetail(detailRes.value);
        }
        if (eventsRes.status === 'fulfilled') {
          setHostEvents(eventsRes.value);
        } else {
          setHostEvents([]);
        }
        if (detailRes.status === 'rejected') {
          const reason = detailRes.reason;
          setDetailError(
            reason instanceof Error ? reason.message : 'Не удалось обновить состояние станции.'
          );
        }
        void loadLocalTelemetryData();
        setLastDetailSync(
          new Date().toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch (err) {
        setDetailError(
          err instanceof Error ? err.message : 'Не удалось обновить состояние станции.'
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [session.accessToken, session.endpointKey, loadLocalTelemetryData]
  );

  useEffect(() => {
    if (!selectedHost) {
      setHostDetail(null);
      setHostEvents([]);
      return;
    }
    const updatedFromList = hosts.find((h) => h.id === selectedHost.id);
    if (updatedFromList) {
      setSelectedHost(updatedFromList);
    }
  }, [hosts, selectedHost?.id]);

  useEffect(() => {
    if (!selectedHost) return;
    void loadSelectedHostLive(selectedHost.id);
    if (!liveAutoRefresh) return;
    const timer = window.setInterval(() => {
      void loadSelectedHostLive(selectedHost.id);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [selectedHost?.id, liveAutoRefresh, loadSelectedHostLive]);

  const openHostDrawer = (host: HostOverview) => {
    setSelectedHost(host);
    setHostDetail(null);
    setHostEvents([]);
    setDrawerTab('screen');
    setActionMessage(null);
    setMoveTargetHostId('');
    const now = new Date();
    const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    setBookingFrom(fmt(now));
    setBookingTo(fmt(inOneHour));
  };

  const handleStartSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHost) return;
    const uid = Number(userIdInput);
    if (!Number.isInteger(uid) || uid <= 0) {
      setActionMessage({type: 'err', text: 'Укажите корректный числовой ID клиента.'});
      return;
    }
    setActionLoading(true);
    setActionMessage(null);
    try {
      const res = await startHostSession({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        userId: uid,
        hostId: selectedHost.id,
        postPaid,
      });
      setActionMessage({
        type: 'ok',
        text: `Сессия #${res.id ?? 'новая'} запущена на ${selectedHost.alias || `ПК #${selectedHost.id}`}.`,
      });
      setUserIdInput('');
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось запустить сессию.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleBookHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHost) return;
    const cid = Number(bookingClientId);
    if (!Number.isInteger(cid) || cid <= 0) {
      setActionMessage({type: 'err', text: 'Укажите корректный числовой ID клиента.'});
      return;
    }
    setActionLoading(true);
    setActionMessage(null);
    try {
      const created = await createClubBooking({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hosts: [selectedHost.id],
        client: cid,
        from: bookingFrom.trim(),
        to: bookingTo.trim(),
      });
      setActionMessage({
        type: 'ok',
        text: `Бронь #${created.id} создана (${created.from} — ${created.to}).`,
      });
      setBookingClientId('');
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка создания бронирования.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHost || !noteText.trim()) return;
    const label = selectedHost.alias || `ПК #${selectedHost.position ?? selectedHost.id}`;
    onAddHostNote(selectedHost.id, label, noteText.trim(), noteSeverity);
    setNoteText('');
    setActionMessage({type: 'ok', text: 'Заметка сохранена в журнале смены.'});
  };

  const handleHostRemoteCommand = async (
    action:
      | 'ALLOW_ADMIN_MODE'
      | 'DISABLE_SHELL'
      | 'REBOOT'
      | 'LOGOFF'
      | 'SHUTDOWN'
      | 'WAKE'
      | 'SHOW_MESSAGE'
      | 'RUN'
      | 'SEND_LOGS',
    successLabel: string,
    param?: string
  ) => {
    if (!selectedHost) return;
    setActionLoading(true);
    setActionMessage(null);
    try {
      if (action === 'WAKE') {
        await sendWakeHosts({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: [selectedHost.id],
        });
      } else {
        await sendHostsCommand({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: [selectedHost.id],
          action,
          param,
        });
      }
      setActionMessage({
        type: 'ok',
        text: `${successLabel} (отправлено на ${selectedHost.alias || `ПК #${selectedHost.id}`}).`,
      });
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось отправить команду.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleHostPenalty = async (seconds: number) => {
    if (!selectedHost) return;
    const label = selectedHost.alias || `ПК #${selectedHost.id}`;
    setActionLoading(true);
    setActionMessage(null);
    try {
      const [shellRes, agentRes] = await Promise.allSettled([
        sendHostPenalty({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostId: selectedHost.id,
          seconds,
        }),
        sendRemoteControlCommand(session, {
          hostId: selectedHost.id,
          type: 'block_input',
          seconds,
        }),
      ]);
      const shellOk = shellRes.status === 'fulfilled';
      const agentOk = agentRes.status === 'fulfilled';
      if (shellOk && agentOk) {
        setActionMessage({
          type: 'ok',
          text: `Клавиатура, мышь и экран на ${label} заблокированы на ${seconds} сек.`,
        });
      } else if (agentOk) {
        setActionMessage({
          type: 'ok',
          text: `Клавиатура и мышь на ${label} заблокированы на ${seconds} сек через агент ShellDeck.`,
        });
      } else if (shellOk) {
        setActionMessage({
          type: 'ok',
          text: `Штраф SmartShell отправлен на ${label}, но для полной блокировки клавиатуры и мыши запустите единый агент на этом ПК.`,
        });
      } else {
        const errText =
          shellRes.status === 'rejected' && shellRes.reason instanceof Error
            ? shellRes.reason.message
            : 'Не удалось заблокировать станцию.';
        throw new Error(errText);
      }
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось заблокировать станцию.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleUnlockInput = async () => {
    if (!selectedHost) return;
    const label = selectedHost.alias || `ПК #${selectedHost.id}`;
    setActionLoading(true);
    setActionMessage(null);
    try {
      await sendRemoteControlCommand(session, {
        hostId: selectedHost.id,
        type: 'block_input',
        seconds: 0,
      });
      setActionMessage({
        type: 'ok',
        text: `Клавиатура и мышь на ${label} разблокированы.`,
      });
    } catch (err) {
      setActionMessage({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Не удалось разблокировать ввод — проверьте подключение агента.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleMonitorOff = async (seconds: number) => {
    if (!selectedHost) return;
    const label = selectedHost.alias || `ПК #${selectedHost.id}`;
    setActionLoading(true);
    setActionMessage(null);
    try {
      await sendRemoteControlCommand(session, {
        hostId: selectedHost.id,
        type: 'monitor_off',
        seconds,
      });
      setActionMessage({
        type: 'ok',
        text: `Монитор на ${label} отключён на ${seconds} сек (включится автоматически).`,
      });
    } catch (err) {
      setActionMessage({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Агент не подключён на этом ПК — не удалось отключить монитор.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddSessionMinutes = async (minutes: number) => {
    if (!selectedHost) return;
    const sessionObj = (hostDetail?.id === selectedHost.id ? hostDetail : selectedHost)
      .client_sessions?.[0];
    setActionLoading(true);
    setActionMessage(null);
    try {
      await addClientSessionMinutes({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostId: selectedHost.id,
        sessionId: sessionObj?.id,
        userId: selectedHost.user?.id,
        minutes,
        currentDurationSec: sessionObj?.duration,
      });
      setActionMessage({
        type: 'ok',
        text: `Добавлено +${minutes} мин к сессии на ${selectedHost.alias || `ПК #${selectedHost.id}`}.`,
      });
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : `Не удалось добавить ${minutes} мин.`,
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleStopActiveSession = async (sessionId: number) => {
    if (!selectedHost) return;
    setActionLoading(true);
    setActionMessage(null);
    try {
      await stopHostClientSession({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        sessionId,
      });
      setActionMessage({type: 'ok', text: `Сессия #${sessionId} завершена.`});
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось завершить сессию.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleMoveActiveSession = async (sessionId: number) => {
    if (!selectedHost) return;
    const targetId = Number(moveTargetHostId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      setActionMessage({type: 'err', text: 'Выберите целевой ПК для пересадки игрока.'});
      return;
    }
    setActionLoading(true);
    setActionMessage(null);
    try {
      await moveClientSessionHost({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        sessionId,
        targetHostId: targetId,
      });
      setActionMessage({
        type: 'ok',
        text: `Сессия #${sessionId} перенесена на ПК #${targetId}.`,
      });
      setMoveTargetHostId('');
      onRefresh();
      void loadSelectedHostLive(selectedHost.id);
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось пересадить сессию.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleSingleHostPower = async (host: HostOverview) => {
    const label = host.alias || `ПК #${host.position ?? host.id}`;
    setPowerLoadingHostId(host.id);
    setHostPowerFeedback(null);
    try {
      if (host.online) {
        await sendHostsCommand({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: [host.id],
          action: 'SHUTDOWN',
        });
        setHostPowerFeedback({
          type: 'ok',
          text: `Команда выключения отправлена на ${label}.`,
        });
      } else {
        await sendWakeHosts({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: [host.id],
        });
        setHostPowerFeedback({
          type: 'ok',
          text: `Wake-on-LAN сигнал включения отправлен на ${label}.`,
        });
      }
      onRefresh();
    } catch (err) {
      setHostPowerFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : `Не удалось изменить питание ${label}.`,
      });
    } finally {
      setPowerLoadingHostId(null);
    }
  };

  const getHostRule = (hostId: number): HostRuleProfile =>
    hostRuleProfiles[hostId] ?? {
      rulesEnabled: true,
      blockInstallers: true,
      blockDownloads: true,
      autoAllowMic: true,
      profanityMonitor: true,
    };

  const handleNotifyRuleHost = async (host: HostOverview) => {
    const profile = getHostRule(host.id);
    const label = host.alias || `ПК #${host.position ?? host.id}`;
    if (!host.online) {
      setActionMessage({
        type: 'err',
        text: `${label} не в сети. Уведомление не отправлено.`,
      });
      return;
    }

    setActionLoading(true);
    setActionMessage(null);
    try {
      const activeList: string[] = [];
      if (profile.blockInstallers) activeList.push('запрет установок');
      if (profile.blockDownloads) activeList.push('запрет загрузок');
      if (profile.autoAllowMic) activeList.push('авто-микрофон');
      if (profile.profanityMonitor) activeList.push('фильтр лексики');

      await sendHostsCommand({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostIds: [host.id],
        action: 'SHOW_MESSAGE',
        param: profile.rulesEnabled
          ? `Настройки профиля: ${activeList.join(', ') || 'базовая защита'}. Для применения запустите сценарий Windows.`
          : 'Ограничения профиля отключены администратором. Для применения запустите сценарий Windows.',
      });
      setActionMessage({
        type: 'ok',
        text: `Уведомление о профиле отправлено на ${label}. Для применения системных настроек запустите сценарий Windows.`,
      });
      onRefresh();
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : `Не удалось применить правила к ${label}.`,
      });
    } finally {
      setActionLoading(false);
    }
  };



  const handleToggleServiceMode = async () => {
    if (!selectedHost) return;
    const nextValue = !selectedHost.in_service;
    setActionLoading(true);
    setActionMessage(null);
    try {
      await setHostServiceMode({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostId: selectedHost.id,
        value: nextValue,
      });
      setSelectedHost({...selectedHost, in_service: nextValue});
      setActionMessage({
        type: 'ok',
        text: nextValue ? 'Станция переведена в режим обслуживания.' : 'Режим обслуживания отключён.',
      });
      onRefresh();
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось изменить режим обслуживания.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const toggleBulkHost = (id: number) => {
    setBulkSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBulkCommand = async (
    action:
      | 'ALLOW_ADMIN_MODE'
      | 'DISABLE_SHELL'
      | 'REBOOT'
      | 'SHUTDOWN'
      | 'WAKE'
      | 'PENALTY_5S'
      | 'MONITOR_OFF_5S',
    label: string
  ) => {
    if (bulkSelectedIds.length === 0) return;
    setBulkLoading(true);
    setBulkFeedback(null);
    try {
      if (action === 'PENALTY_5S') {
        const results = await Promise.allSettled(
          bulkSelectedIds.map(async (id) => {
            const [shellRes, agentRes] = await Promise.allSettled([
              sendHostPenalty({
                token: session.accessToken,
                endpointKey: session.endpointKey,
                hostId: id,
                seconds: 5,
              }),
              sendRemoteControlCommand(session, {
                hostId: id,
                type: 'block_input',
                seconds: 5,
              }),
            ]);
            return shellRes.status === 'fulfilled' || agentRes.status === 'fulfilled';
          })
        );
        const lockedAny = results.filter(
          (r) => r.status === 'fulfilled' && r.value
        ).length;
        if (lockedAny === 0) {
          throw new Error('Не удалось заблокировать ни одну из выбранных станций.');
        }
      } else if (action === 'MONITOR_OFF_5S') {
        const results = await Promise.allSettled(
          bulkSelectedIds.map((id) =>
            sendRemoteControlCommand(session, {
              hostId: id,
              type: 'monitor_off',
              seconds: 5,
            })
          )
        );
        const okCount = results.filter((r) => r.status === 'fulfilled').length;
        if (okCount === 0) {
          throw new Error('Ни на одном из выбранных ПК не подключён агент ShellDeck.');
        }
      } else if (action === 'WAKE') {
        await sendWakeHosts({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: bulkSelectedIds,
        });
      } else {
        await sendHostsCommand({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: bulkSelectedIds,
          action,
        });
      }
      setBulkFeedback({
        type: 'ok',
        text: `${label} выполнено для станций: ${bulkSelectedIds.length}.`,
      });
      onRefresh();
    } catch (err) {
      setBulkFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка массовой команды.',
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const getHostStatusInfo = (host: HostOverview) => {
    const activeSession = host.client_sessions?.[0];
    if (host.in_service) {
      return {label: 'Обслуживание', tone: 'text-amber-600 dark:text-amber-400', border: 'border-amber-300 dark:border-amber-800/70'};
    }
    if (activeSession || host.user) {
      return {
        label: host.user?.nickname || host.user?.login || 'Активная сессия',
        tone: 'text-blue-600 dark:text-blue-400',
        border: 'border-blue-300 dark:border-blue-800/70',
      };
    }
    if (host.online) {
      return {label: 'Свободен · В сети', tone: 'text-emerald-600 dark:text-emerald-400', border: 'border-slate-200 dark:border-slate-800'};
    }
    return {label: 'Офлайн', tone: 'text-slate-500 dark:text-slate-500', border: 'border-slate-200 dark:border-slate-800/70'};
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Всего станций</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {stats.total}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <div className="text-xs text-slate-500 dark:text-slate-400">В сети сейчас</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.online}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Активные сессии</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-1">
            {stats.activeSessions}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <div className="text-xs text-slate-500 dark:text-slate-400">На обслуживании</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {stats.service}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            {[
              {id: 'all', label: 'Все'},
              {id: 'online', label: 'В сети'},
              {id: 'busy', label: 'Сессии'},
              {id: 'service', label: 'Сервис'},
              {id: 'offline', label: 'Офлайн'},
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {uniqueGroupIds.length > 0 && (
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              aria-label="Фильтр по зоне"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">Все зоны ({hosts.length})</option>
              {uniqueGroupIds.map((gid) => (
                <option key={gid} value={String(gid)}>
                  {groupMap.get(gid) ?? `Зона #${gid}`}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по имени или ID ПК..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Сетка</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('telemetry')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'telemetry'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Thermometer className="w-3.5 h-3.5" />
              <span>Датчики ПК</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'map'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>Схема зала</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setBulkMode((prev) => !prev);
              setBulkFeedback(null);
            }}
            className={`h-9 px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              bulkMode
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {bulkMode ? 'Готово' : 'Выбрать ПК'}
          </button>
        </div>
      </div>

      {bulkMode && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                Выбрано станций: {bulkSelectedIds.length}
              </span>
              <button
                type="button"
                onClick={() => setBulkSelectedIds(filteredHosts.map((h) => h.id))}
                className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Выбрать все ({filteredHosts.length})
              </button>
              <button
                type="button"
                onClick={() => setBulkSelectedIds([])}
                className="text-slate-500 hover:underline whitespace-nowrap"
              >
                Снять выбор
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('WAKE', 'Включение (Wake-on-LAN)')}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
              >
                Включить
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('SHUTDOWN', 'Выключение ПК')}
                className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 text-xs font-medium whitespace-nowrap"
              >
                Выключить
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('ALLOW_ADMIN_MODE', 'Высокий доступ')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
              >
                Высокий доступ
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('DISABLE_SHELL', 'Выход на рабочий стол')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium whitespace-nowrap"
              >
                Рабочий стол
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('PENALTY_5S', 'Блокировка устройств 5 сек')}
                className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 text-xs font-medium whitespace-nowrap"
              >
                Блок 5 сек
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('MONITOR_OFF_5S', 'Отключение монитора 5 сек')}
                className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 text-xs font-medium whitespace-nowrap"
              >
                Монитор 5 сек
              </button>
              <button
                type="button"
                disabled={bulkLoading || bulkSelectedIds.length === 0}
                onClick={() => void handleBulkCommand('REBOOT', 'Перезагрузка')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium whitespace-nowrap"
              >
                Перезагрузить
              </button>
            </div>
          </div>

          {bulkFeedback && (
            <div
              className={`p-2.5 rounded-lg border text-xs ${
                bulkFeedback.type === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              }`}
            >
              {bulkFeedback.text}
            </div>
          )}
        </div>
      )}

      {/* Quick Power Feedback */}
      {hostPowerFeedback && (
        <div
          className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${
            hostPowerFeedback.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{hostPowerFeedback.text}</span>
          <button
            type="button"
            onClick={() => setHostPowerFeedback(null)}
            aria-label="Скрыть уведомление"
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            Повторить
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && hosts.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({length: 8}).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col justify-between"
            >
              <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3 w-36 rounded bg-slate-100 dark:bg-slate-800/60" />
            </div>
          ))}
        </div>
      ) : filteredHosts.length === 0 ? (
        <div className="p-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
          <Monitor className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-900 dark:text-white">
            Станции не найдены
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Проверьте фильтры или нажмите обновить, чтобы загрузить актуальный список компьютеров из SmartShell.
          </p>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 inline-flex items-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить зал</span>
          </button>
        </div>
      ) : viewMode === 'telemetry' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Температура CPU, GPU и загрузка дисков по всем ПК
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                CPU, SSD и заполнение разделов поступают из SmartShell API. Температура GPU и нагрузка I/O % передаются агентом ПК.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={telemetryAutoRefresh}
                  onChange={(e) => setTelemetryAutoRefresh(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>Авто 10 сек</span>
                {lastTelemetrySync && (
                  <span className="font-mono tabular-nums text-[11px] text-slate-400">
                    ({lastTelemetrySync})
                  </span>
                )}
              </label>
              <button
                type="button"
                onClick={() => {
                  void loadLocalTelemetryData();
                  onRefresh();
                }}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Обновить</span>
              </button>
            </div>
          </div>

          {telemetryError && (
            <div
              role="alert"
              className="mx-4 mt-4 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300"
            >
              Не удалось обновить данные агента мониторинга: {telemetryError}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">ПК / Зона</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Статус</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap text-right">CPU °C</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap text-right">GPU °C</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap text-right">SSD °C</th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Диски (загрузка % всех томов)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredHosts.map((host) => {
                  const info = getHostStatusInfo(host);
                  const hw = getMergedHardwareMetrics(host);
                  const zoneTitle =
                    typeof host.group_id === 'number'
                      ? groupMap.get(host.group_id) ?? `Зона #${host.group_id}`
                      : 'Общий зал';

                  return (
                    <tr
                      key={host.id}
                      onClick={() => openHostDrawer(host)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {host.alias || `ПК #${host.position ?? host.id}`}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          ID {host.id} · <span className="font-sans">{zoneTitle}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`font-medium ${info.tone}`}>{info.label}</span>
                      </td>
                      <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${getTempTone(hw.cpuTemp, 'cpu')}`}>
                        {hw.cpuTemp !== null ? `${hw.cpuTemp}°C` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className={`font-mono tabular-nums ${getTempTone(hw.gpuTemp, 'gpu')}`}>
                          {hw.gpuTemp !== null ? `${hw.gpuTemp}°C` : '—'}
                        </div>
                        {hw.gpuModel && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[140px] ml-auto" title={hw.gpuModel}>
                            {hw.gpuModel}
                          </div>
                        )}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${getTempTone(hw.diskTemp, 'disk')}`}>
                        {hw.diskTemp !== null ? `${hw.diskTemp}°C` : '—'}
                      </td>
                      <td className="py-3 px-4 min-w-[260px]">
                        {hw.disks.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-3">
                            {hw.disks.map((d) => (
                              <div key={d.letter} className="flex items-center gap-1.5 min-w-[116px]">
                                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 w-4">
                                  {d.letter}:
                                </span>
                                <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0">
                                  <div
                                    className={`h-full rounded-full ${getDiskUsageTone(d.usedPct)}`}
                                    style={{width: `${d.usedPct ?? 0}%`}}
                                  />
                                </div>
                                <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                  {d.usedPct !== null ? `${d.usedPct}%` : '—'}
                                  {d.ioPct !== null ? ` · I/O ${d.ioPct}%` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">Нет данных о дисках</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === 'map' && mapBounds ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 overflow-x-auto">
          <div
            className="relative min-w-[720px] h-[460px] rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
          >
            {filteredHosts.map((host) => {
              const xPct = Math.min(92, Math.max(4, ((host.coord_x ?? 0) / Math.max(mapBounds.maxX, 1)) * 86 + 4));
              const yPct = Math.min(86, Math.max(6, ((host.coord_y ?? 0) / Math.max(mapBounds.maxY, 1)) * 78 + 6));
              const info = getHostStatusInfo(host);
              return (
                <button
                  key={host.id}
                  type="button"
                  onClick={() => openHostDrawer(host)}
                  style={{left: `${xPct}%`, top: `${yPct}%`}}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-2 rounded-lg border bg-white dark:bg-[#111827] hover:border-blue-500 transition-colors text-left min-w-[92px] ${info.border}`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {host.alias || `ПК #${host.position ?? host.id}`}
                  </div>
                  <div className={`text-[11px] font-medium truncate ${info.tone}`}>
                    {host.in_service ? 'Сервис' : host.online ? 'В сети' : 'Офлайн'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredHosts.map((host) => {
            const info = getHostStatusInfo(host);
            const hw = getMergedHardwareMetrics(host);
            const notesCount = hostNotes.filter((n) => n.hostId === host.id).length;
            const zoneTitle =
              typeof host.group_id === 'number'
                ? groupMap.get(host.group_id) ?? `Зона #${host.group_id}`
                : 'Общий зал';

            const isBulkSelected = bulkMode && bulkSelectedIds.includes(host.id);
            const isPowerBusy = powerLoadingHostId === host.id;

            return (
              <div
                key={host.id}
                className={`p-4 rounded-xl border bg-white dark:bg-[#111827] hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col justify-between gap-3 ${
                  isBulkSelected ? 'border-blue-600 ring-1 ring-blue-600' : info.border
                }`}
              >
                <button
                  type="button"
                  onClick={() => (bulkMode ? toggleBulkHost(host.id) : openHostDrawer(host))}
                  className="text-left w-full flex items-start justify-between gap-2 focus:outline-none"
                >
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {host.alias || `ПК #${host.position ?? host.id}`}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 font-mono tabular-nums">
                      <span>ID {host.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans truncate">{zoneTitle}</span>
                    </div>
                    {host.counters?.active_window && (
                      <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        Окно: {host.counters.active_window}
                      </div>
                    )}
                    {(hw.cpuTemp !== null || hw.gpuTemp !== null || hw.diskTemp !== null || hw.disks.length > 0) && (
                      <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/70 space-y-1 text-[11px] font-mono tabular-nums">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-slate-600 dark:text-slate-300">
                          <span className={getTempTone(hw.cpuTemp, 'cpu')}>
                            CPU {hw.cpuTemp !== null ? `${hw.cpuTemp}°` : '—'}
                          </span>
                          <span className={getTempTone(hw.gpuTemp, 'gpu')}>
                            GPU {hw.gpuTemp !== null ? `${hw.gpuTemp}°` : '—'}
                          </span>
                          <span className={getTempTone(hw.diskTemp, 'disk')}>
                            SSD {hw.diskTemp !== null ? `${hw.diskTemp}°` : '—'}
                          </span>
                        </div>
                        {hw.disks.length > 0 && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500 dark:text-slate-400">
                            {hw.disks.map((d) => (
                              <span key={d.letter}>
                                {d.letter}:{d.usedPct !== null ? `${d.usedPct}%` : '—'}
                                {d.ioPct !== null ? `(${d.ioPct}%)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {(host.shell_mode === 'HIGH_ACCESS' ||
                      host.shell_mode === 'DISABLED' ||
                      host.locked ||
                      host.admin_called_at ||
                      notesCount > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        {host.admin_called_at && (
                          <span className="text-red-600 dark:text-red-400 font-semibold">Вызов админа</span>
                        )}
                        {host.locked && (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">Заблокирован</span>
                        )}
                        {host.shell_mode === 'HIGH_ACCESS' && (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">Высокий доступ</span>
                        )}
                        {host.shell_mode === 'DISABLED' && (
                          <span className="text-slate-500 dark:text-slate-400 font-medium">Рабочий стол</span>
                        )}
                        {notesCount > 0 && (
                          <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {notesCount} зам.
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {host.in_service && (
                    <Wrench className="w-4 h-4 text-amber-500 shrink-0" aria-label="На обслуживании" />
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                  <span className={`font-medium truncate ${info.tone}`}>{info.label}</span>
                  {!bulkMode && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onUpdateHostRule && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={getHostRule(host.id).rulesEnabled}
                          onClick={() =>
                            onUpdateHostRule(host.id, {
                              rulesEnabled: !getHostRule(host.id).rulesEnabled,
                            })
                          }
                          title="Включение профиля правил для этого ПК"
                          className={`px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                            getHostRule(host.id).rulesEnabled
                              ? 'border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/30'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <span
                            className={`w-5 h-3 rounded-full relative transition-colors ${
                              getHostRule(host.id).rulesEnabled
                                ? 'bg-blue-600'
                                : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 w-2 h-2 rounded-full bg-white transition-transform ${
                                getHostRule(host.id).rulesEnabled ? 'left-2.5' : 'left-0.5'
                              }`}
                            />
                          </span>
                          <span>Правила</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isPowerBusy}
                        onClick={() => void handleSingleHostPower(host)}
                        title={host.online ? 'Выключить ПК (SHUTDOWN)' : 'Включить ПК (Wake-on-LAN)'}
                        className={`px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                          host.online
                            ? 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-red-300 hover:text-red-600 dark:hover:border-red-800 dark:hover:text-red-400'
                            : 'border-emerald-200 dark:border-emerald-800/80 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        <span>
                          {isPowerBusy
                            ? '...'
                            : host.online
                              ? 'Выкл'
                              : 'Вкл'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Host Action & Remote Monitoring Drawer */}
      {selectedHost && (() => {
        const liveHost = hostDetail ?? selectedHost;
        const activeSession = liveHost.client_sessions?.[0] ?? selectedHost.client_sessions?.[0];
        const rawAddr = (liveHost.ip_addr || liveHost.dns_name || '').trim();
        const safeAddr = /^[a-zA-Z0-9.:-]+$/.test(rawAddr) ? rawAddr : null;
        const hostDisplayName = liveHost.alias || `ПК #${liveHost.position ?? liveHost.id}`;
        const otherOnlineHosts = hosts.filter((h) => h.id !== liveHost.id && h.online && !h.in_service);

        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex justify-end">
            <div className="w-full max-w-xl bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto p-6 flex flex-col justify-between">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                      {hostDisplayName}
                    </h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                      <span>ID {liveHost.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className={liveHost.online ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                        {liveHost.in_service
                          ? 'Обслуживание'
                          : liveHost.online
                            ? 'В сети'
                            : 'Офлайн'}
                      </span>
                      {liveHost.ip_addr && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{liveHost.ip_addr}</span>
                        </>
                      )}
                      {liveHost.mac_addr && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{liveHost.mac_addr}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadSelectedHostLive(liveHost.id)}
                      disabled={detailLoading}
                      title="Обновить состояние ПК сейчас"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className={`w-4 h-4 ${detailLoading ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedHost(null)}
                      aria-label="Закрыть панель ПК"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {detailError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300"
                  >
                    Не удалось обновить мониторинг ПК: {detailError}
                  </div>
                )}

                {/* Live PC Activity Telemetry Strip */}
                {(() => {
                  const drawerHw = getMergedHardwareMetrics(liveHost);
                  return (
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                          <Activity className="w-3.5 h-3.5 text-blue-500" />
                          <span>Датчики и состояние ПК</span>
                        </div>
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={liveAutoRefresh}
                            onChange={(e) => setLiveAutoRefresh(e.target.checked)}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                          />
                          <span>Авто-опрос 5 сек</span>
                          {lastDetailSync && <span className="font-mono">({lastDetailSync})</span>}
                        </label>
                      </div>

                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-xs">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">Активное окно / игра</div>
                        <div className="font-medium text-slate-900 dark:text-white mt-0.5 truncate" title={liveHost.counters?.active_window || ''}>
                          {liveHost.counters?.active_window || (liveHost.online ? 'Рабочий стол / ожидание' : 'Станция не в сети')}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            <Thermometer className="w-3 h-3" />
                            <span>CPU</span>
                          </div>
                          <div className={`text-sm font-mono tabular-nums mt-0.5 ${getTempTone(drawerHw.cpuTemp, 'cpu')}`}>
                            {drawerHw.cpuTemp !== null ? `${drawerHw.cpuTemp}°C` : '—'}
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            <Thermometer className="w-3 h-3" />
                            <span>GPU</span>
                          </div>
                          <div className={`text-sm font-mono tabular-nums mt-0.5 ${getTempTone(drawerHw.gpuTemp, 'gpu')}`}>
                            {drawerHw.gpuTemp !== null ? `${drawerHw.gpuTemp}°C` : '—'}
                          </div>
                          {drawerHw.gpuModel && (
                            <div className="text-[10px] text-slate-400 truncate mt-0.5" title={drawerHw.gpuModel}>
                              {drawerHw.gpuModel}
                            </div>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            <HardDrive className="w-3 h-3" />
                            <span>SSD / HDD</span>
                          </div>
                          <div className={`text-sm font-mono tabular-nums mt-0.5 ${getTempTone(drawerHw.diskTemp, 'disk')}`}>
                            {drawerHw.diskTemp !== null ? `${drawerHw.diskTemp}°C` : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1">
                            <HardDrive className="w-3 h-3" />
                            <span>Загрузка всех дисков</span>
                          </span>
                          {!drawerHw.hasAgent && (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                              Установите через кнопку «Скачать агент» вверху
                            </span>
                          )}
                        </div>
                        {drawerHw.disks.length > 0 ? (
                          <div className="space-y-1.5">
                            {drawerHw.disks.map((d) => (
                              <div key={d.letter} className="flex items-center gap-2.5">
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 w-6 shrink-0">
                                  {d.letter}:
                                </span>
                                <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${getDiskUsageTone(d.usedPct)}`}
                                    style={{width: `${d.usedPct ?? 0}%`}}
                                  />
                                </div>
                                <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                                  {d.usedPct !== null ? `${d.usedPct}%` : '—'}
                                  {d.ioPct !== null ? ` · I/O ${d.ioPct}%` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            SmartShell не передал список разделов для этого ПК.
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  {[
                    {id: 'screen', label: 'Экран'},
                    {id: 'control', label: 'Управление'},
                    {id: 'session', label: 'Сессия'},
                    {id: 'rules', label: 'Правила'},
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setDrawerTab(t.id as typeof drawerTab);
                        setActionMessage(null);
                      }}
                      className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        drawerTab === t.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {actionMessage && (
                  <div
                    className={`p-3 rounded-lg border text-xs leading-relaxed ${
                      actionMessage.type === 'ok'
                        ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                        : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {actionMessage.text}
                  </div>
                )}

                {drawerTab === 'screen' && (
                  <div className="space-y-4">
                    <RemoteScreenPanel
                      session={session}
                      hostId={liveHost.id}
                      hostLabel={hostDisplayName}
                    />

                    {/* Direct LAN Remote Desktop Links */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                          <Monitor className="w-3.5 h-3.5 text-blue-500" />
                          <span>Прямое подключение по локальной сети</span>
                        </div>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {safeAddr || 'IP не указан'}
                        </span>
                      </div>

                      {safeAddr ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => downloadRdpFile(safeAddr, hostDisplayName)}
                            className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>RDP (.rdp)</span>
                          </button>
                          <a
                            href={`vnc://${safeAddr}`}
                            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>VNC</span>
                          </a>
                          <a
                            href={`rustdesk://${safeAddr}`}
                            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>RustDesk</span>
                          </a>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          SmartShell не передал IP или DNS-имя этого ПК.
                        </div>
                      )}
                    </div>

                    {/* Hardware Specs (real agent-verified components prioritized over SmartShell strings) */}
                    {(() => {
                      const mergedHw = getMergedHardwareMetrics(liveHost);
                      const verified = mergedHw.hardware;
                      const cleanInfo = (val?: string | null) => {
                        if (!val) return null;
                        const s = val.trim();
                        if (!s || /^(unknown|n\/a|none|null|undefined|0|-|—)$/i.test(s)) return null;
                        return s;
                      };
                      const cpuLabel = verified?.cpuName
                        ? `${verified.cpuName}${
                            verified.cpuCores
                              ? ` (${verified.cpuCores} ядер${
                                  verified.cpuThreads ? ` / ${verified.cpuThreads} потоков` : ''
                                })`
                              : ''
                          }`
                        : cleanInfo(liveHost.info?.processor);
                      const gpuLabel = verified?.gpuName
                        ? `${verified.gpuName}${verified.gpuVramGb ? ` · ${verified.gpuVramGb} ГБ` : ''}`
                        : mergedHw.gpuModel || cleanInfo(liveHost.info?.video);
                      const ramLabel = verified?.ramTotalGb
                        ? `${verified.ramTotalGb} ГБ${verified.ramDetail ? ` (${verified.ramDetail})` : ''}`
                        : cleanInfo(liveHost.info?.ram);
                      const storageItems =
                        verified?.storage && verified.storage.length > 0
                          ? verified.storage
                          : cleanInfo(liveHost.info?.disc)
                            ? [cleanInfo(liveHost.info?.disc)!]
                            : [];
                      const verifiedDate = verified?.verifiedAt
                        ? new Date(verified.verifiedAt).toLocaleString('ru-RU', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : null;

                      return (
                        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                              <Cpu className="w-3.5 h-3.5 text-blue-500" />
                              <span>Конфигурация ПК</span>
                            </div>
                            <span
                              className={`text-[11px] font-mono ${
                                verified
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {verified
                                ? `Проверено агентом${verifiedDate ? ` · ${verifiedDate}` : ''}`
                                : 'Данные SmartShell (для точных — нужен агент)'}
                            </span>
                          </div>

                          <div className="space-y-1.5 text-[11px]">
                            <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                              <span className="text-slate-500 dark:text-slate-400 shrink-0">Процессор (CPU)</span>
                              <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-words">
                                {cpuLabel || '—'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                              <span className="text-slate-500 dark:text-slate-400 shrink-0">Видеокарта (GPU)</span>
                              <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-words">
                                {gpuLabel || '—'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                              <span className="text-slate-500 dark:text-slate-400 shrink-0">Оперативная память</span>
                              <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-words">
                                {ramLabel || '—'}
                              </span>
                            </div>
                            {verified?.motherboard && (
                              <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                                <span className="text-slate-500 dark:text-slate-400 shrink-0">Материнская плата</span>
                                <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-words">
                                  {verified.motherboard}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                              <span className="text-slate-500 dark:text-slate-400 shrink-0 flex items-center gap-1">
                                <HardDrive className="w-3 h-3 shrink-0" />
                                <span>Накопители</span>
                              </span>
                              <div className="text-slate-900 dark:text-slate-100 font-medium text-right space-y-0.5">
                                {storageItems.length > 0 ? (
                                  storageItems.map((diskLine, idx) => (
                                    <div key={idx} className="break-words">{diskLine}</div>
                                  ))
                                ) : (
                                  <span>—</span>
                                )}
                              </div>
                            </div>
                            {(verified?.osName || verified?.resolution) && (
                              <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800/70">
                                <span className="text-slate-500 dark:text-slate-400 shrink-0">ОС / Экран</span>
                                <span className="text-slate-900 dark:text-slate-100 text-right break-words">
                                  {[verified?.osName, verified?.resolution].filter(Boolean).join(' · ')}
                                </span>
                              </div>
                            )}
                            <div className="grid grid-cols-2 gap-2 pt-1 text-slate-500 dark:text-slate-400">
                              <div>Shell: {cleanInfo(liveHost.info?.shell_version) || '—'}</div>
                              <div className="text-right font-mono truncate">
                                {liveHost.dns_name || liveHost.ip_addr || '—'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Per-Host Live Events */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Последние события этой станции
                      </div>
                      {hostEvents.length === 0 ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Недавних событий по этому ПК не найдено.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto text-xs">
                          {hostEvents.map((ev, idx) => (
                            <div
                              key={`${ev.id ?? ev.timestamp ?? ev.type ?? 'ev'}-${idx}`}
                              className="py-2 flex items-start justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <div className="text-slate-800 dark:text-slate-200">
                                  {ev.description || ev.type || 'Событие'}
                                </div>
                                {ev.initiator && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {ev.initiator.nickname || ev.initiator.login}
                                  </div>
                                )}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                {ev.timestamp || ev.created_at || ''}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {drawerTab === 'control' && (
                  <div className="space-y-4">
                    {/* Access, Service & Power */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Оболочка и питание
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {selectedHost.shell_mode || 'NORMAL'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() =>
                            void handleHostRemoteCommand(
                              'ALLOW_ADMIN_MODE',
                              'Включён высокий доступ (режим администратора)'
                            )
                          }
                          className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Высокий доступ</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() =>
                            void handleHostRemoteCommand(
                              'DISABLE_SHELL',
                              'Выполнено отключение оболочки (выход на рабочий стол)'
                            )
                          }
                          className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-900 dark:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                        >
                          <MonitorOff className="w-3.5 h-3.5" />
                          <span>Рабочий стол</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => void handleToggleServiceMode()}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-2"
                      >
                        <Wrench className="w-3.5 h-3.5 text-amber-500" />
                        <span>
                          {selectedHost.in_service ? 'Вывести из обслуживания' : 'Перевести в обслуживание'}
                        </span>
                      </button>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostRemoteCommand('WAKE', 'Отправлен Wake-on-LAN сигнал включения')}
                          className="h-9 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>Включить ПК</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostRemoteCommand('SHUTDOWN', 'Отправлена команда выключения')}
                          className="h-9 px-3 rounded-lg border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>Выключить ПК</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostRemoteCommand('REBOOT', 'Отправлена перезагрузка')}
                          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Перезагрузить</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostRemoteCommand('LOGOFF', 'Завершён сеанс Windows')}
                          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Выход Windows</span>
                        </button>
                      </div>
                    </div>

                    {/* Message, Penalties & RUN */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                        <MessageSquare className="w-3.5 h-3.5 text-blue-500" />
                        <span>Сообщение, штраф и запуск команды</span>
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={remoteMessageText}
                          onChange={(e) => setRemoteMessageText(e.target.value)}
                          placeholder="Текст уведомления игроку..."
                          className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                        />
                        <button
                          type="button"
                          disabled={actionLoading || !remoteMessageText.trim()}
                          onClick={() =>
                            void handleHostRemoteCommand(
                              'SHOW_MESSAGE',
                              'Сообщение показано на экране',
                              remoteMessageText
                            )
                          }
                          className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Отправить</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostPenalty(5)}
                          className="h-8 px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Блок 5 сек</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleHostPenalty(30)}
                          className="h-8 px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Блок 30 сек</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleUnlockInput()}
                          className="h-8 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <LockOpen className="w-3 h-3" />
                          <span>Разблок. ввод</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleMonitorOff(5)}
                          className="h-8 px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <MonitorOff className="w-3 h-3" />
                          <span>Монитор 5 сек</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() =>
                            void handleHostRemoteCommand('SEND_LOGS', 'Запрошена отправка логов SmartShell')
                          }
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                        >
                          Отправить логи ПК
                        </button>
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                          <Terminal className="w-3.5 h-3.5" />
                          <span>Запуск шаблона / команды (RUN)</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {templates.length > 0 && (
                            <select
                              value={remoteRunParam}
                              onChange={(e) => setRemoteRunParam(e.target.value)}
                              className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                            >
                              <option value="">Выберите шаблон...</option>
                              {templates.map((tpl) => (
                                <option key={tpl.id} value={String(tpl.id)}>
                                  {tpl.title}
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            type="text"
                            value={remoteRunParam}
                            onChange={(e) => setRemoteRunParam(e.target.value)}
                            placeholder="ID шаблона или путь..."
                            className="flex-1 min-w-[140px] h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={actionLoading || !remoteRunParam.trim()}
                            onClick={() =>
                              void handleHostRemoteCommand(
                                'RUN',
                                'Команда RUN поставлена в очередь',
                                remoteRunParam
                              )
                            }
                            className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
                          >
                            Выполнить
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Host Note (single place to create PC notes) */}
                    <form
                      onSubmit={handleSaveNote}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <StickyNote className="w-3.5 h-3.5 text-amber-500" />
                          <span>Заметка по ПК для сменщиков</span>
                        </span>
                        <select
                          value={noteSeverity}
                          onChange={(e) => setNoteSeverity(e.target.value as typeof noteSeverity)}
                          className="h-7 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-[11px]"
                        >
                          <option value="info">Инфо</option>
                          <option value="warning">Внимание</option>
                          <option value="urgent">Срочно</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={noteText}
                          onChange={(e) => setNoteText(e.target.value)}
                          placeholder="Например: левый наушник тише..."
                          className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                        />
                        <button
                          type="submit"
                          className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-medium whitespace-nowrap"
                        >
                          Сохранить
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {drawerTab === 'session' && (
                  <div className="space-y-4">
                    {/* Active session block */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Текущая сессия
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {liveHost.locked ? 'Экран заблокирован' : 'Экран открыт'}
                        </span>
                      </div>

                      {activeSession ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">Игрок</div>
                              <div className="font-medium text-slate-900 dark:text-white truncate">
                                {selectedHost.user?.nickname || selectedHost.user?.login || `Сессия #${activeSession.id}`}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">Время (мин)</div>
                              <div className="font-mono tabular-nums text-slate-900 dark:text-white">
                                {Math.round((activeSession.elapsed ?? 0) / 60)} / {activeSession.time_left != null ? `ост. ${Math.round(activeSession.time_left / 60)}` : 'постоплата'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">Сумма</div>
                              <div className="font-mono tabular-nums text-slate-900 dark:text-white">
                                {activeSession.total_cost ?? 0} ₽
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => void handleAddSessionMinutes(5)}
                              className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Clock className="w-3 h-3" />
                              <span>+5 минут</span>
                            </button>
                            {activeSession.id && (
                              <button
                                type="button"
                                disabled={actionLoading}
                                onClick={() => void handleStopActiveSession(activeSession.id!)}
                                className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Square className="w-3 h-3" />
                                <span>Завершить</span>
                              </button>
                            )}

                            {activeSession.id && otherOnlineHosts.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                                <select
                                  value={moveTargetHostId}
                                  onChange={(e) => setMoveTargetHostId(e.target.value)}
                                  className="flex-1 h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                                >
                                  <option value="">Пересадить на ПК...</option>
                                  {otherOnlineHosts.map((oh) => (
                                    <option key={oh.id} value={String(oh.id)}>
                                      {oh.alias || `ПК #${oh.position ?? oh.id}`}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={actionLoading || !moveTargetHostId}
                                  onClick={() => void handleMoveActiveSession(activeSession.id!)}
                                  className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                  <span>Пересадить</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Активной игровой сессии сейчас нет.
                        </div>
                      )}
                    </div>

                    {/* Start Session */}
                    <form
                      onSubmit={handleStartSession}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Запустить новую сессию
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={userIdInput}
                        onChange={(e) => setUserIdInput(e.target.value)}
                        placeholder="ID клиента (user_id), напр. 1478729"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
                      />
                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={postPaid}
                          onChange={(e) => setPostPaid(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600"
                        />
                        <span>Режим постоплаты (post_paid)</span>
                      </label>
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="w-full h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center justify-center gap-2"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{actionLoading ? 'Запуск...' : 'Запустить сессию'}</span>
                      </button>
                    </form>

                    {/* Quick Booking */}
                    <form
                      onSubmit={handleBookHost}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Быстрая бронь этого ПК
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={bookingClientId}
                        onChange={(e) => setBookingClientId(e.target.value)}
                        placeholder="ID клиента"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          value={bookingFrom}
                          onChange={(e) => setBookingFrom(e.target.value)}
                          placeholder="ГГГГ-ММ-ДД ЧЧ:ММ:СС"
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
                        />
                        <input
                          type="text"
                          required
                          value={bookingTo}
                          onChange={(e) => setBookingTo(e.target.value)}
                          placeholder="ГГГГ-ММ-ДД ЧЧ:ММ:СС"
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="w-full h-9 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-2"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        <span>{actionLoading ? 'Создание...' : 'Забронировать ПК'}</span>
                      </button>
                    </form>
                  </div>
                )}

                {drawerTab === 'rules' && (() => {
                  const rule = getHostRule(liveHost.id);
                  return (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              Профиль правил на {hostDisplayName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {rule.lastAppliedAt
                                ? `Последнее уведомление: ${rule.lastAppliedAt}`
                                : 'Уведомления ещё не отправлялись'}
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={rule.rulesEnabled}
                            onClick={() =>
                              onUpdateHostRule?.(liveHost.id, {rulesEnabled: !rule.rulesEnabled})
                            }
                            className={`w-11 h-6 rounded-full relative transition-colors shrink-0 ${
                              rule.rulesEnabled
                                ? 'bg-blue-600'
                                : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                                rule.rulesEnabled ? 'left-5' : 'left-0.5'
                              }`}
                            />
                          </button>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                          {[
                            {
                              key: 'blockInstallers' as const,
                              title: 'Запретить установку новых приложений',
                            },
                            {
                              key: 'blockDownloads' as const,
                              title: 'Запретить загрузку файлов из браузеров',
                            },
                            {
                              key: 'autoAllowMic' as const,
                              title: 'Авторазрешение микрофона и браузеров',
                            },
                            {
                              key: 'profanityMonitor' as const,
                              title: 'Контроль нецензурной лексики',
                            },
                          ].map((item) => (
                            <label
                              key={item.key}
                              className="py-2.5 flex items-center justify-between gap-3 cursor-pointer"
                            >
                              <span className="text-slate-700 dark:text-slate-200">{item.title}</span>
                              <input
                                type="checkbox"
                                checked={rule[item.key]}
                                onChange={(e) =>
                                  onUpdateHostRule?.(liveHost.id, {[item.key]: e.target.checked})
                                }
                                className="w-4 h-4 rounded border-slate-300 text-blue-600"
                              />
                            </label>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleNotifyRuleHost(liveHost)}
                          className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap"
                        >
                          {actionLoading ? 'Отправка...' : 'Уведомить о профиле'}
                        </button>
                        {onOpenPermissionsLauncher && (
                          <button
                            type="button"
                            onClick={() => onOpenPermissionsLauncher(hostDisplayName)}
                            className="h-9 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Политики Windows и лексика</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Всё управление станцией, живой экран, сессии, правила и заметки объединены здесь.
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
