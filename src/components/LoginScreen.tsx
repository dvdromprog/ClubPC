import React, {useState} from 'react';
import {ArrowRight, ClipboardCheck, Eye, EyeOff, KeyRound, Monitor, ShieldCheck, Terminal} from 'lucide-react';
import {loginSmartShell} from '../lib/smartshellApi';
import type {AccountMode, AuthSession} from '../types/smartshell';
import {PWAInstallButton} from './PWAInstallButton';

interface LoginScreenProps {
  onSuccess: (session: AuthSession) => void;
  onOpenOfflineTools: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onSuccess,
  onOpenOfflineTools,
  isDark,
  onToggleTheme,
}) => {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [accountMode, setAccountMode] = useState<AccountMode>('staff');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await loginSmartShell({
        login,
        password,
        companyId: accountMode === 'staff' ? companyId.trim() || undefined : undefined,
        endpointKey: 'billing',
        accountMode,
      });
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка подключения к SmartShell.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100 flex flex-col">
      <header className="border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-[#0F1521]/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-blue-600 dark:text-blue-500 shrink-0"
            >
              <rect x="2" y="3" width="20" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
              <path d="M8 21h8M12 17v4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              <path d="M7.5 10l2.5-2.5L12.5 10l4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-lg font-bold tracking-tight">ShellDeck</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onToggleTheme}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {isDark ? 'Светлая тема' : 'Тёмная тема'}
            </button>
            <button
              type="button"
              onClick={onOpenOfflineTools}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              Инструменты смены
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
        <section className="lg:col-span-6 flex flex-col justify-between space-y-8">
          <div className="space-y-5">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Веб-компаньон для компьютерных клубов на базе SmartShell
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              Управление залом, бронями и сменой в одном рабочем окне
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Подключайтесь напрямую к вашему аккаунту через официальное GraphQL API SmartShell
              (`billing.smartshell.gg`) без вмешательства в клиентский `.exe`. Управляйте
              станциями, запускайте сессии, пополняйте баланс и ведите смену с любого устройства.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <Monitor className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Живая карта зала
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Статусы ПК по зонам, координатам, запуск клиентских сессий и мгновенное бронирование.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <KeyRound className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Депозиты и клиенты
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Поиск профиля по UUID, просмотр группы и мгновенное обновление депозита игрока.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <ClipboardCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Чек-лист и калькулятор смены
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Приёмка смены с отчётом для мессенджеров, расчёт групповых пакетов и заметки по ПК.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <Terminal className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Встроенная GraphQL-консоль
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Готовые шаблоны запросов и интроспекция схемы для любых кастомных сценариев клуба.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 flex items-center">
          <div className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                Вход в аккаунт SmartShell
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Выберите тип вашего аккаунта SmartShell. Токен хранится только в оперативной памяти вкладки.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Тип аккаунта
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  {[
                    {id: 'staff', label: 'Сотрудник / Админ'},
                    {id: 'organization', label: 'Организация'},
                    {id: 'client', label: 'Игрок'},
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setAccountMode(mode.id as AccountMode);
                        setError(null);
                      }}
                      className={`px-2 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        accountMode === mode.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="ss-login" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {accountMode === 'organization'
                    ? 'Телефон владельца организации'
                    : 'Логин или номер телефона'}
                </label>
                <input
                  id="ss-login"
                  type="text"
                  required
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  placeholder="79991234567"
                  autoComplete="username"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="ss-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Пароль
                </label>
                <div className="relative">
                  <input
                    id="ss-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Введите пароль от SmartShell"
                    autoComplete="current-password"
                    className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {accountMode === 'staff' && (
                <div>
                  <label htmlFor="ss-company" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    ID клуба (company_id, необязательно)
                  </label>
                  <input
                    id="ss-company"
                    type="text"
                    inputMode="numeric"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    placeholder="Например, 4217"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 leading-relaxed"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>{loading ? 'Подключаемся к SmartShell...' : 'Войти и открыть компаньон'}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Запросы идут через защищённый серверный прокси</span>
              </div>
              <button
                type="button"
                onClick={onOpenOfflineTools}
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap text-left sm:text-right"
              >
                Открыть инструменты смены без входа
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
