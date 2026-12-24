import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const ALLOWED_ENDPOINTS: Record<string, string> = {
  billing: 'https://billing.smartshell.gg/api/graphql',
};

type ServerAccountMode = 'staff' | 'organization' | 'client';

interface HandoffEntry {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  accountMode: ServerAccountMode;
  loginName: string;
  companyId?: string;
  endpointKey: 'billing';
  handoffExpiresAt: number;
}

const handoffStore = new Map<string, HandoffEntry>();

function createHandoffCode(entry: Omit<HandoffEntry, 'handoffExpiresAt'>): string {
  const now = Date.now();
  for (const [key, val] of handoffStore.entries()) {
    if (val.handoffExpiresAt < now) {
      handoffStore.delete(key);
    }
  }
  while (handoffStore.size >= 200) {
    const oldestKey = handoffStore.keys().next().value;
    if (!oldestKey) break;
    handoffStore.delete(oldestKey);
  }
  const code = crypto.randomBytes(24).toString('base64url');
  handoffStore.set(code, {
    ...entry,
    handoffExpiresAt: now + 60_000,
  });
  return code;
}

interface TelemetryDiskEntry {
  letter: string;
  usedPct?: number;
  ioPct?: number;
  usedGb?: number;
  totalGb?: number;
}

interface HardwareSpecs {
  cpuName?: string;
  cpuCores?: number;
  cpuThreads?: number;
  gpuName?: string;
  gpuVramGb?: number;
  ramTotalGb?: number;
  ramDetail?: string;
  motherboard?: string;
  storage?: string[];
  osName?: string;
  resolution?: string;
  verifiedAt?: number;
}

interface TelemetryReportEntry {
  key: string;
  hostId?: number;
  hostAlias?: string;
  cpuTemp?: number;
  gpuTemp?: number;
  gpuName?: string;
  diskTemp?: number;
  disks: TelemetryDiskEntry[];
  hardware?: HardwareSpecs;
  updatedAt: number;
}

interface VoiceAgentToken {
  hostId: number;
  words: Set<string>;
  expiresAt: number;
  lastEventAt: number;
}

interface VoiceModerationEvent {
  id: string;
  hostId: number;
  matchedWord: string;
  occurredAt: string;
}

const telemetryStore = new Map<string, TelemetryReportEntry>();
const verifiedTokenCache = new Map<string, number>();
const voiceAgentTokens = new Map<string, VoiceAgentToken>();
const voiceModerationEvents: VoiceModerationEvent[] = [];

interface RemoteAgentToken {
  hostId: number;
  expiresAt: number | null;
  lastSeenAt: number;
  persistent?: boolean;
}

type RemoteHotkey =
  | 'ctrl_alt_del'
  | 'task_mgr'
  | 'alt_tab'
  | 'esc'
  | 'enter'
  | 'win'
  | 'backspace'
  | 'tab'
  | 'space'
  | 'up'
  | 'down'
  | 'left'
  | 'right';

type RemoteControlCommand =
  | {id: string; type: 'mouse_move'; x: number; y: number; ts: number}
  | {id: string; type: 'mouse_click'; x: number; y: number; button: 'left' | 'right' | 'middle'; ts: number}
  | {id: string; type: 'mouse_dblclick'; x: number; y: number; ts: number}
  | {id: string; type: 'mouse_wheel'; delta: number; ts: number}
  | {id: string; type: 'hotkey'; key: RemoteHotkey; ts: number}
  | {id: string; type: 'text'; text: string; ts: number}
  | {id: string; type: 'block_input'; seconds: number; ts: number}
  | {id: string; type: 'monitor_off'; seconds: number; ts: number};

interface RemoteSessionEntry {
  hostId: number;
  frameDataUrl: string;
  width: number;
  height: number;
  updatedAt: number;
  commandQueue: RemoteControlCommand[];
}

const remoteAgentTokens = new Map<string, RemoteAgentToken>();
const remoteUninstallHashes = new Set<string>();
const remoteSessions = new Map<number, RemoteSessionEntry>();
const remoteModerationLastEventAt = new Map<number, number>();
const REMOTE_TOKENS_FILE = path.resolve(__dirname, 'data', 'remote-agents.json');
const MAX_UNINSTALL_HASHES = 5000;

function recordUninstallHash(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) return;
  if (remoteUninstallHashes.has(hash)) {
    remoteUninstallHashes.delete(hash);
  }
  while (remoteUninstallHashes.size >= MAX_UNINSTALL_HASHES) {
    const oldest = remoteUninstallHashes.values().next().value;
    if (!oldest) break;
    remoteUninstallHashes.delete(oldest);
  }
  remoteUninstallHashes.add(hash);
}

function loadRemoteAgentTokens() {
  try {
    if (!fs.existsSync(REMOTE_TOKENS_FILE)) return;
    const raw = fs.readFileSync(REMOTE_TOKENS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as
      | Array<{
          hash?: unknown;
          hostId?: unknown;
          expiresAt?: unknown;
          persistent?: unknown;
        }>
      | {
          tokens?: Array<{
            hash?: unknown;
            hostId?: unknown;
            expiresAt?: unknown;
            persistent?: unknown;
          }>;
          uninstallHashes?: unknown[];
        };
    const tokenList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.tokens)
        ? parsed.tokens
        : [];
    const now = Date.now();
    for (const item of tokenList) {
      if (
        typeof item?.hash === 'string' &&
        /^[a-f0-9]{64}$/.test(item.hash) &&
        Number.isInteger(Number(item.hostId)) &&
        Number(item.hostId) > 0
      ) {
        const exp = item.expiresAt === null ? null : Number(item.expiresAt);
        if (exp !== null && (!Number.isFinite(exp) || exp <= now)) continue;
        remoteAgentTokens.set(item.hash, {
          hostId: Number(item.hostId),
          expiresAt: exp,
          lastSeenAt: 0,
          persistent: Boolean(item.persistent),
        });
      }
    }
    if (!Array.isArray(parsed) && Array.isArray(parsed?.uninstallHashes)) {
      for (const h of parsed.uninstallHashes) {
        if (typeof h === 'string') recordUninstallHash(h);
      }
    }
  } catch {
    // Ignore unreadable token cache on startup
  }
}

function saveRemoteAgentTokens() {
  try {
    const dir = path.dirname(REMOTE_TOKENS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    }
    const tokens = Array.from(remoteAgentTokens.entries())
      .filter(([, entry]) => entry.persistent || entry.expiresAt === null)
      .map(([hash, entry]) => ({
        hash,
        hostId: entry.hostId,
        expiresAt: entry.expiresAt,
        persistent: true,
      }));
    const uninstallHashes = Array.from(remoteUninstallHashes.values());
    const tmp = `${REMOTE_TOKENS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({tokens, uninstallHashes}, null, 2), {encoding: 'utf8', mode: 0o600});
    fs.renameSync(tmp, REMOTE_TOKENS_FILE);
  } catch {
    // Keep serving in-memory tokens even if filesystem is read-only
  }
}

loadRemoteAgentTokens();

const HARDWARE_SPECS_FILE = path.resolve(__dirname, 'data', 'hardware-specs.json');
const hardwareSpecsStore = new Map<string, {hostId?: number; hostAlias?: string; hardware: HardwareSpecs}>();

function loadHardwareSpecs() {
  try {
    if (!fs.existsSync(HARDWARE_SPECS_FILE)) return;
    const raw = fs.readFileSync(HARDWARE_SPECS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Array<{
      key?: unknown;
      hostId?: unknown;
      hostAlias?: unknown;
      hardware?: HardwareSpecs;
    }>;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (typeof item?.key === 'string' && item.hardware && typeof item.hardware === 'object') {
        hardwareSpecsStore.set(item.key, {
          hostId: Number.isInteger(Number(item.hostId)) && Number(item.hostId) > 0 ? Number(item.hostId) : undefined,
          hostAlias: typeof item.hostAlias === 'string' ? item.hostAlias : undefined,
          hardware: item.hardware,
        });
      }
    }
  } catch {
    // Ignore unreadable hardware specs cache
  }
}

function saveHardwareSpecs() {
  try {
    const dir = path.dirname(HARDWARE_SPECS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    }
    const items = Array.from(hardwareSpecsStore.entries()).map(([key, val]) => ({
      key,
      hostId: val.hostId,
      hostAlias: val.hostAlias,
      hardware: val.hardware,
    }));
    const tmp = `${HARDWARE_SPECS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2), {encoding: 'utf8', mode: 0o600});
    fs.renameSync(tmp, HARDWARE_SPECS_FILE);
  } catch {
    // Keep serving in-memory specs if filesystem is read-only
  }
}

loadHardwareSpecs();

const REMOTE_HOTKEYS = new Set<RemoteHotkey>([
  'ctrl_alt_del',
  'task_mgr',
  'alt_tab',
  'esc',
  'enter',
  'win',
  'backspace',
  'tab',
  'space',
  'up',
  'down',
  'left',
  'right',
]);

const REMOTE_BUTTONS = new Set(['left', 'right', 'middle']);
const JPEG_DATA_URL_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const RAW_BASE64_RE = /^[A-Za-z0-9+/=]+$/;
const SBER_ORDER_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;

function pruneRemoteData(now = Date.now()) {
  for (const [hash, agent] of remoteAgentTokens.entries()) {
    if (agent.expiresAt !== null && agent.expiresAt <= now) {
      remoteAgentTokens.delete(hash);
    }
  }
  const frameCutoff = now - 60_000;
  for (const [hostId, session] of remoteSessions.entries()) {
    if (session.updatedAt < frameCutoff) {
      session.commandQueue = [];
      remoteSessions.delete(hostId);
    }
  }
}

function getValidatedRemoteAgent(req: express.Request): {hash: string; agent: RemoteAgentToken} | null {
  const token = bearerTokenFromHeader(req.headers.authorization);
  if (!token || token.length < 32) return null;
  pruneRemoteData();
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const agent = remoteAgentTokens.get(hash);
  if (!agent) return null;
  return {hash, agent};
}

function isRemoteAgentRevokedForUninstall(req: express.Request): boolean {
  const token = bearerTokenFromHeader(req.headers.authorization);
  if (!token || token.length < 32) return false;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  return remoteUninstallHashes.has(hash);
}

function isSafeHttpsExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function isBlockedInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

const ALLOWED_SBER_HOSTS = new Set([
  'securepayments.sberbank.ru',
  '3dsec.sberbank.ru',
  'ecom.sberbank.ru',
  'securecardpayment.ru',
  'api.sberbank.ru',
]);

function getSberConfig() {
  const rawBase = (process.env.SBER_ACQUIRING_URL || 'https://securepayments.sberbank.ru').trim();
  const safeBase = isSafeHttpsExternalUrl(rawBase);
  let validBase: string | null = null;
  if (safeBase) {
    try {
      const u = new URL(safeBase);
      if (ALLOWED_SBER_HOSTS.has(u.hostname.toLowerCase()) || (!isBlockedInternalHost(u.hostname) && u.hostname.toLowerCase().endsWith('.sberbank.ru'))) {
        validBase = u.origin;
      }
    } catch {
      validBase = null;
    }
  }
  const sberToken = (process.env.SBER_TOKEN || '').trim();
  const sberUser = (process.env.SBER_USERNAME || '').trim();
  const sberPass = (process.env.SBER_PASSWORD || '').trim();
  const acquiringConfigured = Boolean(validBase && (sberToken || (sberUser && sberPass)));

  const rawMerchantUrl = (process.env.SBER_QR_MERCHANT_URL || '').trim();
  const merchantUrl = rawMerchantUrl ? isSafeHttpsExternalUrl(rawMerchantUrl) : null;

  return {
    baseUrl: validBase,
    sberToken,
    sberUser,
    sberPass,
    acquiringConfigured,
    merchantUrlConfigured: Boolean(merchantUrl),
    merchantUrl,
  };
}

async function callSberRest(
  endpointPath: string,
  params: URLSearchParams
): Promise<{ok: boolean; status: number; data: Record<string, unknown>}> {
  const cfg = getSberConfig();
  if (!cfg.acquiringConfigured || !cfg.baseUrl) {
    throw new Error('Sber acquiring not configured');
  }
  if (cfg.sberToken) {
    params.set('token', cfg.sberToken);
  } else {
    params.set('userName', cfg.sberUser);
    params.set('password', cfg.sberPass);
  }

  const targetUrl = `${cfg.baseUrl}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: params.toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {raw: text.slice(0, 300)};
    }
    return {ok: response.ok, status: response.status, data: parsed};
  } finally {
    clearTimeout(timer);
  }
}

function pruneVoiceModerationData(now = Date.now()) {
  for (const [hash, agent] of voiceAgentTokens.entries()) {
    if (agent.expiresAt <= now) voiceAgentTokens.delete(hash);
  }
  const cutoff = now - 12 * 60 * 60_000;
  while (voiceModerationEvents.length > 0) {
    const first = voiceModerationEvents[0];
    if (!first || Date.parse(first.occurredAt) >= cutoff) break;
    voiceModerationEvents.shift();
  }
  while (voiceModerationEvents.length > 500) voiceModerationEvents.shift();
}

function bearerTokenFromHeader(header: string | undefined): string | null {
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length >= 10 && token.length <= 8192 ? token : null;
}

type SmartShellBearerVerification =
  | {status: 'valid'}
  | {status: 'invalid'}
  | {status: 'unavailable'; message: string};

async function verifySmartShellBearer(token: string): Promise<SmartShellBearerVerification> {
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  const cachedUntil = verifiedTokenCache.get(hash);
  if (cachedUntil && cachedUntil > now) {
    return {status: 'valid'};
  }
  try {
    const {status, body} = await forwardGraphQL(
      ALLOWED_ENDPOINTS.billing,
      {query: 'query verifyAuth { hostsOverview { id } }'},
      token
    );
    const parsed = body as {
      data?: {hostsOverview?: unknown[]};
      errors?: Array<{message?: unknown}>;
    };
    if (status === 200 && Array.isArray(parsed?.data?.hostsOverview) && !parsed?.errors?.length) {
      if (verifiedTokenCache.size >= 100) {
        const oldest = verifiedTokenCache.keys().next().value;
        if (oldest) verifiedTokenCache.delete(oldest);
      }
      verifiedTokenCache.set(hash, now + 5 * 60_000);
      return {status: 'valid'};
    }
    const messages = Array.isArray(parsed?.errors)
      ? parsed.errors.flatMap((error) =>
          typeof error?.message === 'string' ? [error.message] : []
        )
      : [];
    if (
      status === 401 ||
      status === 403 ||
      messages.some((message) => /unauth|invalid.{0,12}token|token.{0,12}invalid|forbidden/i.test(message))
    ) {
      return {status: 'invalid'};
    }
    return {
      status: 'unavailable',
      message: status >= 500
        ? `SmartShell вернул ошибку HTTP ${status} при проверке токена.`
        : 'Не удалось проверить токен: SmartShell вернул неожиданный ответ.',
    };
  } catch (error) {
    return {
      status: 'unavailable',
      message:
        error instanceof Error && error.name === 'AbortError'
          ? 'Превышено время ожидания ответа от SmartShell при проверке токена.'
          : 'Нет соединения с SmartShell для проверки токена.',
    };
  }
}

function pruneTelemetryStore() {
  const cutoff = Date.now() - 120_000;
  for (const [k, v] of telemetryStore.entries()) {
    if (v.updatedAt < cutoff) {
      telemetryStore.delete(k);
    }
  }
}

function resolveEndpoint(key: unknown): string {
  if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(ALLOWED_ENDPOINTS, key)) {
    return ALLOWED_ENDPOINTS[key];
  }
  return ALLOWED_ENDPOINTS.billing;
}

function escapeGraphQLString(value: string): string {
  return JSON.stringify(value);
}

function extractGraphQLErrorMessage(
  errors: Array<{message?: string; extensions?: Record<string, unknown>}> | undefined,
  fallback: string
): string {
  if (!errors || errors.length === 0) return fallback;
  const first = errors[0];
  const validation = first?.extensions?.validation as Record<string, string[] | string> | undefined;
  if (validation && typeof validation === 'object') {
    const messages = Object.values(validation)
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .filter((v) => typeof v === 'string' && v.trim().length > 0);
    if (messages.length > 0) {
      return messages.join('; ');
    }
  }
  return first?.message || fallback;
}

async function forwardGraphQL(
  endpoint: string,
  payload: {query: string; variables?: Record<string, unknown>},
  bearerToken?: string
): Promise<{status: number; body: unknown}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Origin: 'https://admin.smartshell.gg',
      Referer: 'https://admin.smartshell.gg/',
    };
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = {
        errors: [
          {
            message: `Сервер SmartShell вернул неожиданный ответ (HTTP ${response.status}).`,
          },
        ],
      };
    }

    return {status: response.status, body: parsed};
  } finally {
    clearTimeout(timeout);
  }
}

async function authenticateWithSmartShell(rawBody: unknown): Promise<
  | {
      ok: true;
      session: {
        access_token: string;
        refresh_token: string | null;
        expires_in: number;
        token_type: string;
        accountMode: ServerAccountMode;
        loginName: string;
        companyId?: string;
        endpointKey: 'billing';
      };
    }
  | {ok: false; status: number; error: string; details?: unknown}
> {
  const {login, password, companyId, endpointKey, accountMode} = (rawBody ?? {}) as Record<
    string,
    unknown
  >;

  if (typeof login !== 'string' || login.trim().length === 0 || login.length > 128) {
    return {ok: false, status: 400, error: 'Укажите логин или телефон аккаунта SmartShell.'};
  }
  if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
    return {ok: false, status: 400, error: 'Укажите пароль от аккаунта SmartShell.'};
  }

  const mode: ServerAccountMode =
    accountMode === 'organization' || accountMode === 'client' ? accountMode : 'staff';

  let companyPart = '';
  let normalizedCompanyId: string | undefined;
  if (
    mode === 'staff' &&
    companyId !== undefined &&
    companyId !== null &&
    String(companyId).trim() !== ''
  ) {
    const parsedId = Number(companyId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return {
        ok: false,
        status: 400,
        error: 'ID клуба (company_id) должен быть положительным целым числом.',
      };
    }
    companyPart = `, company_id: ${parsedId}`;
    normalizedCompanyId = String(parsedId);
  }

  const endpoint = resolveEndpoint(endpointKey);
  const trimmedLogin = login.trim();

  let mutationField = 'login';
  let mutation = '';

  if (mode === 'organization') {
    mutationField = 'organizationLogin';
    mutation = `
      mutation organizationLogin {
        organizationLogin(input: {
          phone: ${escapeGraphQLString(trimmedLogin)},
          password: ${escapeGraphQLString(password)}
        }) {
          access_token
          refresh_token
          expires_in
          token_type
        }
      }
    `;
  } else if (mode === 'client') {
    mutationField = 'clientLogin';
    mutation = `
      mutation clientLogin {
        clientLogin(input: {
          login: ${escapeGraphQLString(trimmedLogin)},
          password: ${escapeGraphQLString(password)}
        }) {
          access_token
          refresh_token
          expires_in
          token_type
        }
      }
    `;
  } else {
    mutationField = 'login';
    mutation = `
      mutation login {
        login(input: {
          login: ${escapeGraphQLString(trimmedLogin)},
          password: ${escapeGraphQLString(password)}${companyPart}
        }) {
          access_token
          refresh_token
          expires_in
          token_type
        }
      }
    `;
  }

  try {
    const {status, body} = await forwardGraphQL(endpoint, {query: mutation});
    const dataObj = body as {
      data?: Record<
        string,
        | {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
            token_type?: string;
          }
        | null
      >;
      errors?: Array<{message?: string; extensions?: Record<string, unknown>}>;
    };

    if (dataObj?.errors?.length) {
      const msg = extractGraphQLErrorMessage(dataObj.errors, 'Ошибка авторизации в SmartShell.');
      return {ok: false, status: 401, error: msg, details: dataObj.errors};
    }

    const authData = dataObj?.data?.[mutationField];
    if (!authData?.access_token) {
      return {
        ok: false,
        status: status >= 400 ? status : 401,
        error:
          'Не удалось получить токен от SmartShell. Проверьте логин, пароль и выбранный тип аккаунта.',
      };
    }

    return {
      ok: true,
      session: {
        access_token: authData.access_token,
        refresh_token: authData.refresh_token ?? null,
        expires_in: authData.expires_in ?? 86400,
        token_type: authData.token_type ?? 'Bearer',
        accountMode: mode,
        loginName: trimmedLogin,
        companyId: normalizedCompanyId,
        endpointKey: 'billing',
      },
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Превышено время ожидания ответа от сервера SmartShell.'
        : 'Не удалось подключиться к серверу SmartShell. Повторите попытку позже.';
    return {ok: false, status: 502, error: message};
  }
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit: '256kb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  const authorizeSmartShellRequest = async (
    req: express.Request,
    res: express.Response
  ): Promise<boolean> => {
    const token = bearerTokenFromHeader(req.headers.authorization);
    if (!token) {
      res.status(401).json({error: 'Требуется корректный Bearer token.'});
      return false;
    }
    const verification = await verifySmartShellBearer(token);
    if (verification.status === 'unavailable') {
      res.status(502).json({error: verification.message});
      return false;
    }
    if (verification.status === 'invalid') {
      res.status(401).json({error: 'Токен SmartShell не прошёл проверку.'});
      return false;
    }
    return true;
  };

  app.post('/api/smartshell/login', async (req, res) => {
    const result = await authenticateWithSmartShell(req.body);
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.details ? {details: result.details} : {}),
      });
      return;
    }
    res.json(result.session);
  });

  app.post('/api/smartshell/handoff', async (req, res) => {
    const result = await authenticateWithSmartShell(req.body);
    if (!result.ok) {
      res.status(result.status).json({error: result.error});
      return;
    }
    const rawCount = Number((req.body as Record<string, unknown> | undefined)?.count ?? 1);
    const count = Number.isInteger(rawCount) ? Math.min(5, Math.max(1, rawCount)) : 1;
    const handoffCodes: string[] = [];
    for (let i = 0; i < count; i++) {
      handoffCodes.push(
        createHandoffCode({
          accessToken: result.session.access_token,
          refreshToken: result.session.refresh_token,
          expiresIn: result.session.expires_in,
          accountMode: result.session.accountMode,
          loginName: result.session.loginName,
          companyId: result.session.companyId,
          endpointKey: result.session.endpointKey,
        })
      );
    }
    res.json({handoffCode: handoffCodes[0], handoffCodes, expiresInSeconds: 60});
  });

  app.post('/api/smartshell/handoff-from-session', (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({error: 'Требуется авторизация (Bearer token).'});
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token || token.length < 10 || token.length > 8192) {
      res.status(401).json({error: 'Некорректный токен авторизации.'});
      return;
    }

    const {accountMode, loginName, companyId, count: rawCountInput} = (req.body ?? {}) as Record<
      string,
      unknown
    >;
    const mode: ServerAccountMode =
      accountMode === 'organization' || accountMode === 'client' ? accountMode : 'staff';
    const cleanLogin =
      typeof loginName === 'string' && loginName.trim().length > 0
        ? loginName.trim().slice(0, 128)
        : 'SmartShell';
    const cleanCompany =
      typeof companyId === 'string' && /^\d+$/.test(companyId.trim())
        ? companyId.trim()
        : undefined;
    const parsedCount = Number(rawCountInput ?? 1);
    const count = Number.isInteger(parsedCount) ? Math.min(5, Math.max(1, parsedCount)) : 1;

    const handoffCodes: string[] = [];
    for (let i = 0; i < count; i++) {
      handoffCodes.push(
        createHandoffCode({
          accessToken: token,
          refreshToken: null,
          expiresIn: 86400,
          accountMode: mode,
          loginName: cleanLogin,
          companyId: cleanCompany,
          endpointKey: 'billing',
        })
      );
    }
    res.json({handoffCode: handoffCodes[0], handoffCodes, expiresInSeconds: 60});
  });

  app.post('/api/smartshell/handoff/claim', (req, res) => {
    const {code} = (req.body ?? {}) as Record<string, unknown>;
    if (typeof code !== 'string' || code.length < 16 || code.length > 128) {
      res.status(400).json({error: 'Некорректный код быстрого входа.'});
      return;
    }

    const entry = handoffStore.get(code);
    handoffStore.delete(code);

    if (!entry || entry.handoffExpiresAt < Date.now()) {
      res.status(401).json({error: 'Код быстрого входа недействителен или уже использован.'});
      return;
    }

    res.json({
      access_token: entry.accessToken,
      refresh_token: entry.refreshToken,
      expires_in: entry.expiresIn,
      accountMode: entry.accountMode,
      loginName: entry.loginName,
      companyId: entry.companyId,
      endpointKey: entry.endpointKey,
    });
  });

  app.post('/api/smartshell/graphql', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({error: 'Требуется авторизация (Bearer token).'});
      return;
    }

    const token = authHeader.slice(7).trim();
    if (!token || token.length > 8192) {
      res.status(401).json({error: 'Некорректный токен авторизации.'});
      return;
    }

    const {query, variables, endpointKey} = req.body ?? {};
    if (typeof query !== 'string' || query.trim().length === 0 || query.length > 32768) {
      res.status(400).json({error: 'Некорректный GraphQL-запрос.'});
      return;
    }

    if (
      variables !== undefined &&
      variables !== null &&
      (typeof variables !== 'object' || Array.isArray(variables))
    ) {
      res.status(400).json({error: 'Поле variables должно быть JSON-объектом.'});
      return;
    }

    const endpoint = resolveEndpoint(endpointKey);

    try {
      const {status, body} = await forwardGraphQL(
        endpoint,
        {
          query,
          variables: (variables as Record<string, unknown> | undefined) ?? undefined,
        },
        token
      );
      res.status(status).json(body);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Превышено время ожидания ответа от GraphQL API SmartShell.'
          : 'Ошибка соединения с GraphQL API SmartShell.';
      res.status(502).json({errors: [{message}]});
    }
  });

  app.post('/api/telemetry/report', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const agentAuth = getValidatedRemoteAgent(req);
    let forcedHostId: number | undefined;

    if (agentAuth) {
      agentAuth.agent.lastSeenAt = Date.now();
      forcedHostId = agentAuth.agent.hostId;
    } else if (isRemoteAgentRevokedForUninstall(req)) {
      res.status(410).json({uninstall: true, error: 'Агент отменён и удалён администратором.'});
      return;
    } else {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({error: 'Требуется авторизация (Bearer token).'});
        return;
      }
      const token = authHeader.slice(7).trim();
      if (!token || token.length < 10 || token.length > 8192) {
        res.status(401).json({error: 'Некорректный токен авторизации.'});
        return;
      }
      const verification = await verifySmartShellBearer(token);
      if (verification.status === 'unavailable') {
        res.status(502).json({error: verification.message});
        return;
      }
      if (verification.status === 'invalid') {
        res.status(401).json({error: 'Токен SmartShell не прошёл проверку.'});
        return;
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawHostId = Number(body.hostId);
    const hostId = forcedHostId ?? (Number.isInteger(rawHostId) && rawHostId > 0 ? rawHostId : undefined);
    const rawAlias = typeof body.hostAlias === 'string' ? body.hostAlias.trim().slice(0, 64) : '';
    const hostAlias = /^[a-zA-Z0-9._ -]+$/.test(rawAlias) ? rawAlias : undefined;

    if (!hostId && !hostAlias) {
      res.status(400).json({error: 'Укажите hostId или корректное имя ПК (hostAlias).'});
      return;
    }

    const clampTemp = (val: unknown): number | undefined => {
      if (val === undefined || val === null || val === '') return undefined;
      const n = Number(val);
      if (!Number.isFinite(n) || n < -20 || n > 150) return undefined;
      return Math.round(n * 10) / 10;
    };
    const clampPct = (val: unknown): number | undefined => {
      if (val === undefined || val === null || val === '') return undefined;
      const n = Number(val);
      if (!Number.isFinite(n)) return undefined;
      return Math.min(100, Math.max(0, Math.round(n)));
    };

    const rawDisks = Array.isArray(body.disks) ? body.disks.slice(0, 16) : [];
    const disks: TelemetryDiskEntry[] = [];
    for (const item of rawDisks) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Record<string, unknown>;
      const rawLetter = typeof d.letter === 'string' ? d.letter.trim().slice(0, 16) : '';
      if (!/^[A-Za-z0-9:/_\\-]{1,16}$/.test(rawLetter)) continue;
      const usedPct = clampPct(d.usedPct);
      const ioPct = clampPct(d.ioPct);
      const usedGb = Number.isFinite(Number(d.usedGb)) && Number(d.usedGb) >= 0 ? Math.round(Number(d.usedGb) * 10) / 10 : undefined;
      const totalGb = Number.isFinite(Number(d.totalGb)) && Number(d.totalGb) > 0 ? Math.round(Number(d.totalGb) * 10) / 10 : undefined;
      disks.push({letter: rawLetter, usedPct, ioPct, usedGb, totalGb});
    }

    const cleanHwText = (val: unknown, maxLen = 128): string | undefined => {
      if (typeof val !== 'string') return undefined;
      const trimmed = val.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
      return trimmed.length > 0 ? trimmed : undefined;
    };
    const clampPosInt = (val: unknown, max: number): number | undefined => {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0 || n > max) return undefined;
      return Math.round(n);
    };
    const clampPosFloat = (val: unknown, max: number): number | undefined => {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0 || n > max) return undefined;
      return Math.round(n * 10) / 10;
    };

    const gpuNameRaw = cleanHwText(body.gpuName, 96) ?? '';
    const gpuName = gpuNameRaw.length > 0 ? gpuNameRaw : undefined;

    let hardware: HardwareSpecs | undefined;
    if (body.hardware && typeof body.hardware === 'object') {
      const hw = body.hardware as Record<string, unknown>;
      const storageRaw = Array.isArray(hw.storage) ? hw.storage.slice(0, 12) : [];
      const storage = storageRaw
        .map((s) => cleanHwText(s, 140))
        .filter((s): s is string => Boolean(s));
      const parsedHw: HardwareSpecs = {
        cpuName: cleanHwText(hw.cpuName, 128),
        cpuCores: clampPosInt(hw.cpuCores, 512),
        cpuThreads: clampPosInt(hw.cpuThreads, 1024),
        gpuName: cleanHwText(hw.gpuName, 128) ?? gpuName,
        gpuVramGb: clampPosFloat(hw.gpuVramGb, 512),
        ramTotalGb: clampPosFloat(hw.ramTotalGb, 4096),
        ramDetail: cleanHwText(hw.ramDetail, 128),
        motherboard: cleanHwText(hw.motherboard, 128),
        storage: storage.length > 0 ? storage : undefined,
        osName: cleanHwText(hw.osName, 128),
        resolution: cleanHwText(hw.resolution, 64),
        verifiedAt: Date.now(),
      };
      if (
        parsedHw.cpuName ||
        parsedHw.gpuName ||
        parsedHw.ramTotalGb ||
        parsedHw.motherboard ||
        parsedHw.storage
      ) {
        hardware = parsedHw;
      }
    }

    pruneTelemetryStore();
    while (telemetryStore.size >= 500) {
      const oldest = telemetryStore.keys().next().value;
      if (!oldest) break;
      telemetryStore.delete(oldest);
    }

    const key = hostId ? `id:${hostId}` : `alias:${hostAlias!.toLowerCase()}`;
    if (hardware) {
      while (hardwareSpecsStore.size >= 500 && !hardwareSpecsStore.has(key)) {
        const oldest = hardwareSpecsStore.keys().next().value;
        if (!oldest) break;
        hardwareSpecsStore.delete(oldest);
      }
      hardwareSpecsStore.set(key, {hostId, hostAlias, hardware});
      saveHardwareSpecs();
    }
    const storedHw = hardware ?? hardwareSpecsStore.get(key)?.hardware;
    const entry: TelemetryReportEntry = {
      key,
      hostId,
      hostAlias,
      cpuTemp: clampTemp(body.cpuTemp),
      gpuTemp: clampTemp(body.gpuTemp),
      gpuName: gpuName ?? storedHw?.gpuName,
      diskTemp: clampTemp(body.diskTemp),
      disks,
      hardware: storedHw,
      updatedAt: Date.now(),
    };
    telemetryStore.set(key, entry);
    res.json({ok: true, key});
  });

  app.get('/api/telemetry/hosts', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({error: 'Требуется авторизация (Bearer token).'});
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token || token.length < 10 || token.length > 8192) {
      res.status(401).json({error: 'Некорректный токен авторизации.'});
      return;
    }
    const verification = await verifySmartShellBearer(token);
    if (verification.status === 'unavailable') {
      res.status(502).json({error: verification.message});
      return;
    }
    if (verification.status === 'invalid') {
      res.status(401).json({error: 'Токен SmartShell не прошёл проверку.'});
      return;
    }
    pruneTelemetryStore();
    const merged = new Map<string, TelemetryReportEntry>();
    for (const [k, hwEntry] of hardwareSpecsStore.entries()) {
      merged.set(k, {
        key: k,
        hostId: hwEntry.hostId,
        hostAlias: hwEntry.hostAlias,
        gpuName: hwEntry.hardware.gpuName,
        disks: [],
        hardware: hwEntry.hardware,
        updatedAt: hwEntry.hardware.verifiedAt ?? 0,
      });
    }
    for (const [k, entry] of telemetryStore.entries()) {
      merged.set(k, {
        ...entry,
        hardware: entry.hardware ?? hardwareSpecsStore.get(k)?.hardware,
      });
    }
    res.json({items: Array.from(merged.values())});
  });

  app.post('/api/moderation/agent-token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostId = Number(body.hostId);
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({error: 'Укажите корректный ID станции.'});
      return;
    }
    if (!Array.isArray(body.words) || body.words.length === 0 || body.words.length > 50) {
      res.status(400).json({error: 'Добавьте от 1 до 50 слов для локального распознавания.'});
      return;
    }
    const words = new Set<string>();
    for (const rawWord of body.words) {
      if (
        typeof rawWord !== 'string' ||
        rawWord.trim().length === 0 ||
        rawWord.trim().length > 64 ||
        /[\u0000-\u001f]/.test(rawWord)
      ) {
        res.status(400).json({error: 'Словарь содержит некорректное слово.'});
        return;
      }
      words.add(rawWord.trim().toLocaleLowerCase('ru-RU'));
    }

    pruneVoiceModerationData();
    while (voiceAgentTokens.size >= 500) {
      const oldest = voiceAgentTokens.keys().next().value;
      if (!oldest) break;
      voiceAgentTokens.delete(oldest);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 12 * 60 * 60_000;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    voiceAgentTokens.set(tokenHash, {hostId, words, expiresAt, lastEventAt: 0});
    res.status(201).json({token, expiresAt});
  });

  app.post('/api/moderation/events', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const matchedWord = typeof body.matchedWord === 'string'
      ? body.matchedWord.trim().toLocaleLowerCase('ru-RU')
      : '';
    if (!matchedWord || matchedWord.length > 64 || /[\u0000-\u001f]/.test(matchedWord)) {
      res.status(400).json({error: 'Некорректное слово события.'});
      return;
    }

    const now = Date.now();
    // Accept the unified single-station agent key first.
    const unifiedAuth = getValidatedRemoteAgent(req);
    if (unifiedAuth) {
      const hostId = unifiedAuth.agent.hostId;
      const lastAt = remoteModerationLastEventAt.get(hostId) ?? 0;
      if (now - lastAt < 5000) {
        res.status(429).json({error: 'Слишком частые события от агента.'});
        return;
      }
      remoteModerationLastEventAt.set(hostId, now);
      const event: VoiceModerationEvent = {
        id: crypto.randomUUID(),
        hostId,
        matchedWord,
        occurredAt: new Date(now).toISOString(),
      };
      voiceModerationEvents.push(event);
      pruneVoiceModerationData(now);
      res.status(201).json({event});
      return;
    }
    if (isRemoteAgentRevokedForUninstall(req)) {
      res.status(410).json({uninstall: true, error: 'Агент отменён и удалён администратором.'});
      return;
    }

    const token = bearerTokenFromHeader(req.headers.authorization);
    if (!token || token.length < 32) {
      res.status(401).json({error: 'Требуется действующий код агента.'});
      return;
    }
    pruneVoiceModerationData();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const agent = voiceAgentTokens.get(tokenHash);
    if (!agent) {
      res.status(401).json({error: 'Код агента истёк или больше не действует.'});
      return;
    }

    const hostId = Number(body.hostId);
    if (hostId !== agent.hostId || !agent.words.has(matchedWord)) {
      res.status(400).json({error: 'Событие не соответствует станции или словарю агента.'});
      return;
    }
    if (now - agent.lastEventAt < 5000) {
      res.status(429).json({error: 'Слишком частые события от агента.'});
      return;
    }
    agent.lastEventAt = now;
    const event: VoiceModerationEvent = {
      id: crypto.randomUUID(),
      hostId: agent.hostId,
      matchedWord,
      occurredAt: new Date(now).toISOString(),
    };
    voiceModerationEvents.push(event);
    pruneVoiceModerationData(now);
    res.status(201).json({event});
  });

  app.post('/api/moderation/agent-token/revoke', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = bearerTokenFromHeader(req.headers.authorization);
    if (!token || token.length < 32) {
      res.status(401).json({error: 'Требуется действующий код агента.'});
      return;
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    if (!voiceAgentTokens.delete(tokenHash)) {
      res.status(401).json({error: 'Код агента истёк или больше не действует.'});
      return;
    }
    res.json({ok: true});
  });

  app.get('/api/moderation/events', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    pruneVoiceModerationData();
    res.json({
      items: [...voiceModerationEvents]
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
        .slice(0, 100),
    });
  });

  // ---------------------------------------------------------------------------
  // Remote Client PC Screen Viewer & Input Control Relay (Single-Station Agent)
  // ---------------------------------------------------------------------------
  app.post('/api/remote/agent-token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostId = Number(body.hostId);
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({error: 'Укажите корректный ID станции.'});
      return;
    }

    pruneRemoteData();
    // Revoke previous active agent tokens bound to the same hostId
    for (const [existingHash, entry] of remoteAgentTokens.entries()) {
      if (entry.hostId === hostId) remoteAgentTokens.delete(existingHash);
    }
    while (remoteAgentTokens.size >= 2000) {
      const oldest = remoteAgentTokens.keys().next().value;
      if (!oldest) break;
      remoteAgentTokens.delete(oldest);
    }

    const persistent = body.persistent !== false;
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = persistent ? null : Date.now() + 4 * 60 * 60_000;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    remoteAgentTokens.set(tokenHash, {hostId, expiresAt, lastSeenAt: 0, persistent});
    saveRemoteAgentTokens();
    res.status(201).json({token, hostId, expiresAt, persistent});
  });

  app.post('/api/remote/agent-token/revoke', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const agentAuth = getValidatedRemoteAgent(req);
    if (agentAuth) {
      remoteAgentTokens.delete(agentAuth.hash);
      remoteSessions.delete(agentAuth.agent.hostId);
      if (body.uninstallRemote === true) {
        recordUninstallHash(agentAuth.hash);
      }
      saveRemoteAgentTokens();
      res.json({ok: true});
      return;
    }
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const hostId = Number(body.hostId);
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({error: 'Укажите корректный ID станции.'});
      return;
    }
    const shouldUninstall = body.uninstallRemote !== false;
    let revokedCount = 0;
    for (const [existingHash, entry] of remoteAgentTokens.entries()) {
      if (entry.hostId === hostId) {
        remoteAgentTokens.delete(existingHash);
        if (shouldUninstall) recordUninstallHash(existingHash);
        revokedCount += 1;
      }
    }
    remoteModerationLastEventAt.delete(hostId);
    remoteSessions.delete(hostId);
    saveRemoteAgentTokens();
    res.json({ok: true, revokedCount, uninstallRemote: shouldUninstall});
  });

  app.post('/api/remote/agent-token/revoke-all', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const shouldUninstall = body.uninstallRemote !== false;
    pruneRemoteData();

    const revokedCount = remoteAgentTokens.size;
    const activeSessionsCleared = remoteSessions.size;
    const voiceTokensCleared = voiceAgentTokens.size;

    if (shouldUninstall) {
      for (const existingHash of remoteAgentTokens.keys()) {
        recordUninstallHash(existingHash);
      }
    }
    remoteAgentTokens.clear();
    remoteSessions.clear();
    remoteModerationLastEventAt.clear();
    voiceAgentTokens.clear();
    saveRemoteAgentTokens();

    res.json({
      ok: true,
      revokedCount,
      activeSessionsCleared,
      voiceTokensCleared,
      uninstallRemote: shouldUninstall,
    });
  });

  app.get('/api/remote/hosts', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    pruneRemoteData();
    const items = Array.from(remoteSessions.values()).map((s) => ({
      hostId: s.hostId,
      width: s.width,
      height: s.height,
      updatedAt: s.updatedAt,
      pendingCommands: s.commandQueue.length,
    }));
    const registeredHostIds = Array.from(
      new Set(Array.from(remoteAgentTokens.values()).map((t) => t.hostId))
    );
    res.json({
      items,
      registeredAgentsCount: registeredHostIds.length,
      registeredHostIds,
    });
  });

  app.post('/api/remote/frame', express.json({limit: '2mb'}), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const agentAuth = getValidatedRemoteAgent(req);
    if (!agentAuth) {
      if (isRemoteAgentRevokedForUninstall(req)) {
        res.status(410).json({uninstall: true, error: 'Агент отменён и удалён администратором.'});
        return;
      }
      res.status(401).json({error: 'Требуется действующий код агента экрана.'});
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawFrame = typeof body.frame === 'string' ? body.frame.trim() : '';
    let frameDataUrl = '';
    if (JPEG_DATA_URL_RE.test(rawFrame)) {
      frameDataUrl = rawFrame;
    } else if (RAW_BASE64_RE.test(rawFrame) && rawFrame.length >= 64) {
      frameDataUrl = `data:image/jpeg;base64,${rawFrame}`;
    } else {
      res.status(400).json({error: 'Некорректный формат кадра JPEG.'});
      return;
    }
    if (frameDataUrl.length > 1_900_000) {
      res.status(413).json({error: 'Кадр превышает допустимый размер.'});
      return;
    }

    const width = Number(body.width);
    const height = Number(body.height);
    const safeWidth = Number.isInteger(width) && width >= 1 && width <= 7680 ? width : 1280;
    const safeHeight = Number.isInteger(height) && height >= 1 && height <= 4320 ? height : 720;

    pruneRemoteData();
    const now = Date.now();
    agentAuth.agent.lastSeenAt = now;

    let entry = remoteSessions.get(agentAuth.agent.hostId);
    if (!entry) {
      while (remoteSessions.size >= 500) {
        const oldest = remoteSessions.keys().next().value;
        if (oldest === undefined) break;
        remoteSessions.delete(oldest);
      }
      entry = {
        hostId: agentAuth.agent.hostId,
        frameDataUrl,
        width: safeWidth,
        height: safeHeight,
        updatedAt: now,
        commandQueue: [],
      };
      remoteSessions.set(agentAuth.agent.hostId, entry);
    } else {
      entry.frameDataUrl = frameDataUrl;
      entry.width = safeWidth;
      entry.height = safeHeight;
      entry.updatedAt = now;
    }

    res.json({ok: true, pendingCommands: entry.commandQueue.length});
  });

  app.get('/api/remote/frame/:hostId', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const hostId = Number(req.params.hostId);
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({error: 'Некорректный ID станции.'});
      return;
    }
    pruneRemoteData();
    const entry = remoteSessions.get(hostId);
    if (!entry) {
      res.json({active: false, hostId});
      return;
    }
    res.json({
      active: true,
      hostId: entry.hostId,
      frameDataUrl: entry.frameDataUrl,
      width: entry.width,
      height: entry.height,
      updatedAt: entry.updatedAt,
      pendingCommands: entry.commandQueue.length,
    });
  });

  app.post('/api/remote/control', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostId = Number(body.hostId);
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({error: 'Некорректный ID станции.'});
      return;
    }
    pruneRemoteData();
    const entry = remoteSessions.get(hostId);
    if (!entry) {
      res.status(404).json({error: 'Агент экрана на этой станции сейчас не в сети.'});
      return;
    }

    const type = typeof body.type === 'string' ? body.type : '';
    const clampNorm = (v: unknown): number | null => {
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return Math.min(1, Math.max(0, Math.round(n * 10000) / 10000));
    };

    const ts = Date.now();
    const id = crypto.randomUUID();
    let cmd: RemoteControlCommand | null = null;

    if (type === 'mouse_move') {
      const x = clampNorm(body.x);
      const y = clampNorm(body.y);
      if (x === null || y === null) {
        res.status(400).json({error: 'Некорректные координаты указателя.'});
        return;
      }
      cmd = {id, type, x, y, ts};
    } else if (type === 'mouse_click') {
      const x = clampNorm(body.x);
      const y = clampNorm(body.y);
      const button = typeof body.button === 'string' ? body.button : 'left';
      if (x === null || y === null || !REMOTE_BUTTONS.has(button)) {
        res.status(400).json({error: 'Некорректные параметры клика.'});
        return;
      }
      cmd = {id, type, x, y, button: button as 'left' | 'right' | 'middle', ts};
    } else if (type === 'mouse_dblclick') {
      const x = clampNorm(body.x);
      const y = clampNorm(body.y);
      if (x === null || y === null) {
        res.status(400).json({error: 'Некорректные координаты двойного клика.'});
        return;
      }
      cmd = {id, type, x, y, ts};
    } else if (type === 'mouse_wheel') {
      const rawDelta = Number(body.delta);
      if (!Number.isFinite(rawDelta)) {
        res.status(400).json({error: 'Некорректное значение прокрутки.'});
        return;
      }
      const delta = Math.max(-1200, Math.min(1200, Math.round(rawDelta)));
      cmd = {id, type, delta, ts};
    } else if (type === 'hotkey') {
      const key = typeof body.key === 'string' ? body.key : '';
      if (!REMOTE_HOTKEYS.has(key as RemoteHotkey)) {
        res.status(400).json({error: 'Недопустимая клавиша или комбинация.'});
        return;
      }
      cmd = {id, type, key: key as RemoteHotkey, ts};
    } else if (type === 'text') {
      const rawText = typeof body.text === 'string' ? body.text : '';
      const cleaned = rawText.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, 200);
      if (!cleaned) {
        res.status(400).json({error: 'Текст для ввода пуст.'});
        return;
      }
      cmd = {id, type, text: cleaned, ts};
    } else if (type === 'block_input') {
      const rawSec = Number(body.seconds);
      if (!Number.isFinite(rawSec) || rawSec < 0 || rawSec > 60) {
        res.status(400).json({error: 'Укажите длительность блокировки от 0 до 60 сек.'});
        return;
      }
      cmd = {id, type, seconds: Math.round(rawSec), ts};
    } else if (type === 'monitor_off') {
      const rawSec = Number(body.seconds ?? 5);
      if (!Number.isFinite(rawSec) || rawSec < 1 || rawSec > 30) {
        res.status(400).json({error: 'Укажите длительность отключения монитора от 1 до 30 сек.'});
        return;
      }
      cmd = {id, type, seconds: Math.round(rawSec), ts};
    } else {
      res.status(400).json({error: 'Неизвестная команда управления.'});
      return;
    }

    // Deduplicate trailing mouse_move to keep queue crisp
    if (cmd.type === 'mouse_move' && entry.commandQueue.length > 0) {
      const last = entry.commandQueue[entry.commandQueue.length - 1];
      if (last && last.type === 'mouse_move') {
        entry.commandQueue[entry.commandQueue.length - 1] = cmd;
        res.json({ok: true, queued: entry.commandQueue.length});
        return;
      }
    }

    if (entry.commandQueue.length >= 40) {
      entry.commandQueue.shift();
    }
    entry.commandQueue.push(cmd);
    res.json({ok: true, queued: entry.commandQueue.length});
  });

  app.get('/api/remote/commands', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const agentAuth = getValidatedRemoteAgent(req);
    if (!agentAuth) {
      if (isRemoteAgentRevokedForUninstall(req)) {
        res.status(410).json({uninstall: true, error: 'Агент отменён и удалён администратором.'});
        return;
      }
      res.status(401).json({error: 'Требуется действующий код агента экрана.'});
      return;
    }
    agentAuth.agent.lastSeenAt = Date.now();
    const entry = remoteSessions.get(agentAuth.agent.hostId);
    if (!entry || entry.commandQueue.length === 0) {
      res.json({commands: []});
      return;
    }
    const commands = entry.commandQueue.splice(0, entry.commandQueue.length);
    res.json({commands});
  });

  // ---------------------------------------------------------------------------
  // Sber QR / Acquiring Proxy Routes (Secrets stay strictly in process.env)
  // ---------------------------------------------------------------------------
  app.get('/api/payments/sber/config', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;
    const cfg = getSberConfig();
    res.json({
      acquiringConfigured: cfg.acquiringConfigured,
      merchantUrlConfigured: cfg.merchantUrlConfigured,
      merchantUrl: cfg.merchantUrl ?? undefined,
    });
  });

  app.post('/api/payments/sber/create', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      res.status(400).json({error: 'Укажите сумму оплаты от 1 до 1 000 000 ₽.'});
      return;
    }
    const description = typeof body.description === 'string'
      ? body.description.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200)
      : 'Оплата услуг компьютерного клуба';
    const orderNumber = `SD-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    const cfg = getSberConfig();
    if (cfg.acquiringConfigured) {
      const amountKopeks = Math.round(amount * 100);
      const returnUrlBase = isSafeHttpsExternalUrl(process.env.APP_URL || '');
      const params = new URLSearchParams({
        orderNumber,
        amount: String(amountKopeks),
        currency: '643',
        description: description || 'Оплата услуг клуба',
      });
      if (returnUrlBase) {
        params.set('returnUrl', `${returnUrlBase}?tab=payments&sberOrder=${encodeURIComponent(orderNumber)}`);
        params.set('failUrl', `${returnUrlBase}?tab=payments&sberFail=1`);
      }

      try {
        const reg = await callSberRest('/payment/rest/register.do', params);
        const errorCode = Number(reg.data.errorCode ?? 0);
        const orderId = typeof reg.data.orderId === 'string' ? reg.data.orderId : '';
        const formUrlRaw = typeof reg.data.formUrl === 'string' ? reg.data.formUrl : '';
        const formUrl = formUrlRaw ? isSafeHttpsExternalUrl(formUrlRaw) : null;

        if (!reg.ok || errorCode !== 0 || !orderId || !formUrl) {
          const msg =
            typeof reg.data.errorMessage === 'string'
              ? reg.data.errorMessage
              : 'Шлюз Сбер вернул ошибку при создании заказа.';
          res.status(502).json({error: msg});
          return;
        }

        // Try fetching dynamic SBP/Sber QR payload if enabled on merchant terminal
        let qrPayload: string | null = null;
        try {
          const qrParams = new URLSearchParams({
            mdOrder: orderId,
            qrHeight: '320',
            qrWidth: '320',
          });
          const qrResp = await callSberRest('/payment/sbp/c2b/qr/dynamic/get.do', qrParams);
          if (qrResp.ok && typeof qrResp.data.payload === 'string' && qrResp.data.payload.trim()) {
            const safePayload = qrResp.data.payload.trim();
            if (isSafeHttpsExternalUrl(safePayload)) {
              qrPayload = safePayload;
            }
          }
        } catch {
          // Fallback to formUrl for QR rendering if dynamic SBP QR endpoint is not enabled
        }

        res.json({
          mode: 'sber_api',
          orderId,
          orderNumber,
          amount,
          formUrl,
          qrPayload: qrPayload ?? formUrl,
        });
        return;
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error && err.name === 'AbortError'
              ? 'Превышено время ожидания ответа от шлюза Сбер.'
              : 'Не удалось связаться со шлюзом Сбер эквайринга.',
        });
        return;
      }
    }

    if (cfg.merchantUrl) {
      res.json({
        mode: 'merchant_link',
        orderId: orderNumber,
        orderNumber,
        amount,
        qrPayload: cfg.merchantUrl,
        formUrl: cfg.merchantUrl,
      });
      return;
    }

    res.status(503).json({
      configured: false,
      error:
        'Ключи Сбер API не настроены — задайте SBER_USERNAME и SBER_PASSWORD (или SBER_QR_MERCHANT_URL) в окружении сервера.',
    });
  });

  app.get('/api/payments/sber/status/:orderId', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!(await authorizeSmartShellRequest(req, res))) return;

    const orderId = String(req.params.orderId ?? '').trim();
    if (!SBER_ORDER_ID_RE.test(orderId)) {
      res.status(400).json({error: 'Некорректный идентификатор заказа.'});
      return;
    }

    const cfg = getSberConfig();
    if (!cfg.acquiringConfigured) {
      res.status(503).json({
        configured: false,
        error: 'Автопроверка статуса недоступна: ключи Сбер API не настроены на сервере.',
      });
      return;
    }

    try {
      const params = new URLSearchParams({orderId});
      const resp = await callSberRest('/payment/rest/getOrderStatusExtended.do', params);
      const errorCode = Number(resp.data.errorCode ?? 0);
      if (!resp.ok || errorCode !== 0) {
        const msg =
          typeof resp.data.errorMessage === 'string'
            ? resp.data.errorMessage
            : 'Не удалось получить статус заказа в Сбер.';
        res.status(502).json({error: msg});
        return;
      }
      const orderStatus = Number(resp.data.orderStatus ?? -1);
      let status: 'paid' | 'pending' | 'failed' = 'pending';
      if (orderStatus === 2 || orderStatus === 1) {
        status = orderStatus === 2 ? 'paid' : 'pending';
      } else if (orderStatus === 3 || orderStatus === 4 || orderStatus === 6) {
        status = 'failed';
      }
      const paidAmountKopeks = Number(resp.data.amount ?? 0);
      res.json({
        orderId,
        orderStatus,
        status,
        amountRub: Number.isFinite(paidAmountKopeks) ? paidAmountKopeks / 100 : undefined,
        description:
          typeof resp.data.actionCodeDescription === 'string'
            ? resp.data.actionCodeDescription
            : undefined,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'Превышено время ожидания ответа от Сбер.'
            : 'Ошибка соединения со шлюзом Сбер.',
      });
    }
  });

  if (!IS_PRODUCTION) {
    const {createServer: createViteServer} = await import('vite');
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? undefined : false,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) {
            next();
            return;
          }
          let patched = transformed.code;
          const tStart = patched.indexOf('const transport = normalizeModuleRunnerTransport(');
          const tEnd = patched.indexOf('let willUnload = false;', tStart);
          if (tStart !== -1 && tEnd !== -1) {
            patched =
              patched.slice(0, tStart) +
              'const transport = normalizeModuleRunnerTransport({ async send() {}, async invoke() { return { result: undefined }; }, async disconnect() {} });\n' +
              patched.slice(tEnd);
          }
          patched = patched.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in proxy preview mode */'
          );
          res.type('application/javascript').send(patched);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShellDeck companion server running on http://0.0.0.0:${PORT}`);
  });
}

createServer();
