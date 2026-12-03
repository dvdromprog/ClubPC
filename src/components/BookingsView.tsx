import React, {useMemo, useState} from 'react';
import {Calendar, Plus, RefreshCw, Search} from 'lucide-react';
import {createClubBooking} from '../lib/smartshellApi';
import type {AuthSession, BookingRecord, HostOverview} from '../types/smartshell';

interface BookingsViewProps {
  session: AuthSession;
  bookings: BookingRecord[];
  hosts: HostOverview[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export const BookingsView: React.FC<BookingsViewProps> = ({
  session,
  bookings,
  hosts,
  loading,
  error,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [showForm, setShowForm] = useState(false);

  const [selectedHostId, setSelectedHostId] = useState<string>('');
  const [clientId, setClientId] = useState('');
  const [fromStr, setFromStr] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
  });
  const [toStr, setToStr] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
  });
  const [submitting, setSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const hostAliasMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const h of hosts) {
      map.set(h.id, h.alias || `ПК #${h.position ?? h.id}`);
    }
    return map;
  }, [hosts]);

  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      if (statusFilter !== 'ALL' && (b.status ?? '').toUpperCase() !== statusFilter) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const clientName = (b.client?.nickname || b.client?.login || '').toLowerCase();
        const idStr = String(b.id);
        if (!clientName.includes(q) && !idStr.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, statusFilter, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const hostIdNum = Number(selectedHostId);
    const clientIdNum = Number(clientId);
    if (!Number.isInteger(hostIdNum) || hostIdNum <= 0) {
      setFormFeedback({type: 'err', text: 'Выберите или введите числовой ID станции.'});
      return;
    }
    if (!Number.isInteger(clientIdNum) || clientIdNum <= 0) {
      setFormFeedback({type: 'err', text: 'Укажите числовой ID клиента.'});
      return;
    }

    setSubmitting(true);
    setFormFeedback(null);
    try {
      const created = await createClubBooking({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hosts: [hostIdNum],
        client: clientIdNum,
        from: fromStr.trim(),
        to: toStr.trim(),
      });
      setFormFeedback({
        type: 'ok',
        text: `Бронь #${created.id} успешно создана.`,
      });
      setClientId('');
      onRefresh();
    } catch (err) {
      setFormFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось создать бронь.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            {['ALL', 'ACTIVE', 'COMPLETED', 'CANCELLED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {st === 'ALL' ? 'Все' : st}
              </button>
            ))}
          </div>

          <div className="relative w-60">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по клиенту или ID..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showForm ? 'Скрыть форму' : 'Новая бронь'}</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Создать бронирование (createBooking)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Станция (ПК)
              </label>
              {hosts.length > 0 ? (
                <select
                  required
                  value={selectedHostId}
                  onChange={(e) => setSelectedHostId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                >
                  <option value="">Выберите ПК...</option>
                  {hosts.map((h) => (
                    <option key={h.id} value={String(h.id)}>
                      {h.alias || `ПК #${h.position ?? h.id}`} (ID {h.id})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={selectedHostId}
                  onChange={(e) => setSelectedHostId(e.target.value)}
                  placeholder="ID станции"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                ID клиента
              </label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="1478729"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Начало
              </label>
              <input
                type="text"
                required
                value={fromStr}
                onChange={(e) => setFromStr(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Окончание
              </label>
              <input
                type="text"
                required
                value={toStr}
                onChange={(e) => setToStr(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          {formFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                formFeedback.type === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              }`}
            >
              {formFeedback.text}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
            >
              {submitting ? 'Сохранение...' : 'Создать бронь'}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 whitespace-nowrap"
          >
            Обновить
          </button>
        </div>
      )}

      {loading && bookings.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
          {Array.from({length: 4}).map((_, i) => (
            <div key={i} className="h-10 rounded bg-slate-100 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
          <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-900 dark:text-white">
            Бронирования отсутствуют
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Создайте новое бронирование или обновите данные из SmartShell.
          </p>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Клиент</th>
                <th className="py-3 px-4">Станции</th>
                <th className="py-3 px-4">Начало</th>
                <th className="py-3 px-4">Окончание</th>
                <th className="py-3 px-4 text-right">Статус</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {filtered.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    #{b.id}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                    {b.client?.nickname || b.client?.login || `Клиент #${b.client?.id ?? '—'}`}
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-300 font-mono">
                    {(b.hosts ?? []).map((hid) => hostAliasMap.get(hid) || `#${hid}`).join(', ') || '—'}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {b.from || '—'}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {b.to || '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-medium text-slate-700 dark:text-slate-200">
                    {b.status || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
