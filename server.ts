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

interface TelemetryReportEntry {
  key: string;
  hostId?: number;
  hostAlias?: string;
  cpuTemp?: number;
  gpuTemp?: number;
  gpuName?: string;
  diskTemp?: number;
  disks: TelemetryDiskEntry[];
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

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawHostId = Number(body.hostId);
    const hostId = Number.isInteger(rawHostId) && rawHostId > 0 ? rawHostId : undefined;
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

    const gpuNameRaw = typeof body.gpuName === 'string' ? body.gpuName.trim().slice(0, 96) : '';
    const gpuName = /^[a-zA-Z0-9 ._+()/-]+$/.test(gpuNameRaw) ? gpuNameRaw : undefined;

    pruneTelemetryStore();
    while (telemetryStore.size >= 500) {
      const oldest = telemetryStore.keys().next().value;
      if (!oldest) break;
      telemetryStore.delete(oldest);
    }

    const key = hostId ? `id:${hostId}` : `alias:${hostAlias!.toLowerCase()}`;
    const entry: TelemetryReportEntry = {
      key,
      hostId,
      hostAlias,
      cpuTemp: clampTemp(body.cpuTemp),
      gpuTemp: clampTemp(body.gpuTemp),
      gpuName,
      diskTemp: clampTemp(body.diskTemp),
      disks,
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
    res.json({items: Array.from(telemetryStore.values())});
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

    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostId = Number(body.hostId);
    const matchedWord = typeof body.matchedWord === 'string'
      ? body.matchedWord.trim().toLocaleLowerCase('ru-RU')
      : '';
    if (hostId !== agent.hostId || !agent.words.has(matchedWord)) {
      res.status(400).json({error: 'Событие не соответствует станции или словарю агента.'});
      return;
    }
    const now = Date.now();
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

  if (!IS_PRODUCTION) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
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
