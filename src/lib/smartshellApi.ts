import type {
  AccountMode,
  AuthSession,
  BookingRecord,
  ClientRecord,
  EndpointKey,
  GoodItem,
  HostDetail,
  HostEventItem,
  HostGroup,
  HostOverview,
  LocalHardwareTelemetry,
  SberConfigStatus,
  SberOrderResponse,
  SberOrderStatusResponse,
  SbpTransactionResult,
  ServiceItem,
  SmartShellPaymentItemType,
  SmartShellPaymentMethod,
  SmartShellPaymentResult,
} from '../types/smartshell';

export interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{message?: string; extensions?: unknown}>;
}

export async function loginSmartShell(params: {
  login: string;
  password: string;
  companyId?: string;
  endpointKey: EndpointKey;
  accountMode: AccountMode;
}): Promise<AuthSession> {
  const response = await fetch('/api/smartshell/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(params),
  });

  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string | null;
    expires_in?: number;
    accountMode?: AccountMode;
    error?: string;
  };

  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error || 'Не удалось выполнить вход в SmartShell.');
  }

  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? null,
    expiresAt: Date.now() + (payload.expires_in ?? 86400) * 1000,
    endpointKey: params.endpointKey,
    accountMode: payload.accountMode ?? params.accountMode,
    loginName: params.login.trim(),
    companyId: params.companyId?.trim() || undefined,
  };
}

export async function createHandoffFromSession(
  session: AuthSession,
  count = 1
): Promise<{handoffCode: string; handoffCodes: string[]; expiresInSeconds: number}> {
  const safeCount = Number.isInteger(count) ? Math.min(5, Math.max(1, count)) : 1;
  const response = await fetch('/api/smartshell/handoff-from-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({
      accountMode: session.accountMode,
      loginName: session.loginName,
      companyId: session.companyId,
      count: safeCount,
    }),
  });
  const payload = (await response.json()) as {
    handoffCode?: string;
    handoffCodes?: string[];
    expiresInSeconds?: number;
    error?: string;
  };
  const codes = Array.isArray(payload.handoffCodes) && payload.handoffCodes.length > 0
    ? payload.handoffCodes
    : payload.handoffCode
      ? [payload.handoffCode]
      : [];
  if (!response.ok || codes.length === 0) {
    throw new Error(payload.error || 'Не удалось создать одноразовую ссылку входа.');
  }
  return {
    handoffCode: codes[0],
    handoffCodes: codes,
    expiresInSeconds: payload.expiresInSeconds ?? 60,
  };
}

export async function claimHandoffSession(code: string): Promise<AuthSession> {
  const response = await fetch('/api/smartshell/handoff/claim', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({code}),
  });
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string | null;
    expires_in?: number;
    accountMode?: AccountMode;
    loginName?: string;
    companyId?: string;
    endpointKey?: EndpointKey;
    error?: string;
  };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error || 'Не удалось выполнить автоматический вход по одноразовому коду.');
  }
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? null,
    expiresAt: Date.now() + (payload.expires_in ?? 86400) * 1000,
    endpointKey: payload.endpointKey ?? 'billing',
    accountMode: payload.accountMode ?? 'staff',
    loginName: payload.loginName || 'SmartShell',
    companyId: payload.companyId || undefined,
  };
}

export async function executeGraphQL<T = Record<string, unknown>>(params: {
  token: string;
  endpointKey: EndpointKey;
  query: string;
  variables?: Record<string, unknown>;
}): Promise<GraphQLResponse<T>> {
  const response = await fetch('/api/smartshell/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      query: params.query,
      variables: params.variables,
      endpointKey: params.endpointKey,
    }),
  });

  const result = (await response.json()) as GraphQLResponse<T> & {error?: string};
  if (!response.ok && result.error) {
    throw new Error(result.error);
  }
  return result;
}

function getFirstErrorMessage(result: GraphQLResponse<unknown>): string | null {
  if (result.errors && result.errors.length > 0) {
    return result.errors[0]?.message || 'Ошибка выполнения GraphQL-запроса.';
  }
  return null;
}

export async function fetchHostsOverview(
  token: string,
  endpointKey: EndpointKey
): Promise<HostOverview[]> {
  const query = `
    query hostsOverview {
      hostsOverview {
        id
        group_id
        type_id
        alias
        coord_x
        coord_y
        position
        in_service
        online
        locked
        ip_addr
        mac_addr
        dns_name
        comment
        device_has_changed
        admin_called_at
        shell_mode
        info {
          processor
          ram
          video
          disc
          shell_version
        }
        counters {
          cpu_temp
          disk_temp
          active_window
          disk_status {
            letter
            total
            used
          }
        }
        user {
          id
          nickname
          login
        }
        client_sessions {
          id
          duration
          elapsed
          time_left
          started_at
          finished_at
          postpaid
          total_cost
        }
      }
    }
  `;

  const res = await executeGraphQL<{hostsOverview?: HostOverview[]}>({
    token,
    endpointKey,
    query,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }

  return res.data?.hostsOverview ?? [];
}

export async function fetchHostGroups(
  token: string,
  endpointKey: EndpointKey
): Promise<HostGroup[]> {
  const query = `query hostGroups { hostGroups { id title } }`;
  const res = await executeGraphQL<{hostGroups?: HostGroup[]}>({
    token,
    endpointKey,
    query,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  const groups = res.data?.hostGroups;
  if (groups == null) return [];
  if (!Array.isArray(groups)) {
    throw new Error('SmartShell вернул некорректный список зон.');
  }
  return groups;
}

export async function fetchBookings(
  token: string,
  endpointKey: EndpointKey
): Promise<BookingRecord[]> {
  const query = `
    query getBookings {
      getBookings(first: 50, page: 1) {
        data {
          id
          hosts
          from
          to
          status
          startsIn
          group
          client {
            id
            nickname
            login
          }
        }
      }
    }
  `;

  const res = await executeGraphQL<{getBookings?: {data?: BookingRecord[]}}>({
    token,
    endpointKey,
    query,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }

  return res.data?.getBookings?.data ?? [];
}

export async function fetchClientBookings(
  token: string,
  endpointKey: EndpointKey
): Promise<BookingRecord[]> {
  const query = `
    query clientBookings {
      clientBookings {
        id
        hosts
        from
        to
        status
        startsIn
        group
      }
    }
  `;

  const res = await executeGraphQL<{clientBookings?: BookingRecord[]}>({
    token,
    endpointKey,
    query,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }

  return res.data?.clientBookings ?? [];
}

export async function fetchClientMe(
  token: string,
  endpointKey: EndpointKey
): Promise<ClientRecord | null> {
  const query = `
    query clientMe {
      clientMe {
        id
        uuid
        login
        nickname
        phone
        first_name
        last_name
        deposit
        bonus
        total_hours
        group {
          title
        }
      }
    }
  `;

  const res = await executeGraphQL<{clientMe?: ClientRecord | null}>({
    token,
    endpointKey,
    query,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }

  return res.data?.clientMe ?? null;
}

export async function createClubBooking(params: {
  token: string;
  endpointKey: EndpointKey;
  hosts: number[];
  client: number;
  from: string;
  to: string;
}): Promise<BookingRecord> {
  const mutation = `
    mutation createBooking {
      createBooking(input: {
        hosts: [${params.hosts.join(', ')}]
        client: ${params.client}
        from: ${JSON.stringify(params.from)}
        to: ${JSON.stringify(params.to)}
      }) {
        id
        hosts
        client {
          id
          nickname
        }
        from
        to
        status
        startsIn
        group
      }
    }
  `;

  const res = await executeGraphQL<{createBooking?: BookingRecord}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.createBooking) {
    throw new Error('Бронирование не было создано.');
  }
  return res.data.createBooking;
}

export async function startHostSession(params: {
  token: string;
  endpointKey: EndpointKey;
  userId: number;
  hostId: number;
  postPaid: boolean;
}): Promise<{id?: number; duration?: number; client?: {id?: number; nickname?: string | null} | null}> {
  const mutation = `
    mutation startClientSession {
      startClientSession(input: {
        user_id: ${params.userId}
        host_id: ${params.hostId}
        post_paid: ${params.postPaid}
      }) {
        id
        duration
        client {
          id
          nickname
        }
      }
    }
  `;

  const res = await executeGraphQL<{
    startClientSession?: {
      id?: number;
      duration?: number;
      client?: {id?: number; nickname?: string | null} | null;
    };
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.startClientSession) {
    throw new Error('Не удалось запустить клиентскую сессию.');
  }
  return res.data.startClientSession;
}

export async function fetchUserByUuid(
  token: string,
  endpointKey: EndpointKey,
  uuid: string
): Promise<ClientRecord | null> {
  const query = `
    query user {
      user(uuid: ${JSON.stringify(uuid.trim())}) {
        id
        uuid
        login
        nickname
        phone
        first_name
        last_name
        deposit
        bonus
        total_hours
        group {
          title
        }
      }
    }
  `;

  const res = await executeGraphQL<{user?: ClientRecord | null}>({
    token,
    endpointKey,
    query,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  return res.data?.user ?? null;
}

export async function setClientDeposit(params: {
  token: string;
  endpointKey: EndpointKey;
  clientUuid: string;
  value: number;
}): Promise<ClientRecord> {
  const mutation = `
    mutation setDeposit {
      setDeposit(input: {
        client_uuid: ${JSON.stringify(params.clientUuid.trim())}
        value: ${params.value}
      }) {
        id
        login
        nickname
      }
    }
  `;

  const res = await executeGraphQL<{setDeposit?: ClientRecord}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.setDeposit) {
    throw new Error('Не удалось обновить баланс клиента.');
  }
  return res.data.setDeposit;
}

export async function fetchGoods(token: string, endpointKey: EndpointKey): Promise<GoodItem[]> {
  const query = `
    query goods {
      goods {
        id
        title
        cost
        amount
      }
    }
  `;
  const res = await executeGraphQL<{goods?: GoodItem[]}>({token, endpointKey, query});
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  return res.data?.goods ?? [];
}

export async function fetchServices(token: string, endpointKey: EndpointKey): Promise<ServiceItem[]> {
  const query = `
    query services {
      services {
        id
        title
        cost
      }
    }
  `;
  const res = await executeGraphQL<{services?: ServiceItem[]}>({token, endpointKey, query});
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  return res.data?.services ?? [];
}

export async function fetchHostCommandTemplates(
  token: string,
  endpointKey: EndpointKey
): Promise<Array<{id: number; title: string; path: string; arguments?: string | null}>> {
  const query = `
    query hostCommandTemplates {
      hostCommandTemplates {
        id
        title
        path
        arguments
      }
    }
  `;
  const res = await executeGraphQL<{
    hostCommandTemplates?: Array<{id: number; title: string; path: string; arguments?: string | null}>;
  }>({token, endpointKey, query});
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  const templates = res.data?.hostCommandTemplates;
  if (templates == null) return [];
  if (!Array.isArray(templates)) {
    throw new Error('SmartShell вернул некорректный список шаблонов команд.');
  }
  return templates;
}

export async function sendHostPenalty(params: {
  token: string;
  endpointKey: EndpointKey;
  hostId: number;
  seconds: number;
}): Promise<{id: number; alias?: string | null; locked?: boolean}> {
  const mutation = `
    mutation penaltyHost {
      penaltyHost(input: {
        host_id: ${params.hostId}
        seconds: ${params.seconds}
      }) {
        id
        alias
        locked
      }
    }
  `;
  const res = await executeGraphQL<{
    penaltyHost?: {id: number; alias?: string | null; locked?: boolean};
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.penaltyHost) {
    throw new Error('Не удалось применить штраф к станции.');
  }
  return res.data.penaltyHost;
}

export async function sendHostsCommand(params: {
  token: string;
  endpointKey: EndpointKey;
  hostIds: number[];
  action:
    | 'SHUTDOWN'
    | 'REBOOT'
    | 'ALLOW_ADMIN_MODE'
    | 'DISABLE_SHELL'
    | 'SHOW_MESSAGE'
    | 'LOGOFF'
    | 'RUN'
    | 'SEND_LOGS';
  param?: string;
}): Promise<number> {
  const hostIds = params.hostIds.filter((id) => Number.isInteger(id) && id > 0);
  if (hostIds.length === 0) {
    throw new Error('Не выбраны корректные ID станций для команды.');
  }
  const paramPart =
    params.param !== undefined && params.param.trim().length > 0
      ? `, param: ${JSON.stringify(params.param.trim())}`
      : '';
  const mutation = `
    mutation createCommands {
      createCommands(input: {
        host_ids: [${hostIds.join(', ')}]
        action: ${params.action}${paramPart}
      }) {
        commands {
          id
          action
          status
        }
      }
    }
  `;
  const res = await executeGraphQL<{
    createCommands?: {commands?: Array<{id: number; action: string; status: string}>};
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  const commands = res.data?.createCommands?.commands;
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new Error('SmartShell не подтвердил отправку команды на станции.');
  }
  return commands.length;
}

export async function setHostServiceMode(params: {
  token: string;
  endpointKey: EndpointKey;
  hostId: number;
  value: boolean;
}): Promise<{id: number; in_service?: boolean}> {
  const mutation = `
    mutation setHostServiceMode {
      setHostServiceMode(id: ${params.hostId}, input: { value: ${params.value} }) {
        id
        in_service
      }
    }
  `;
  const res = await executeGraphQL<{
    setHostServiceMode?: {id: number; in_service?: boolean};
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.setHostServiceMode) {
    throw new Error('Не удалось переключить режим обслуживания.');
  }
  return res.data.setHostServiceMode;
}

export async function sendWakeHosts(params: {
  token: string;
  endpointKey: EndpointKey;
  hostIds: number[];
}): Promise<boolean> {
  const validIds = params.hostIds.filter((id) => Number.isInteger(id) && id > 0);
  if (validIds.length === 0) {
    throw new Error('Не выбраны корректные ID станций для включения.');
  }

  const isSingle = validIds.length === 1;
  const query = isSingle
    ? `mutation sendWakePacket($input: SendWakePacketInput!) {
        sendWakePacket(input: $input)
      }`
    : `mutation sendWakePackets($input: SendWakePacketsInput!) {
        sendWakePackets(input: $input)
      }`;

  const variables = isSingle
    ? {input: {host_id: validIds[0]}}
    : {input: {host_ids: validIds}};

  const res = await executeGraphQL<{
    sendWakePacket?: boolean;
    sendWakePackets?: boolean;
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query,
    variables,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }

  const ok = isSingle ? res.data?.sendWakePacket : res.data?.sendWakePackets;
  if (typeof ok !== 'boolean') {
    throw new Error('SmartShell не подтвердил отправку Wake-on-LAN пакета.');
  }
  if (!ok) {
    throw new Error('SmartShell отклонил отправку Wake-on-LAN пакета.');
  }
  return true;
}

export async function fetchHostDetails(
  token: string,
  endpointKey: EndpointKey,
  hostId: number
): Promise<HostDetail | null> {
  if (!Number.isInteger(hostId) || hostId <= 0) {
    throw new Error('Некорректный ID станции.');
  }
  const query = `
    query hostDetails($id: Int!) {
      host(id: $id) {
        id
        group_id
        position
        alias
        comment
        mac_addr
        ip_addr
        dns_name
        coord_x
        coord_y
        in_service
        online
        last_online
        locked
        shell_mode
        device_has_changed
        admin_called_at
        info {
          processor
          ram
          video
          disc
          shell_version
        }
        counters {
          cpu_temp
          disk_temp
          active_window
          disk_status {
            letter
            total
            used
          }
        }
        client_sessions {
          id
          duration
          elapsed
          time_left
          started_at
          finished_at
          postpaid
          total_cost
        }
      }
    }
  `;
  const res = await executeGraphQL<{host?: HostDetail | null}>({
    token,
    endpointKey,
    query,
    variables: {id: hostId},
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  return res.data?.host ?? null;
}

export async function fetchHostEvents(
  token: string,
  endpointKey: EndpointKey,
  hostId: number
): Promise<HostEventItem[]> {
  const query = `
    query eventList {
      eventList(first: 40, page: 1) {
        data {
          type
          timestamp
        }
      }
    }
  `;
  const res = await executeGraphQL<{eventList?: {data?: HostEventItem[]}}>({
    token,
    endpointKey,
    query,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    // EventListItem schema varies across SmartShell versions; avoid failing PC monitoring drawer.
    if (/Cannot query field|Unknown argument|Field .* doesn't exist|Validation/i.test(err)) {
      return [];
    }
    throw new Error(err);
  }
  const items = res.data?.eventList?.data;
  if (!Array.isArray(items)) return [];
  const filtered = items.some((ev) => ev.initiatorHost?.id !== undefined)
    ? items.filter((ev) => ev.initiatorHost?.id === hostId)
    : items;
  return filtered.slice(0, 15);
}

export async function stopHostClientSession(params: {
  token: string;
  endpointKey: EndpointKey;
  sessionId: number;
}): Promise<boolean> {
  if (!Number.isInteger(params.sessionId) || params.sessionId <= 0) {
    throw new Error('Некорректный ID сессии.');
  }
  const mutation = `
    mutation stopClientSession($id: Int!) {
      stopClientSession(id: $id) {
        id
        status
      }
    }
  `;
  const res = await executeGraphQL<{stopClientSession?: {id: number; status?: string}}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
    variables: {id: params.sessionId},
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.stopClientSession?.id) {
    throw new Error('SmartShell не подтвердил завершение сессии.');
  }
  return true;
}

export async function moveClientSessionHost(params: {
  token: string;
  endpointKey: EndpointKey;
  sessionId: number;
  targetHostId: number;
}): Promise<boolean> {
  if (!Number.isInteger(params.sessionId) || params.sessionId <= 0) {
    throw new Error('Некорректный ID сессии.');
  }
  if (!Number.isInteger(params.targetHostId) || params.targetHostId <= 0) {
    throw new Error('Выберите корректную целевую станцию.');
  }
  const mutation = `
    mutation changeClientSessionHost($id: Int!, $input: ChangeClientSessionHostInput!) {
      changeClientSessionHost(id: $id, input: $input) {
        id
        status
      }
    }
  `;
  const res = await executeGraphQL<{changeClientSessionHost?: {id: number; status?: string}}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
    variables: {id: params.sessionId, input: {host_id: params.targetHostId}},
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.changeClientSessionHost?.id) {
    throw new Error('SmartShell не подтвердил перенос сессии.');
  }
  return true;
}

interface IntrospectedTypeRef {
  kind?: string;
  name?: string | null;
  ofType?: IntrospectedTypeRef | null;
}

interface IntrospectedField {
  name: string;
  description?: string | null;
  args?: Array<{
    name: string;
    type: IntrospectedTypeRef;
  }>;
}

interface IntrospectedInputField {
  name: string;
  description?: string | null;
  type: IntrospectedTypeRef;
}

interface DiscoveredTimeMutation {
  name: string;
  usesInputObject: boolean;
  inputTypeName?: string;
  args: Array<{name: string; type: IntrospectedTypeRef}>;
  inputFields: IntrospectedInputField[];
  isAbsoluteSet: boolean;
}

const timeMutationCache = new Map<string, {resolved: DiscoveredTimeMutation | null; availableSessionMutations: string[]}>();

function unwrapTypeName(ref?: IntrospectedTypeRef | null): string {
  let cur: IntrospectedTypeRef | null | undefined = ref;
  for (let i = 0; i < 6 && cur; i++) {
    if (cur.name) return cur.name;
    cur = cur.ofType;
  }
  return '';
}

function isNonNullType(ref?: IntrospectedTypeRef | null): boolean {
  return ref?.kind === 'NON_NULL';
}

function formatGraphQLType(ref?: IntrospectedTypeRef | null): string {
  if (!ref) return '';
  if (ref.kind === 'NON_NULL') return `${formatGraphQLType(ref.ofType)}!`;
  if (ref.kind === 'LIST') return `[${formatGraphQLType(ref.ofType)}]`;
  return ref.name || '';
}

function mapTimeFieldValue(
  fieldName: string,
  description: string | null | undefined,
  typeName: string,
  mutationName: string,
  params: {
    hostId: number;
    sessionId?: number;
    userId?: number;
    minutes: number;
    currentDurationSec?: number;
  },
  isAbsoluteSet: boolean
): number | undefined {
  const lower = fieldName.toLowerCase();
  const isInt = typeName === 'Int' || typeName === 'ID';
  const isNumeric = typeName === 'Int' || typeName === 'Float';

  if (lower === 'host_id' || lower === 'hostid') {
    return isInt ? params.hostId : undefined;
  }
  if (
    lower === 'session_id' ||
    lower === 'client_session_id' ||
    lower === 'clientsessionid' ||
    (lower === 'id' && /session/i.test(mutationName))
  ) {
    return isInt && params.sessionId ? params.sessionId : undefined;
  }
  if (lower === 'id' && /host/i.test(mutationName)) {
    return isInt ? params.hostId : undefined;
  }
  if (lower === 'user_id' || lower === 'client_id' || lower === 'userid' || lower === 'clientid') {
    return isInt && params.userId ? params.userId : undefined;
  }
  if (!isNumeric) return undefined;

  const desc = (description || '').toLowerCase();
  const mentionsMinutes = /min|минут/.test(lower) || /minute|минут/.test(desc) || /minute/.test(mutationName.toLowerCase());
  const delta = mentionsMinutes ? params.minutes : params.minutes * 60;

  if (
    /second|sec|minute|min|duration|time|period|add_time|bonus_time|free_time|value|amount/.test(lower)
  ) {
    if (isAbsoluteSet && /duration|time/.test(lower)) {
      if (params.currentDurationSec === undefined) return undefined;
      return params.currentDurationSec + (mentionsMinutes ? params.minutes : params.minutes * 60);
    }
    return delta;
  }
  return undefined;
}

function canBuildMutationPayload(
  candidate: DiscoveredTimeMutation,
  params: {
    hostId: number;
    sessionId?: number;
    userId?: number;
    minutes: number;
    currentDurationSec?: number;
  }
): {ok: true; vars: Record<string, unknown>; argDefs: string[]; argPass: string[]} | {ok: false} {
  const vars: Record<string, unknown> = {};
  const argDefs: string[] = [];
  const argPass: string[] = [];
  let hasTimeArg = false;

  if (candidate.usesInputObject && candidate.inputTypeName) {
    const inputObj: Record<string, unknown> = {};
    for (const f of candidate.inputFields) {
      const val = mapTimeFieldValue(
        f.name,
        f.description,
        unwrapTypeName(f.type),
        candidate.name,
        params,
        candidate.isAbsoluteSet
      );
      if (val !== undefined) {
        inputObj[f.name] = val;
        if (/second|sec|minute|min|duration|time|period|value|amount/i.test(f.name)) {
          hasTimeArg = true;
        }
      } else if (isNonNullType(f.type)) {
        return {ok: false};
      }
    }
    if (!hasTimeArg) return {ok: false};
    const inputArg = candidate.args.find((a) => a.name === 'input');
    if (inputArg) {
      vars.input = inputObj;
      argDefs.push(`$input: ${formatGraphQLType(inputArg.type)}`);
      argPass.push(`input: $input`);
    }
    for (const a of candidate.args) {
      if (a.name === 'input') continue;
      const val = mapTimeFieldValue(
        a.name,
        undefined,
        unwrapTypeName(a.type),
        candidate.name,
        params,
        candidate.isAbsoluteSet
      );
      if (val !== undefined) {
        vars[a.name] = val;
        argDefs.push(`$${a.name}: ${formatGraphQLType(a.type)}`);
        argPass.push(`${a.name}: $${a.name}`);
      } else if (isNonNullType(a.type)) {
        return {ok: false};
      }
    }
    return {ok: true, vars, argDefs, argPass};
  }

  for (const a of candidate.args) {
    const val = mapTimeFieldValue(
      a.name,
      undefined,
      unwrapTypeName(a.type),
      candidate.name,
      params,
      candidate.isAbsoluteSet
    );
    if (val !== undefined) {
      vars[a.name] = val;
      argDefs.push(`$${a.name}: ${formatGraphQLType(a.type)}`);
      argPass.push(`${a.name}: $${a.name}`);
      if (/second|sec|minute|min|duration|time|period|value|amount/i.test(a.name)) {
        hasTimeArg = true;
      }
    } else if (isNonNullType(a.type)) {
      return {ok: false};
    }
  }
  if (!hasTimeArg) return {ok: false};
  return {ok: true, vars, argDefs, argPass};
}

async function discoverTimeMutation(params: {
  token: string;
  endpointKey: EndpointKey;
  hostId: number;
  sessionId?: number;
  userId?: number;
  minutes: number;
  currentDurationSec?: number;
}): Promise<{resolved: DiscoveredTimeMutation | null; availableSessionMutations: string[]}> {
  const cached = timeMutationCache.get(params.endpointKey);
  if (cached) return cached;

  const res = await executeGraphQL<{
    __type?: {fields?: IntrospectedField[]};
  }>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: `
      query DiscoverTimeMutation {
        __type(name: "Mutation") {
          fields {
            name
            description
            args {
              name
              type {
                kind
                name
                ofType {
                  kind
                  name
                  ofType {
                    kind
                    name
                  }
                }
              }
            }
          }
        }
      }
    `,
  });

  const fields = res.data?.__type?.fields ?? [];
  const availableSessionMutations = fields
    .map((f) => f.name)
    .filter((name) => /session|host|time|duration|bonus|free/i.test(name))
    .slice(0, 12);

  const excludeRe =
    /delete|remove|stop|finish|end|close|cancel|penalty|lock|block|shutdown|reboot|logoff|service|note|comment|command|booking|tariff|good|order|payment|deposit|price|cost|create|start|move|transfer|wake|change.*host/i;
  const includeRe =
    /(session|host).*(time|duration|minute|second|extend|prolong|compensat)|(time|duration|minute|second|extend|prolong|compensat).*(session|host)/i;

  const candidates = fields.filter(
    (f) => includeRe.test(f.name) && !excludeRe.test(f.name)
  );

  let resolved: DiscoveredTimeMutation | null = null;
  for (const field of candidates) {
    const args = field.args ?? [];
    const inputArg = args.find((a) => a.name === 'input');
    const inputTypeName = inputArg ? unwrapTypeName(inputArg.type) : '';
    let inputFields: IntrospectedInputField[] = [];
    if (inputArg && inputTypeName) {
      const typeRes = await executeGraphQL<{
        __type?: {inputFields?: IntrospectedInputField[]};
      }>({
        token: params.token,
        endpointKey: params.endpointKey,
        query: `
          query InspectTimeInput($name: String!) {
            __type(name: $name) {
              inputFields {
                name
                description
                type {
                  kind
                  name
                  ofType {
                    kind
                    name
                  }
                }
              }
            }
          }
        `,
        variables: {name: inputTypeName},
      });
      inputFields = typeRes.data?.__type?.inputFields ?? [];
    }

    const candidate: DiscoveredTimeMutation = {
      name: field.name,
      usesInputObject: Boolean(inputArg && inputFields.length > 0),
      inputTypeName: inputTypeName || undefined,
      args,
      inputFields,
      isAbsoluteSet: /^(set|update)/i.test(field.name),
    };
    const check = canBuildMutationPayload(candidate, params);
    if (check.ok) {
      resolved = candidate;
      break;
    }
  }

  const out = {resolved, availableSessionMutations};
  if (fields.length > 0) {
    timeMutationCache.set(params.endpointKey, out);
  }
  return out;
}

export async function addClientSessionMinutes(params: {
  token: string;
  endpointKey: EndpointKey;
  hostId: number;
  sessionId?: number;
  userId?: number;
  minutes: number;
  currentDurationSec?: number;
}): Promise<{mutationName: string; minutes: number}> {
  if (!Number.isInteger(params.hostId) || params.hostId <= 0) {
    throw new Error('Некорректный ID станции.');
  }
  if (!Number.isInteger(params.minutes) || params.minutes <= 0 || params.minutes > 1440) {
    throw new Error('Некорректное количество минут.');
  }

  const discovered = await discoverTimeMutation(params);
  if (!discovered.resolved) {
    const hints = discovered.availableSessionMutations.length > 0
      ? ` Доступные операции: ${discovered.availableSessionMutations.join(', ')}.`
      : '';
    throw new Error(
      `API SmartShell не предоставляет прямой метод добавления минут к сессии.${hints} Продлите время через пополнение депозита или панель SmartShell.`
    );
  }

  const built = canBuildMutationPayload(discovered.resolved, params);
  if (!built.ok) {
    throw new Error(
      `Для операции ${discovered.resolved.name} не хватает данных активной сессии.`
    );
  }

  const defs = built.argDefs.length > 0 ? `(${built.argDefs.join(', ')})` : '';
  const callArgs = built.argPass.length > 0 ? `(${built.argPass.join(', ')})` : '';
  const query = `
    mutation AddSessionMinutes${defs} {
      ${discovered.resolved.name}${callArgs} {
        id
      }
    }
  `;

  const res = await executeGraphQL<Record<string, unknown>>({
    token: params.token,
    endpointKey: params.endpointKey,
    query,
    variables: built.vars,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    // Retry once without selection set if the mutation returns a scalar (e.g. Boolean)
    if (/must not have a selection/i.test(err)) {
      const scalarRes = await executeGraphQL<Record<string, unknown>>({
        token: params.token,
        endpointKey: params.endpointKey,
        query: `mutation AddSessionMinutes${defs} { ${discovered.resolved.name}${callArgs} }`,
        variables: built.vars,
      });
      const scalarErr = getFirstErrorMessage(scalarRes);
      if (scalarErr) throw new Error(scalarErr);
      return {mutationName: discovered.resolved.name, minutes: params.minutes};
    }
    throw new Error(err);
  }

  return {mutationName: discovered.resolved.name, minutes: params.minutes};
}

export async function fetchLocalTelemetry(token: string): Promise<LocalHardwareTelemetry[]> {
  const response = await fetch('/api/telemetry/hosts', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const payload = (await response.json()) as {
    items?: LocalHardwareTelemetry[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error || `Не удалось загрузить телеметрию (HTTP ${response.status}).`);
  }
  if (!Array.isArray(payload.items)) {
    throw new Error('Сервер вернул некорректный список телеметрии.');
  }
  return payload.items;
}

export interface GraphQLTemplate {
  id: string;
  title: string;
  kind: 'Query' | 'Mutation';
  query: string;
  variables: string;
}

export const GRAPHQL_TEMPLATES: GraphQLTemplate[] = [
  {
    id: 'hosts',
    title: 'Обзор всех ПК (hostsOverview)',
    kind: 'Query',
    query: `query hostsOverview {
  hostsOverview {
    id
    group_id
    alias
    position
    coord_x
    coord_y
    in_service
    online
    user {
      id
      nickname
    }
  }
}`,
    variables: '{}',
  },
  {
    id: 'bookings',
    title: 'Бронирования (getBookings)',
    kind: 'Query',
    query: `query getBookings {
  getBookings(first: 25, page: 1) {
    data {
      id
      hosts
      from
      to
      status
      startsIn
      client {
        id
        nickname
      }
    }
  }
}`,
    variables: '{}',
  },
  {
    id: 'goods',
    title: 'Товары бара (goods)',
    kind: 'Query',
    query: `query goods {
  goods {
    id
    title
    cost
    amount
  }
}`,
    variables: '{}',
  },
  {
    id: 'services',
    title: 'Тарифы и услуги (services)',
    kind: 'Query',
    query: `query services {
  services {
    id
    title
    cost
  }
}`,
    variables: '{}',
  },
  {
    id: 'clientMe',
    title: 'Мой профиль игрока (clientMe)',
    kind: 'Query',
    query: `query clientMe {
  clientMe {
    id
    uuid
    login
    nickname
    deposit
    bonus
    total_hours
  }
}`,
    variables: '{}',
  },
  {
    id: 'introspection',
    title: 'Схема API (__schema)',
    kind: 'Query',
    query: `query IntrospectTypes {
  __schema {
    queryType {
      fields {
        name
        description
      }
    }
    mutationType {
      fields {
        name
        description
      }
    }
  }
}`,
    variables: '{}',
  },
];

// -----------------------------------------------------------------------------
// Sber QR & SmartShell Payments
// -----------------------------------------------------------------------------

export async function fetchSberConfigStatus(session: AuthSession): Promise<SberConfigStatus> {
  const response = await fetch('/api/payments/sber/config', {
    headers: {Authorization: `Bearer ${session.accessToken}`},
  });
  const data = (await response.json()) as SberConfigStatus & {error?: string};
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось проверить настройки Сбер QR.');
  }
  return {
    acquiringConfigured: Boolean(data.acquiringConfigured),
    merchantUrlConfigured: Boolean(data.merchantUrlConfigured),
    merchantUrl: data.merchantUrl,
  };
}

export async function createSberQrPayment(
  session: AuthSession,
  params: {amount: number; description: string}
): Promise<SberOrderResponse> {
  const response = await fetch('/api/payments/sber/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await response.json()) as SberOrderResponse & {error?: string};
  if (!response.ok || !data.qrPayload) {
    throw new Error(data.error || 'Не удалось сформировать QR-код Сбер.');
  }
  return data;
}

export async function checkSberQrStatus(
  session: AuthSession,
  orderId: string
): Promise<SberOrderStatusResponse> {
  const response = await fetch(`/api/payments/sber/status/${encodeURIComponent(orderId)}`, {
    headers: {Authorization: `Bearer ${session.accessToken}`},
  });
  const data = (await response.json()) as SberOrderStatusResponse & {error?: string};
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось проверить статус оплаты Сбер.');
  }
  return data;
}

export async function createSmartShellSbpTransaction(params: {
  token: string;
  endpointKey: EndpointKey;
  companyId: number;
  amount: number;
  phone?: string;
}): Promise<SbpTransactionResult> {
  const phoneField = params.phone?.trim()
    ? `phone: ${JSON.stringify(params.phone.trim())}`
    : '';
  const mutation = `
    mutation createSbpTransaction {
      createPaymentTransaction(
        type: MANAGER
        input: {
          company_id: ${Math.trunc(params.companyId)}
          service: SBP
          amount: ${params.amount}
          return_format: LINK
          ${phoneField}
        }
      ) {
        id
        status
        amount
        sum
        label
        additional {
          public_id
          data
        }
      }
    }
  `;

  const res = await executeGraphQL<{createPaymentTransaction?: SbpTransactionResult}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.createPaymentTransaction) {
    throw new Error('SmartShell не вернул данные транзакции СБП.');
  }
  return res.data.createPaymentTransaction;
}

export async function fetchPaymentTransactionStatus(params: {
  token: string;
  endpointKey: EndpointKey;
  id: string;
}): Promise<SbpTransactionResult | null> {
  const query = `
    query paymentTransaction {
      paymentTransaction(id: ${JSON.stringify(params.id)}) {
        id
        status
        amount
        sum
        label
        additional {
          public_id
          data
        }
      }
    }
  `;
  const res = await executeGraphQL<{paymentTransaction?: SbpTransactionResult | null}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query,
  });
  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  return res.data?.paymentTransaction ?? null;
}

export async function createSmartShellPayment(params: {
  token: string;
  endpointKey: EndpointKey;
  method: SmartShellPaymentMethod;
  itemType: SmartShellPaymentItemType;
  sum: number;
  entityId?: number;
  clientUuid?: string;
  comment?: string;
  externalId?: string;
  externalMethod?: string;
  idempotencyKey?: string;
}): Promise<SmartShellPaymentResult> {
  const entityField =
    params.itemType === 'DEPOSIT'
      ? ''
      : params.entityId && Number.isInteger(params.entityId)
        ? `id: ${params.entityId}`
        : '';
  const clientField = params.clientUuid?.trim()
    ? `client_uuid: ${JSON.stringify(params.clientUuid.trim())}`
    : '';
  const commentField = params.comment?.trim()
    ? `comment: ${JSON.stringify(params.comment.trim())}`
    : '';
  const idemField = params.idempotencyKey?.trim()
    ? `idempotency_key: ${JSON.stringify(params.idempotencyKey.trim())}`
    : '';
  const extField = params.externalId?.trim()
    ? `external_data: { external_id: ${JSON.stringify(params.externalId.trim())}, external_method: ${JSON.stringify(params.externalMethod || 'SBER_QR')} }`
    : '';

  const mutation = `
    mutation createPayment {
      createPayment(input: {
        method: ${params.method}
        ${clientField}
        ${commentField}
        ${idemField}
        ${extField}
        items: [{
          type: ${params.itemType}
          ${entityField}
          amount: 1
          sum: ${params.sum}
        }]
      }) {
        id
        sum
        payment_method
        created_at
      }
    }
  `;

  const res = await executeGraphQL<{createPayment?: SmartShellPaymentResult}>({
    token: params.token,
    endpointKey: params.endpointKey,
    query: mutation,
  });

  const err = getFirstErrorMessage(res);
  if (err) {
    throw new Error(err);
  }
  if (!res.data?.createPayment) {
    throw new Error('SmartShell не подтвердил проведение платежа.');
  }
  return res.data.createPayment;
}

