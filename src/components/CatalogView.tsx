import React, {useMemo, useState} from 'react';
import {Package, RefreshCw, Search, Tag} from 'lucide-react';
import type {GoodItem, ServiceItem} from '../types/smartshell';

interface CatalogViewProps {
  goods: GoodItem[];
  services: ServiceItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  goods,
  services,
  loading,
  error,
  onRefresh,
}) => {
  const [subTab, setSubTab] = useState<'goods' | 'services'>('goods');
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');

  const filteredGoods = useMemo(() => {
    return goods.filter((g) => {
      const qty = g.amount ?? 0;
      if (stockFilter === 'low' && (qty <= 0 || qty > 5)) return false;
      if (stockFilter === 'out' && qty > 0) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!(g.title || '').toLowerCase().includes(q) && !String(g.id).includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [goods, stockFilter, search]);

  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!(s.title || '').toLowerCase().includes(q) && !String(s.id).includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [services, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSubTab('goods')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'goods'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Товары бара ({goods.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('services')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'services'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Тарифы и услуги ({services.length})
            </button>
          </div>

          {subTab === 'goods' && (
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}
              aria-label="Фильтр остатка"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs"
            >
              <option value="all">Все остатки</option>
              <option value="low">Заканчивается (1–5 шт.)</option>
              <option value="out">Нет в наличии (0)</option>
            </select>
          )}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по названию или ID..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs"
          />
        </div>
      </div>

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

      {loading && goods.length === 0 && services.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
          {Array.from({length: 5}).map((_, i) => (
            <div key={i} className="h-9 rounded bg-slate-100 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : subTab === 'goods' ? (
        filteredGoods.length === 0 ? (
          <div className="p-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
            <Package className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-900 dark:text-white">
              Товары не найдены
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Обновить каталог</span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Позиция</th>
                  <th className="py-3 px-4 text-right">Цена</th>
                  <th className="py-3 px-4 text-right">Остаток</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {filteredGoods.map((item) => {
                  const qty = item.amount ?? 0;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        #{item.id}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                        {item.title || `Товар #${item.id}`}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {item.cost ?? 0}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-medium ${
                          qty <= 0
                            ? 'text-red-600 dark:text-red-400'
                            : qty <= 5
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {qty} шт.
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : filteredServices.length === 0 ? (
        <div className="p-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-3">
          <Tag className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-900 dark:text-white">
            Услуги и тарифы не найдены
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Обновить список</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Название тарифа / услуги</th>
                <th className="py-3 px-4 text-right">Стоимость</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {filteredServices.map((srv) => (
                <tr key={srv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    #{srv.id}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                    {srv.title || `Услуга #${srv.id}`}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {srv.cost ?? 0}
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
