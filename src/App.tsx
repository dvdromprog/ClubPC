import React, {useCallback, useEffect, useState} from 'react';
import {
  Calendar,
  ClipboardCheck,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Package,
  QrCode,
  RefreshCw,
  Shield,
  Sun,
  Terminal,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {BookingsView} from './components/BookingsView';
import {CatalogView} from './components/CatalogView';
import {ClientsView} from './components/ClientsView';
import {GraphQLConsoleView} from './components/GraphQLConsoleView';
import {HallView} from './components/HallView';
import {LoginScreen} from './components/LoginScreen';
import {PoliciesView} from './components/PoliciesView';
import {PWAInstallButton} from './components/PWAInstallButton';
import {SberQrPaymentView} from './components/SberQrPaymentView';
import {ShiftOpsView} from './components/ShiftOpsView';
import {UnifiedAgentButton} from './components/UnifiedAgentButton';
import {
  claimHandoffSession,
  fetchBookings,
  fetchClientBookings,
  fetchClientMe,
  fetchGoods,
  fetchHostCommandTemplates,
  fetchHostGroups,
  fetchHostsOverview,
  fetchServices,
} from './lib/smartshellApi';
import type {
  ActiveTab,
  AuthSession,
  BookingRecord,
  ClientRecord,
  GoodItem,
  HostCommandTemplate,
  HostGroup,
  HostNote,
  HostOverview,
  HostRuleProfile,
  ServiceItem,
  ShiftChecklistItem,
} from './types/smartshell';

export const DEFAULT_HOST_RULE_PROFILE: HostRuleProfile = {
  rulesEnabled: true,
  blockInstallers: true,
  blockDownloads: true,
  autoAllowMic: true,
  profanityMonitor: true,
};

const INITIAL_CHECKLIST: ShiftChecklistItem[] = [
  {id: 'cash', category: 'Касса', title: 'Сверить остаток наличных в кассе и терминал эквайринга', done: false},
  {id: 'hosts', category: 'Зал', title: 'Проверить статус всех ПК, гарнитур, мышей и ковриков', done: false},
  {id: 'vip', category: 'Зал', title: 'Осмотреть VIP-комнаты и протереть столы / мониторы', done: false},
  {id: 'bar', category: 'Бар', title: 'Пополнить холодильник и сверить остатки напитков со SmartShell', done: false},
  {id: 'bookings', category: 'Зал', title: 'Проверить ближайшие бронирования на следующие 4 часа', done: false},
  {id: 'clean', category: 'Оборудование', title: 'Перезагрузить зависшие станции или перевести проблемные в сервис', done: false},
];

const TAB_TITLES: Record<ActiveTab, string> = {
  hall: 'Зал и ПК',
  bookings: 'Бронирования',
  clients: 'Клиенты и баланс',
  catalog: 'Бар и тарифы',
  payments: 'Оплата QR Сбер',
  policies: 'Политики Windows и лексика',
  shift: 'Операции смены',
  console: 'GraphQL консоль',
};

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [offlineToolsMode, setOfflineToolsMode] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('hall');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [launchIntent, setLaunchIntent] = useState<{
    tab?: ActiveTab;
    subTab?: 'restrictions' | 'remote';
  }>({});

  // Live club data states (staff / org)
  const [hosts, setHosts] = useState<HostOverview[]>([]);
  const [groups, setGroups] = useState<HostGroup[]>([]);
  const [commandTemplates, setCommandTemplates] = useState<HostCommandTemplate[]>([]);
  const [hostsLoading, setHostsLoading] = useState(false);
  const [hostsError, setHostsError] = useState<string | null>(null);
  const [hostsLoaded, setHostsLoaded] = useState(false);

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [bookingsLoaded, setBookingsLoaded] = useState(false);

  const [goods, setGoods] = useState<GoodItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogLoaded, setCatalogLoaded] = useState(false);

  // Client/player profile state (when accountMode === 'client')
  const [clientProfile, setClientProfile] = useState<ClientRecord | null>(null);
  const [clientLoading, setClientLoading] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [clientProfileError, setClientProfileError] = useState<string | null>(null);

  // Shift companion states
  const [checklist, setChecklist] = useState<ShiftChecklistItem[]>(INITIAL_CHECKLIST);
  const [hostNotes, setHostNotes] = useState<HostNote[]>([]);
  const [hostRuleProfiles, setHostRuleProfiles] = useState<Record<number, HostRuleProfile>>({});

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const loadHallData = useCallback(async (activeSession: AuthSession) => {
    setHostsLoading(true);
    setHostsError(null);
    try {
      const [hostsList, groupList, tplList] = await Promise.all([
        fetchHostsOverview(activeSession.accessToken, activeSession.endpointKey),
        fetchHostGroups(activeSession.accessToken, activeSession.endpointKey),
        fetchHostCommandTemplates(activeSession.accessToken, activeSession.endpointKey),
      ]);
      setHosts(hostsList);
      setGroups(groupList);
      setCommandTemplates(tplList);
    } catch (err) {
      setHostsError(err instanceof Error ? err.message : 'Не удалось загрузить станции зала.');
    } finally {
      setHostsLoading(false);
      setHostsLoaded(true);
    }
  }, []);

  const loadBookingsData = useCallback(async (activeSession: AuthSession) => {
    setBookingsLoading(true);
    setBookingsError(null);
    try {
      const list =
        activeSession.accountMode === 'client'
          ? await fetchClientBookings(activeSession.accessToken, activeSession.endpointKey)
          : await fetchBookings(activeSession.accessToken, activeSession.endpointKey);
      setBookings(list);
    } catch (err) {
      setBookingsError(err instanceof Error ? err.message : 'Не удалось загрузить бронирования.');
    } finally {
      setBookingsLoading(false);
      setBookingsLoaded(true);
    }
  }, []);

  const loadCatalogData = useCallback(async (activeSession: AuthSession) => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [goodsRes, servicesRes] = await Promise.all([
        fetchGoods(activeSession.accessToken, activeSession.endpointKey),
        fetchServices(activeSession.accessToken, activeSession.endpointKey),
      ]);
      setGoods(goodsRes);
      setServices(servicesRes);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Не удалось загрузить товары и тарифы.');
    } finally {
      setCatalogLoading(false);
      setCatalogLoaded(true);
    }
  }, []);

  const loadClientProfileData = useCallback(async (activeSession: AuthSession) => {
    setClientLoading(true);
    setClientError(null);
    setClientProfileError(null);
    const [profileResult, bookingsResult] = await Promise.allSettled([
      fetchClientMe(activeSession.accessToken, activeSession.endpointKey),
      fetchClientBookings(activeSession.accessToken, activeSession.endpointKey),
    ]);

    const errors: string[] = [];
    if (profileResult.status === 'fulfilled') {
      setClientProfile(profileResult.value);
    } else {
      const message =
        profileResult.reason instanceof Error
          ? profileResult.reason.message
          : 'Не удалось загрузить профиль игрока.';
      errors.push(message);
      setClientProfileError(message);
    }

    if (bookingsResult.status === 'fulfilled') {
      setBookings(bookingsResult.value);
    } else {
      errors.push(
        bookingsResult.reason instanceof Error
          ? bookingsResult.reason.message
          : 'Не удалось загрузить бронирования игрока.'
      );
    }

    setClientError(errors.length > 0 ? errors.join(' ') : null);
    setClientLoading(false);
  }, []);

  const handleLoginSuccess = (newSession: AuthSession) => {
    setSession(newSession);
    setOfflineToolsMode(false);
    setHandoffError(null);
    if (newSession.accountMode === 'client') {
      setActiveTab('clients');
      void loadClientProfileData(newSession);
    } else {
      const targetTab = launchIntent.tab && launchIntent.tab !== 'clients' ? launchIntent.tab : 'hall';
      setActiveTab(targetTab);
      void loadHallData(newSession);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get('tab');
    const validTabs: ActiveTab[] = ['hall', 'bookings', 'clients', 'catalog', 'payments', 'policies', 'shift', 'console'];
    const parsedTab = rawTab && validTabs.includes(rawTab as ActiveTab) ? (rawTab as ActiveTab) : undefined;

    const rawSub = params.get('subtab');
    const parsedSub =
      rawSub === 'restrictions' || rawSub === 'remote'
        ? rawSub
        : undefined;

    if (parsedTab || parsedSub) {
      setLaunchIntent({
        tab: parsedTab,
        subTab: parsedSub,
      });
      if (parsedTab) {
        setActiveTab(parsedTab);
      }
    }

    const hashStr = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashStr);
    const handoffCode = hashParams.get('handoff');
    if (!handoffCode) return;

    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    let cancelled = false;
    setHandoffLoading(true);
    setHandoffError(null);

    void claimHandoffSession(handoffCode)
      .then((claimed) => {
        if (cancelled) return;
        setSession(claimed);
        setOfflineToolsMode(false);
        if (claimed.accountMode === 'client') {
          setActiveTab('clients');
          void loadClientProfileData(claimed);
        } else {
          setActiveTab(parsedTab ?? 'policies');
          void loadHallData(claimed);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHandoffError(
          err instanceof Error ? err.message : 'Не удалось выполнить автоматический вход.'
        );
      })
      .finally(() => {
        if (!cancelled) setHandoffLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loadClientProfileData, loadHallData]);

  useEffect(() => {
    if (!session || session.accountMode === 'client') return;
    if (activeTab === 'hall' && !hostsLoaded && !hostsLoading && !hostsError) {
      void loadHallData(session);
    } else if (activeTab === 'bookings' && !bookingsLoaded && !bookingsLoading && !bookingsError) {
      void loadBookingsData(session);
    } else if (
      (activeTab === 'catalog' || activeTab === 'payments') &&
      !catalogLoaded &&
      !catalogLoading &&
      !catalogError
    ) {
      void loadCatalogData(session);
    }
  }, [
    session,
    activeTab,
    hosts.length,
    hostsLoaded,
    hostsLoading,
    hostsError,
    bookings.length,
    bookingsLoaded,
    bookingsLoading,
    bookingsError,
    goods.length,
    services.length,
    catalogLoaded,
    catalogLoading,
    catalogError,
    loadHallData,
    loadBookingsData,
    loadCatalogData,
  ]);

  const handleRefreshActive = () => {
    if (!session) return;
    if (session.accountMode === 'client') {
      void loadClientProfileData(session);
      return;
    }
    if (activeTab === 'hall') void loadHallData(session);
    if (activeTab === 'bookings') void loadBookingsData(session);
    if (activeTab === 'catalog') void loadCatalogData(session);
  };

  const handleLogout = () => {
    setSession(null);
    setOfflineToolsMode(false);
    setHosts([]);
    setGroups([]);
    setCommandTemplates([]);
    setBookings([]);
    setGoods([]);
    setServices([]);
    setClientProfile(null);
    setHostsLoaded(false);
    setBookingsLoaded(false);
    setCatalogLoaded(false);
    setHostsError(null);
    setBookingsError(null);
    setCatalogError(null);
    setClientError(null);
    setClientProfileError(null);
  };

  const handleToggleChecklist = (id: string) => {
    const timeStr = new Date().toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
    setChecklist((prev) =>
      prev.map((item) =>
        item.id === id
          ? {...item, done: !item.done, checkedAt: !item.done ? timeStr : undefined}
          : item
      )
    );
  };

  const handleAddChecklistItem = (title: string, category: string) => {
    setChecklist((prev) => [
      ...prev,
      {id: `custom-${Date.now()}`, category, title, done: false},
    ]);
  };

  const handleResetChecklist = () => {
    setChecklist((prev) => prev.map((item) => ({...item, done: false, checkedAt: undefined})));
  };

  const handleAddHostNote = (
    hostId: number,
    hostLabel: string,
    note: string,
    severity: 'info' | 'warning' | 'urgent'
  ) => {
    const timeStr = new Date().toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
    setHostNotes((prev) => [{hostId, hostLabel, note, severity, updatedAt: timeStr}, ...prev]);
  };

  const handleDeleteHostNote = (index: number) => {
    setHostNotes((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateHostRuleProfile = useCallback(
    (hostId: number, patch: Partial<HostRuleProfile>) => {
      setHostRuleProfiles((prev) => {
        const current = prev[hostId] ?? DEFAULT_HOST_RULE_PROFILE;
        return {
          ...prev,
          [hostId]: {...current, ...patch},
        };
      });
    },
    []
  );

  const handleBulkUpdateHostRuleProfiles = useCallback(
    (hostIds: number[], patch: Partial<HostRuleProfile>) => {
      setHostRuleProfiles((prev) => {
        const next = {...prev};
        for (const id of hostIds) {
          const current = next[id] ?? DEFAULT_HOST_RULE_PROFILE;
          next[id] = {...current, ...patch};
        }
        return next;
      });
    },
    []
  );

  if (!session && !offlineToolsMode) {
    if (handoffLoading) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
          <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] max-w-sm w-full text-center space-y-2">
            <RefreshCw className="w-6 h-6 text-blue-600 animate-spin mx-auto" />
            <div className="text-sm font-semibold">Выполняется автоматический вход...</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Активируем сессию SmartShell и подготавливаем разрешения браузера.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div>
        {handoffError && (
          <div className="bg-red-600 text-white text-xs text-center py-2 px-4">
            {handoffError}
          </div>
        )}
        <LoginScreen
          onSuccess={handleLoginSuccess}
          onOpenOfflineTools={() => {
            setOfflineToolsMode(true);
            setActiveTab(launchIntent.tab === 'policies' ? 'policies' : 'shift');
          }}
          isDark={isDark}
          onToggleTheme={() => setIsDark((prev) => !prev)}
        />
      </div>
    );
  }

  const isClientAccount = session?.accountMode === 'client';

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{className?: string}>;
    requiresAuth: boolean;
    hiddenForClient?: boolean;
  }> = [
    {id: 'hall', label: 'Зал и ПК', icon: Monitor, requiresAuth: true, hiddenForClient: true},
    {id: 'payments', label: 'Оплата QR Сбер', icon: QrCode, requiresAuth: true, hiddenForClient: true},
    {id: 'bookings', label: isClientAccount ? 'Мои брони' : 'Бронирования', icon: Calendar, requiresAuth: true},
    {id: 'clients', label: isClientAccount ? 'Мой профиль' : 'Клиенты и баланс', icon: Users, requiresAuth: true},
    {id: 'catalog', label: 'Бар и тарифы', icon: Package, requiresAuth: true, hiddenForClient: true},
    {id: 'policies', label: 'Политики и лексика', icon: Shield, requiresAuth: false, hiddenForClient: true},
    {id: 'shift', label: 'Операции смены', icon: ClipboardCheck, requiresAuth: false},
    {id: 'console', label: 'GraphQL консоль', icon: Terminal, requiresAuth: true},
  ];

  const renderSidebarContent = () => (
    <div className="flex flex-col justify-between h-full p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-blue-600 dark:text-blue-500 shrink-0"
            >
              <rect x="2" y="3" width="20" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
              <path d="M8 21h8M12 17v4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              <path d="M7.5 10l2.5-2.5L12.5 10l4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              ShellDeck
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Закрыть меню"
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="space-y-1" aria-label="Разделы компаньона">
          {navItems
            .filter((item) => !(isClientAccount && item.hiddenForClient))
            .map((item) => {
              const Icon = item.icon;
              const disabled = item.requiresAuth && !session;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-lg text-xs font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white'
                      : disabled
                        ? 'text-slate-400 dark:text-slate-600 cursor-not-allowed'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
        </nav>
      </div>

      <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
        {session ? (
          <div className="px-2 space-y-1">
            <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
              {session.loginName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {session.accountMode === 'client'
                ? 'Игрок'
                : session.accountMode === 'organization'
                  ? 'Организация'
                  : 'Администратор'}
              {session.companyId ? ` · #${session.companyId}` : ''}
            </div>
          </div>
        ) : (
          <div className="px-2 text-xs text-slate-500 dark:text-slate-400">
            Автономный режим инструментов смены
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? 'Светлая' : 'Тёмная'}</span>
          </button>

          {session ? (
            <button
              type="button"
              onClick={handleLogout}
              title="Выйти из аккаунта"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 dark:hover:text-red-400 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Выход</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setOfflineToolsMode(false)}
              className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Войти</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const showRefreshAction =
    Boolean(session) &&
    (isClientAccount ||
      activeTab === 'hall' ||
      activeTab === 'bookings' ||
      activeTab === 'catalog');

  const isRefreshing =
    clientLoading ||
    (activeTab === 'hall' && hostsLoading) ||
    (activeTab === 'bookings' && bookingsLoading) ||
    (activeTab === 'catalog' && catalogLoading);

  const headerTabTitle =
    isClientAccount && activeTab === 'clients'
      ? 'Мой профиль'
      : isClientAccount && activeTab === 'bookings'
        ? 'Мои брони'
        : TAB_TITLES[activeTab];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1521]">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-black/50 flex">
          <aside className="w-72 max-w-[85vw] bg-white dark:bg-[#0F1521] h-full border-r border-slate-200 dark:border-slate-800">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0F1521]/90 backdrop-blur flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Открыть навигацию"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 dark:text-slate-400">ShellDeck</span>
              <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-white truncate">
                {headerTabTitle}
              </h1>
            </div>
          </div>

          <div className="shrink-0 flex items-center gap-2.5">
            <UnifiedAgentButton
              session={session}
              hosts={hosts}
              hostRuleProfiles={hostRuleProfiles}
            />
            <PWAInstallButton />
            {showRefreshAction ? (
              <button
                type="button"
                onClick={handleRefreshActive}
                disabled={isRefreshing}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Обновление...' : 'Обновить данные'}</span>
              </button>
            ) : !session ? (
              <button
                type="button"
                onClick={() => setOfflineToolsMode(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-2 whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Подключить SmartShell</span>
              </button>
            ) : null}
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'hall' && session && !isClientAccount && (
            <HallView
              session={session}
              hosts={hosts}
              groups={groups}
              templates={commandTemplates}
              loading={hostsLoading}
              error={hostsError}
              hostNotes={hostNotes}
              hostRuleProfiles={hostRuleProfiles}
              onUpdateHostRule={handleUpdateHostRuleProfile}
              onOpenPermissionsLauncher={() => {
                setLaunchIntent({
                  tab: 'policies',
                  subTab: 'restrictions',
                });
                setActiveTab('policies');
              }}
              onRefresh={() => void loadHallData(session)}
              onAddHostNote={handleAddHostNote}
            />
          )}

          {activeTab === 'bookings' && session && (
            <BookingsView
              session={session}
              bookings={bookings}
              hosts={hosts}
              loading={bookingsLoading}
              error={bookingsError}
              onRefresh={() => void loadBookingsData(session)}
            />
          )}

          {activeTab === 'clients' && session && !isClientAccount && (
            <ClientsView session={session} />
          )}

          {activeTab === 'clients' && session && isClientAccount && (
            <div className="space-y-6">
              {clientError && (
                <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                  {clientError}
                </div>
              )}
              {clientProfile ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] md:col-span-2 space-y-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Аккаунт игрока</div>
                    <div className="text-xl font-semibold text-slate-900 dark:text-white">
                      {clientProfile.nickname || clientProfile.login}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      ID {clientProfile.id} · {clientProfile.phone || clientProfile.login}
                    </div>
                  </div>
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Депозит и бонусы</div>
                    <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {clientProfile.deposit ?? 0} ₽
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Бонусы: {clientProfile.bonus ?? 0} · Часов: {clientProfile.total_hours ?? 0}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-2">
                  <UserCheck className="w-8 h-8 text-slate-400 mx-auto" />
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    {clientLoading
                      ? 'Загрузка профиля...'
                      : clientProfileError
                        ? 'Не удалось загрузить профиль игрока.'
                        : 'Профиль игрока не найден.'}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'catalog' && session && !isClientAccount && (
            <CatalogView
              goods={goods}
              services={services}
              loading={catalogLoading}
              error={catalogError}
              onRefresh={() => void loadCatalogData(session)}
            />
          )}

          {activeTab === 'payments' && session && !isClientAccount && (
            <SberQrPaymentView
              session={session}
              goods={goods}
              services={services}
            />
          )}

          {activeTab === 'policies' && !isClientAccount && (
            <PoliciesView
              session={session}
              hosts={hosts}
              templates={commandTemplates}
              hostRuleProfiles={hostRuleProfiles}
              onUpdateHostRule={handleUpdateHostRuleProfile}
              onBulkUpdateHostRules={handleBulkUpdateHostRuleProfiles}
              initialSubTab="restrictions"
              onRefreshHosts={() => {
                if (session) void loadHallData(session);
              }}
            />
          )}

          {activeTab === 'shift' && (
            <ShiftOpsView
              checklist={checklist}
              onToggleChecklist={handleToggleChecklist}
              onAddChecklistItem={handleAddChecklistItem}
              onResetChecklist={handleResetChecklist}
              hostNotes={hostNotes}
              onDeleteHostNote={handleDeleteHostNote}
            />
          )}

          {activeTab === 'console' && session && <GraphQLConsoleView session={session} />}
        </main>
      </div>
    </div>
  );
}
