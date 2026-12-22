import React, {useEffect, useMemo, useState} from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import {
  checkSberQrStatus,
  createSberQrPayment,
  createSmartShellPayment,
  createSmartShellSbpTransaction,
  fetchPaymentTransactionStatus,
  fetchSberConfigStatus,
} from '../lib/smartshellApi';
import type {
  AuthSession,
  GoodItem,
  SberConfigStatus,
  SberOrderResponse,
  SberOrderStatusResponse,
  SbpTransactionResult,
  ServiceItem,
  SmartShellPaymentItemType,
} from '../types/smartshell';

interface SberQrPaymentViewProps {
  session: AuthSession;
  goods: GoodItem[];
  services: ServiceItem[];
}

const AMOUNT_PRESETS = [200, 500, 1000, 2000];

function isValidHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const SberQrPaymentView: React.FC<SberQrPaymentViewProps> = ({
  session,
  goods,
  services,
}) => {
  const [channel, setChannel] = useState<'sber' | 'smartshell_sbp'>('sber');
  const [itemType, setItemType] = useState<SmartShellPaymentItemType>('DEPOSIT');
  const [selectedEntityId, setSelectedEntityId] = useState<string>('');
  const [amount, setAmount] = useState<string>('500');
  const [clientUuid, setClientUuid] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [comment, setComment] = useState<string>('');
  const [manualMerchantUrl, setManualMerchantUrl] = useState<string>('');

  const [sberConfig, setSberConfig] = useState<SberConfigStatus | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [recording, setRecording] = useState(false);

  const [sberOrder, setSberOrder] = useState<SberOrderResponse | null>(null);
  const [sberStatus, setSberStatus] = useState<SberOrderStatusResponse | null>(null);
  const [sbpTx, setSbpTx] = useState<SbpTransactionResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [activePayloadUrl, setActivePayloadUrl] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  useEffect(() => {
    let active = true;
    void fetchSberConfigStatus(session)
      .then((cfg) => {
        if (!active) return;
        setSberConfig(cfg);
        setConfigError(null);
      })
      .catch((err) => {
        if (!active) return;
        setConfigError(err instanceof Error ? err.message : 'Ошибка проверки настроек Сбер.');
      });
    return () => {
      active = false;
    };
  }, [session]);

  const parsedAmount = Number(amount);

  const itemEntities = useMemo(() => {
    if (itemType === 'GOOD') return goods;
    if (itemType === 'SERVICE') return services;
    return [];
  }, [itemType, goods, services]);

  const handleSelectEntity = (idStr: string) => {
    setSelectedEntityId(idStr);
    const idNum = Number(idStr);
    const found = itemEntities.find((x) => x.id === idNum);
    if (found && typeof found.cost === 'number' && found.cost > 0) {
      setAmount(String(found.cost));
    }
  };

  const renderQrFromPayload = async (payload: string) => {
    const dataUrl = await QRCode.toDataURL(payload, {
      width: 300,
      margin: 2,
      errorCorrectionLevel: 'M',
    });
    setQrDataUrl(dataUrl);
    setActivePayloadUrl(payload);
  };

  const handleGenerateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSberOrder(null);
    setSberStatus(null);
    setSbpTx(null);
    setQrDataUrl(null);
    setActivePayloadUrl(null);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1_000_000) {
      setFeedback({type: 'err', text: 'Введите корректную сумму от 1 до 1 000 000 ₽.'});
      return;
    }

    setCreating(true);
    try {
      if (channel === 'sber') {
        if (sberConfig?.acquiringConfigured || sberConfig?.merchantUrlConfigured) {
          const order = await createSberQrPayment(session, {
            amount: parsedAmount,
            description:
              comment.trim() ||
              (itemType === 'DEPOSIT'
                ? 'Пополнение депозита'
                : itemType === 'GOOD'
                  ? 'Оплата товара бара'
                  : 'Оплата услуги / тарифа'),
          });
          setSberOrder(order);
          await renderQrFromPayload(order.qrPayload);
          setFeedback({
            type: 'ok',
            text:
              order.mode === 'sber_api'
                ? `Заказ ${order.orderNumber} создан в шлюзе Сбер. Покажите QR-код клиенту.`
                : `Сформирован QR-код по официальной ссылке клуба на сумму ${parsedAmount} ₽.`,
          });
          return;
        }

        const customUrl = manualMerchantUrl.trim();
        if (!customUrl) {
          setFeedback({
            type: 'err',
            text: 'Ключи Сбер API не настроены — укажите SBER_USERNAME и SBER_PASSWORD (или SBER_QR_MERCHANT_URL) в окружении сервера, либо вставьте вашу официальную ссылку https://qr.nspk.ru/... ниже.',
          });
          return;
        }
        if (!isValidHttpsUrl(customUrl)) {
          setFeedback({
            type: 'err',
            text: 'Ссылка оплаты должна начинаться с https:// (например, https://qr.nspk.ru/... или https://sberbank.ru/...).',
          });
          return;
        }
        setSberOrder({
          mode: 'merchant_link',
          orderId: `MANUAL-${Date.now()}`,
          orderNumber: `MANUAL-${Date.now()}`,
          amount: parsedAmount,
          formUrl: customUrl,
          qrPayload: customUrl,
        });
        await renderQrFromPayload(customUrl);
        setFeedback({
          type: 'ok',
          text: 'QR-код сформирован по введённой ссылке. После оплаты проверьте поступление в банке и нажмите «Зафиксировать в SmartShell».',
        });
      } else {
        const companyIdNum = Number(session.companyId);
        if (!Number.isInteger(companyIdNum) || companyIdNum <= 0) {
          setFeedback({
            type: 'err',
            text: 'Для СБП SmartShell требуется числовой Company ID в текущей сессии входа.',
          });
          return;
        }
        const tx = await createSmartShellSbpTransaction({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          companyId: companyIdNum,
          amount: parsedAmount,
          phone: phone.trim() || undefined,
        });
        setSbpTx(tx);
        const link = tx.additional?.data?.trim() || '';
        if (link && isValidHttpsUrl(link)) {
          await renderQrFromPayload(link);
          setFeedback({
            type: 'ok',
            text: `Транзакция СБП #${tx.id} создана в SmartShell. Покажите QR-код клиенту.`,
          });
        } else {
          setFeedback({
            type: 'err',
            text: `Транзакция СБП #${tx.id} создана, но SmartShell не вернул HTTPS-ссылку для QR.`,
          });
        }
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось создать QR-код.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      if (channel === 'sber' && sberOrder?.mode === 'sber_api') {
        const status = await checkSberQrStatus(session, sberOrder.orderId);
        setSberStatus(status);
        setFeedback({
          type: status.status === 'paid' ? 'ok' : status.status === 'failed' ? 'err' : 'ok',
          text:
            status.status === 'paid'
              ? `Оплата подтверждена банком Сбер (${status.amountRub ?? sberOrder.amount} ₽). Теперь можно зафиксировать чек в SmartShell.`
              : status.status === 'failed'
                ? 'Платёж отменён или отклонён банком.'
                : 'Платёж ещё ожидает подтверждения клиента.',
        });
      } else if (channel === 'smartshell_sbp' && sbpTx?.id) {
        const updated = await fetchPaymentTransactionStatus({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          id: sbpTx.id,
        });
        if (updated) {
          setSbpTx(updated);
          setFeedback({
            type: 'ok',
            text: `Статус транзакции СБП #${updated.id}: ${updated.status || 'неизвестен'}.`,
          });
        }
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось проверить статус.',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleRecordInSmartShell = async () => {
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFeedback({type: 'err', text: 'Некорректная сумма платежа.'});
      return;
    }
    if (itemType === 'DEPOSIT' && !clientUuid.trim()) {
      setFeedback({type: 'err', text: 'Для пополнения депозита укажите UUID клиента.'});
      return;
    }
    if (itemType !== 'DEPOSIT' && !selectedEntityId) {
      setFeedback({type: 'err', text: 'Выберите товар или услугу из списка.'});
      return;
    }

    setRecording(true);
    setFeedback(null);
    try {
      const extId = sberOrder?.orderId || sbpTx?.id || `QR-${Date.now()}`;
      const res = await createSmartShellPayment({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        method: 'CARD',
        itemType,
        sum: parsedAmount,
        entityId: itemType === 'DEPOSIT' ? undefined : Number(selectedEntityId),
        clientUuid: itemType === 'DEPOSIT' ? clientUuid.trim() : undefined,
        comment: comment.trim() || `Оплата QR Сбер (${extId})`,
        externalId: extId,
        externalMethod: channel === 'sber' ? 'SBER_QR' : 'SBP',
        idempotencyKey: `sd-${extId}`,
      });
      setFeedback({
        type: 'ok',
        text: `Платёж #${res.id} на сумму ${res.sum ?? parsedAmount} ₽ успешно записан в SmartShell.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось записать платёж в SmartShell.',
      });
    } finally {
      setRecording(false);
    }
  };

  const canAutoCheck =
    (channel === 'sber' && sberOrder?.mode === 'sber_api') ||
    (channel === 'smartshell_sbp' && Boolean(sbpTx?.id));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Left: Payment Builder */}
      <form
        onSubmit={handleGenerateQr}
        className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-emerald-500" />
              <span>Оплата по QR-коду Сбер / СБП</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Генерация QR-кода для клиента и фиксация платежа в SmartShell.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setChannel('sber')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                channel === 'sber'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              QR Сбер
            </button>
            <button
              type="button"
              onClick={() => setChannel('smartshell_sbp')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                channel === 'smartshell_sbp'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              СБП SmartShell
            </button>
          </div>
        </div>

        {/* Sber API status notice */}
        {channel === 'sber' && sberConfig && !sberConfig.acquiringConfigured && (
          <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                {sberConfig.merchantUrlConfigured
                  ? 'Подключена статическая ссылка Сбер QR (без автопроверки статуса)'
                  : 'Ключи Сбер API не настроены — укажите SBER_USERNAME и SBER_PASSWORD в окружении сервера'}
              </span>
            </div>
            {!sberConfig.merchantUrlConfigured && (
              <div>
                <label className="block text-[11px] mb-1">
                  Либо вставьте официальную ссылку оплаты Сбер / СБП вашего клуба (https://):
                </label>
                <input
                  type="url"
                  value={manualMerchantUrl}
                  onChange={(e) => setManualMerchantUrl(e.target.value)}
                  placeholder="https://qr.nspk.ru/... или https://sberbank.ru/..."
                  className="w-full h-9 px-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>
        )}

        {configError && (
          <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {configError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Назначение платежа
            </label>
            <select
              value={itemType}
              onChange={(e) => {
                setItemType(e.target.value as SmartShellPaymentItemType);
                setSelectedEntityId('');
              }}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
            >
              <option value="DEPOSIT">Пополнение депозита</option>
              <option value="GOOD">Товар бара</option>
              <option value="SERVICE">Услуга / Тариф</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Сумма (₽)
            </label>
            <input
              type="number"
              min={1}
              max={1000000}
              step="any"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-sm font-mono tabular-nums"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {AMOUNT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setAmount(String(preset))}
              className={`h-8 px-3 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                Number(amount) === preset
                  ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {preset} ₽
            </button>
          ))}
        </div>

        {itemType === 'DEPOSIT' ? (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              UUID клиента SmartShell (для зачисления на депозит)
            </label>
            <input
              type="text"
              value={clientUuid}
              onChange={(e) => setClientUuid(e.target.value)}
              placeholder="Найдите во вкладке «Клиенты и баланс»"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {itemType === 'GOOD' ? 'Товар бара' : 'Услуга / Тариф'}
            </label>
            <select
              value={selectedEntityId}
              onChange={(e) => handleSelectEntity(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
            >
              <option value="">Выберите позицию...</option>
              {itemEntities.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.title || `#${item.id}`} {item.cost != null ? `— ${item.cost} ₽` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {channel === 'smartshell_sbp' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Телефон клиента (необязательно)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+7..."
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
              />
            </div>
          )}
          <div className={channel === 'smartshell_sbp' ? '' : 'sm:col-span-2'}>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Комментарий к оплате
            </label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Например: VIP-2, пополнение на 3 часа"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={creating}
          className="h-10 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2"
        >
          <QrCode className="w-4 h-4" />
          <span>{creating ? 'Формирование...' : 'Сформировать QR-код'}</span>
        </button>

        {feedback && (
          <div
            className={`p-3 rounded-lg border text-xs leading-relaxed ${
              feedback.type === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </form>

      {/* Right: QR Display & SmartShell Recording */}
      <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col items-center justify-between gap-5">
        <div className="w-full text-center space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {channel === 'sber' ? 'Оплата по QR-коду Сбер' : 'Оплата через СБП SmartShell'}
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {Number.isFinite(parsedAmount) && parsedAmount > 0 ? `${parsedAmount} ₽` : '—'}
          </div>
          {(sberOrder || sbpTx) && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Заказ: {sberOrder?.orderNumber || sbpTx?.id}
            </div>
          )}
        </div>

        <div className="w-64 h-64 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white flex items-center justify-center p-3">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="QR-код для оплаты Сбер"
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-center space-y-2 p-4">
              <QrCode className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-xs text-slate-500">
                Нажмите «Сформировать QR-код», чтобы показать код клиенту
              </div>
            </div>
          )}
        </div>

        {sberStatus && (
          <div
            className={`w-full p-2.5 rounded-lg border text-xs text-center font-medium ${
              sberStatus.status === 'paid'
                ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : sberStatus.status === 'failed'
                  ? 'border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  : 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
            }`}
          >
            {sberStatus.status === 'paid'
              ? 'Статус Сбер: Оплачено'
              : sberStatus.status === 'failed'
                ? 'Статус Сбер: Отменено / Ошибка'
                : 'Статус Сбер: Ожидает оплаты'}
          </div>
        )}

        <div className="w-full space-y-2">
          {activePayloadUrl && (
            <a
              href={activePayloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Открыть платёжную ссылку</span>
            </a>
          )}

          {canAutoCheck && (
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheckStatus()}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Проверка...' : 'Проверить оплату'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={recording || !qrDataUrl}
            onClick={() => void handleRecordInSmartShell()}
            className="w-full h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{recording ? 'Запись...' : 'Зафиксировать оплату в SmartShell'}</span>
          </button>
        </div>
      </section>
    </div>
  );
};
