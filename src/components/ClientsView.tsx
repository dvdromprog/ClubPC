import React, {useState} from 'react';
import {Search, UserCheck, Wallet} from 'lucide-react';
import {fetchUserByUuid, setClientDeposit} from '../lib/smartshellApi';
import type {AuthSession, ClientRecord} from '../types/smartshell';

interface ClientsViewProps {
  session: AuthSession;
}

export const ClientsView: React.FC<ClientsViewProps> = ({session}) => {
  const [uuidInput, setUuidInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeClient, setActiveClient] = useState<ClientRecord | null>(null);
  const [recentClients, setRecentClients] = useState<ClientRecord[]>([]);

  const [depositInput, setDepositInput] = useState('');
  const [depositLoading, setDepositLoading] = useState(false);
  const [depositMessage, setDepositMessage] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uuidInput.trim()) return;
    setLoading(true);
    setError(null);
    setDepositMessage(null);
    try {
      const user = await fetchUserByUuid(session.accessToken, session.endpointKey, uuidInput);
      if (!user) {
        setError('Клиент с таким UUID не найден.');
        setActiveClient(null);
      } else {
        setActiveClient(user);
        setDepositInput(user.deposit !== null && user.deposit !== undefined ? String(user.deposit) : '');
        setRecentClients((prev) => {
          const filtered = prev.filter((item) => item.id !== user.id);
          return [user, ...filtered].slice(0, 8);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка поиска клиента.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClient?.uuid) {
      setDepositMessage({type: 'err', text: 'У выбранного профиля отсутствует UUID.'});
      return;
    }
    const parsedVal = Number(depositInput);
    if (!Number.isFinite(parsedVal) || parsedVal < 0) {
      setDepositMessage({type: 'err', text: 'Введите корректную неотрицательную сумму депозита.'});
      return;
    }

    setDepositLoading(true);
    setDepositMessage(null);
    try {
      await setClientDeposit({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        clientUuid: activeClient.uuid,
        value: parsedVal,
      });
      const updated = {...activeClient, deposit: parsedVal};
      setActiveClient(updated);
      setRecentClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setDepositMessage({
        type: 'ok',
        text: `Депозит клиента ${updated.nickname || updated.login || `#${updated.id}`} обновлён до ${parsedVal}.`,
      });
    } catch (err) {
      setDepositMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось изменить депозит.',
      });
    } finally {
      setDepositLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 space-y-6">
        <form
          onSubmit={handleSearch}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Поиск клиента по UUID
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Запрашивает актуальный профиль игрока напрямую из SmartShell (`user(uuid)`).
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={uuidInput}
                onChange={(e) => setUuidInput(e.target.value)}
                placeholder="Например, 1d2f3616-8c65-4bb1-9b9b-04a84b4d19f5"
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap shrink-0"
            >
              {loading ? 'Поиск...' : 'Найти клиента'}
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </form>

        {activeClient ? (
          <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-6">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h4 className="text-lg font-semibold text-slate-900 dark:text-white">
                  {activeClient.nickname || activeClient.login || `Клиент #${activeClient.id}`}
                </h4>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span>ID {activeClient.id}</span>
                  {activeClient.group?.title && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">{activeClient.group.title}</span>
                    </>
                  )}
                  {activeClient.phone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{activeClient.phone}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500 dark:text-slate-400">Текущий депозит</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {activeClient.deposit ?? 0}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Имя и фамилия</span>
                <span className="text-slate-900 dark:text-white font-medium mt-0.5 block">
                  {[activeClient.first_name, activeClient.last_name].filter(Boolean).join(' ') || 'Не указано'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">UUID профиля</span>
                <span className="text-slate-900 dark:text-white font-mono mt-0.5 block truncate">
                  {activeClient.uuid || '—'}
                </span>
              </div>
            </div>

            <form
              onSubmit={handleUpdateDeposit}
              className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
            >
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Установить новое значение депозита (setDeposit)
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={depositInput}
                  onChange={(e) => setDepositInput(e.target.value)}
                  className="flex-1 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
                />
                <button
                  type="submit"
                  disabled={depositLoading}
                  className="h-10 px-4 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Wallet className="w-4 h-4" />
                  <span>{depositLoading ? 'Обновление...' : 'Сохранить депозит'}</span>
                </button>
              </div>
              {depositMessage && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    depositMessage.type === 'ok'
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  {depositMessage.text}
                </div>
              )}
            </form>
          </div>
        ) : (
          <div className="p-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-2">
            <UserCheck className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-900 dark:text-white">
              Профиль не выбран
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Введите UUID клиента выше, чтобы посмотреть его группу, контакты и скорректировать депозит.
            </p>
          </div>
        )}
      </div>

      <aside className="lg:col-span-5">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Просмотренные за смену
          </h3>
          {recentClients.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Здесь появятся найденные вами клиенты для быстрого возврата к их профилю.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentClients.map((client) => (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => {
                    setActiveClient(client);
                    setDepositInput(client.deposit !== null && client.deposit !== undefined ? String(client.deposit) : '');
                    setDepositMessage(null);
                  }}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {client.nickname || client.login || `Клиент #${client.id}`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                      ID {client.id}
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {client.deposit ?? 0}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
