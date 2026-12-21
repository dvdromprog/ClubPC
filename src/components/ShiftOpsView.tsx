import React, {useMemo, useState} from 'react';
import {Calculator, Check, Copy, Plus, RotateCcw, Trash2} from 'lucide-react';
import type {HostNote, ShiftChecklistItem} from '../types/smartshell';

interface ShiftOpsViewProps {
  checklist: ShiftChecklistItem[];
  onToggleChecklist: (id: string) => void;
  onAddChecklistItem: (title: string, category: string) => void;
  onResetChecklist: () => void;
  hostNotes: HostNote[];
  onAddHostNote: (hostId: number, hostLabel: string, note: string, severity: 'info' | 'warning' | 'urgent') => void;
  onDeleteHostNote: (index: number) => void;
}

export const ShiftOpsView: React.FC<ShiftOpsViewProps> = ({
  checklist,
  onToggleChecklist,
  onAddChecklistItem,
  onResetChecklist,
  hostNotes,
  onAddHostNote,
  onDeleteHostNote,
}) => {
  // Checklist quick add
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskCategory, setNewTaskCategory] = useState('Зал');
  const [copiedReport, setCopiedReport] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [manualReport, setManualReport] = useState('');

  // Group / tournament calculator
  const [pcCount, setPcCount] = useState(5);
  const [hoursCount, setHoursCount] = useState(3);
  const [ratePerHour, setRatePerHour] = useState(180);
  const [discountPct, setDiscountPct] = useState(10);

  // Host note quick add
  const [noteHostId, setNoteHostId] = useState('');
  const [noteHostLabel, setNoteHostLabel] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteSeverity, setNoteSeverity] = useState<'info' | 'warning' | 'urgent'>('warning');

  const calcTotals = useMemo(() => {
    const gross = pcCount * hoursCount * ratePerHour;
    const discountAmount = Math.round((gross * discountPct) / 100);
    const net = Math.max(0, gross - discountAmount);
    const perPlayer = pcCount > 0 ? Math.round(net / pcCount) : 0;
    return {gross, discountAmount, net, perPlayer};
  }, [pcCount, hoursCount, ratePerHour, discountPct]);

  const completedCount = checklist.filter((c) => c.done).length;

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    onAddChecklistItem(newTaskTitle.trim(), newTaskCategory);
    setNewTaskTitle('');
  };

  const handleCopyShiftReport = async () => {
    const doneLines = checklist
      .map((item) => `${item.done ? '[+]' : '[ ]'} (${item.category}) ${item.title}`)
      .join('\n');
    const noteLines =
      hostNotes.length > 0
        ? '\n\nЗаметки по ПК:\n' +
          hostNotes.map((n) => `- ${n.hostLabel} [${n.severity}]: ${n.note}`).join('\n')
        : '';

    const report = `Отчёт по смене (${new Date().toLocaleString('ru-RU')})\nВыполнено задач: ${completedCount}/${checklist.length}\n\n${doneLines}${noteLines}`;
    setCopyError('');
    setManualReport('');
    try {
      await navigator.clipboard.writeText(report);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      setManualReport(report);
      setCopyError('Не удалось скопировать отчёт. Выделите текст ниже и скопируйте вручную.');
    }
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const idNum = Number(noteHostId) || 0;
    const label = noteHostLabel.trim() || (idNum ? `ПК #${idNum}` : 'Общий зал');
    if (!noteText.trim()) return;
    onAddHostNote(idNum, label, noteText.trim(), noteSeverity);
    setNoteHostId('');
    setNoteHostLabel('');
    setNoteText('');
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Left: Shift Checklist */}
      <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Чек-лист приёмки и сдачи смены
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              Выполнено {completedCount} из {checklist.length}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onResetChecklist}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Сбросить</span>
            </button>
            <button
              type="button"
              onClick={handleCopyShiftReport}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedReport ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedReport ? 'Скопировано' : 'Скопировать отчёт'}</span>
            </button>
          </div>
        </div>

        {copyError && (
          <div
            role="alert"
            className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 space-y-2"
          >
            <p>{copyError}</p>
            <textarea
              readOnly
              value={manualReport}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Текст отчёта для ручного копирования"
              className="w-full min-h-24 p-2 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#0B0F17] font-mono"
            />
          </div>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {checklist.map((item) => (
            <label
              key={item.id}
              className="py-3 flex items-start justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors"
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={item.done}
                  onChange={() => onToggleChecklist(item.id)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <div
                    className={`text-sm font-medium ${
                      item.done
                        ? 'line-through text-slate-400 dark:text-slate-500'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {item.category}
                    {item.checkedAt ? ` · Отмечено в ${item.checkedAt}` : ''}
                  </div>
                </div>
              </div>
            </label>
          ))}
        </div>

        <form onSubmit={handleAddTask} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
          <select
            value={newTaskCategory}
            onChange={(e) => setNewTaskCategory(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
          >
            <option value="Зал">Зал</option>
            <option value="Касса">Касса</option>
            <option value="Бар">Бар</option>
            <option value="Оборудование">Оборудование</option>
          </select>
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="Добавить пункт проверки на смену..."
            className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
          />
          <button
            type="submit"
            className="h-9 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Добавить</span>
          </button>
        </form>
      </section>

      {/* Right: Package Calculator + Host Notes */}
      <div className="xl:col-span-5 space-y-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Калькулятор групповых броней
            </h3>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Количество ПК
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={pcCount}
                onChange={(e) => setPcCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Часов игры
              </label>
              <input
                type="number"
                min={1}
                max={24}
                value={hoursCount}
                onChange={(e) => setHoursCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Ставка (₽ / час)
              </label>
              <input
                type="number"
                min={0}
                value={ratePerHour}
                onChange={(e) => setRatePerHour(Math.max(0, Number(e.target.value) || 0))}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Скидка (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={discountPct}
                onChange={(e) => setDiscountPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Базовая сумма</span>
              <span className="font-mono tabular-nums">{calcTotals.gross} ₽</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Скидка ({discountPct}%)</span>
              <span className="font-mono tabular-nums">−{calcTotals.discountAmount} ₽</span>
            </div>
            <div className="flex justify-between text-sm font-semibold text-slate-900 dark:text-white pt-1">
              <span>Итого за компанию</span>
              <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                {calcTotals.net} ₽
              </span>
            </div>
            <div className="flex justify-between text-slate-500 dark:text-slate-400">
              <span>С каждого игрока</span>
              <span className="font-mono tabular-nums">{calcTotals.perPlayer} ₽</span>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Заметки по станциям и инциденты
          </h3>

          <form onSubmit={handleAddNote} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={noteHostLabel}
                onChange={(e) => setNoteHostLabel(e.target.value)}
                placeholder="Станция (напр. VIP-3)"
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
              />
              <select
                value={noteSeverity}
                onChange={(e) => setNoteSeverity(e.target.value as typeof noteSeverity)}
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
              >
                <option value="info">Информация</option>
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
                placeholder="Опишите проблему или заметку для сменщика..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
              />
              <button
                type="submit"
                className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0"
              >
                Записать
              </button>
            </div>
          </form>

          {hostNotes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Активных заметок по оборудованию пока нет.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {hostNotes.map((item, idx) => (
                <div key={`${item.hostId}-${idx}`} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <span>{item.hostLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          item.severity === 'urgent'
                            ? 'text-red-600 dark:text-red-400'
                            : item.severity === 'warning'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {item.severity === 'urgent'
                          ? 'Срочно'
                          : item.severity === 'warning'
                            ? 'Внимание'
                            : 'Инфо'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {item.updatedAt}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{item.note}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteHostNote(idx)}
                    aria-label="Удалить заметку"
                    className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
