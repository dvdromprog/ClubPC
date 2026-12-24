export type EndpointKey = 'billing';

export type AccountMode = 'staff' | 'organization' | 'client';

export interface AuthSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  endpointKey: EndpointKey;
  accountMode: AccountMode;
  loginName: string;
  companyId?: string;
}

export interface HostClientSession {
  id?: number;
  duration?: number;
  elapsed?: number;
  time_left?: number;
  started_at?: string;
  finished_at?: string;
  postpaid?: boolean;
  total_cost?: number;
}

export interface HostInfoSummary {
  processor?: string | null;
  ram?: string | null;
  video?: string | null;
  disc?: string | null;
  shell_version?: string | null;
}

export interface HostDiskInfo {
  letter: string;
  total: number;
  used: number;
}

export interface HostCountersSummary {
  cpu_temp?: number | string | null;
  disk_temp?: number | string | null;
  active_window?: string | null;
  disk_status?: HostDiskInfo[] | null;
}

export interface HardwareSpecs {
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

export interface LocalHardwareTelemetry {
  key: string;
  hostId?: number;
  hostAlias?: string;
  cpuTemp?: number;
  gpuTemp?: number;
  gpuName?: string;
  diskTemp?: number;
  disks: Array<{
    letter: string;
    usedPct?: number;
    ioPct?: number;
    usedGb?: number;
    totalGb?: number;
  }>;
  hardware?: HardwareSpecs;
  updatedAt: number;
}

export interface HostOverview {
  id: number;
  group_id?: number | null;
  type_id?: number | null;
  alias?: string | null;
  coord_x?: number | null;
  coord_y?: number | null;
  position?: number | null;
  in_service?: boolean;
  online?: boolean;
  locked?: boolean;
  ip_addr?: string | null;
  mac_addr?: string | null;
  dns_name?: string | null;
  comment?: string | null;
  device_has_changed?: boolean;
  admin_called_at?: string | null;
  shell_mode?: 'NORMAL' | 'DISABLED' | 'HIGH_ACCESS' | string | null;
  info?: HostInfoSummary | null;
  counters?: HostCountersSummary | null;
  user?: {
    id?: number;
    nickname?: string | null;
    login?: string | null;
  } | null;
  client_sessions?: HostClientSession[] | null;
}

export interface HostDetail extends HostOverview {
  last_online?: string | null;
}

export interface HostEventItem {
  id?: number | string | null;
  type?: string | null;
  timestamp?: string | null;
  created_at?: string | null;
  description?: string | null;
  settings?: Array<{
    alias?: string | null;
    value?: string | null;
  }> | null;
  initiator?: {
    id?: number;
    nickname?: string | null;
    login?: string | null;
  } | null;
  initiatorHost?: {
    id?: number;
    alias?: string | null;
  } | null;
}

export interface HostGroup {
  id: number;
  title?: string | null;
}

export interface BookingRecord {
  id: number;
  hosts?: number[] | null;
  client?: {
    id?: number;
    nickname?: string | null;
    login?: string | null;
  } | null;
  from?: string | null;
  to?: string | null;
  status?: string | null;
  startsIn?: number | null;
  group?: string | null;
}

export interface ClientRecord {
  id: number;
  uuid?: string | null;
  login?: string | null;
  nickname?: string | null;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  deposit?: number | null;
  bonus?: number | null;
  total_hours?: number | null;
  group?: {
    title?: string | null;
  } | null;
}

export interface GoodItem {
  id: number;
  title?: string | null;
  cost?: number | null;
  amount?: number | null;
}

export interface ServiceItem {
  id: number;
  title?: string | null;
  cost?: number | null;
}

export type ActiveTab =
  | 'hall'
  | 'bookings'
  | 'clients'
  | 'catalog'
  | 'payments'
  | 'policies'
  | 'shift'
  | 'console';

export type HostCommandAction =
  | 'SHUTDOWN'
  | 'REBOOT'
  | 'ALLOW_ADMIN_MODE'
  | 'DISABLE_SHELL'
  | 'SHOW_MESSAGE'
  | 'LOGOFF'
  | 'RUN';

export interface HostCommandTemplate {
  id: number;
  title: string;
  path: string;
  arguments?: string | null;
}

export interface ShiftChecklistItem {
  id: string;
  category: string;
  title: string;
  done: boolean;
  checkedAt?: string;
}

export interface HostNote {
  hostId: number;
  hostLabel: string;
  note: string;
  severity: 'info' | 'warning' | 'urgent';
  updatedAt: string;
}

export interface HostRuleProfile {
  rulesEnabled: boolean;
  blockInstallers: boolean;
  blockDownloads: boolean;
  autoAllowMic: boolean;
  profanityMonitor: boolean;
  lastAppliedAt?: string;
}

export interface RemoteSessionStatus {
  hostId: number;
  width: number;
  height: number;
  updatedAt: number;
  pendingCommands: number;
}

export interface RemoteFrameResponse {
  active: boolean;
  hostId: number;
  frameDataUrl?: string;
  width?: number;
  height?: number;
  updatedAt?: number;
  pendingCommands?: number;
}

export type RemoteHotkey =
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

export type RemoteControlPayload =
  | {hostId: number; type: 'mouse_move'; x: number; y: number}
  | {hostId: number; type: 'mouse_click'; x: number; y: number; button: 'left' | 'right' | 'middle'}
  | {hostId: number; type: 'mouse_dblclick'; x: number; y: number}
  | {hostId: number; type: 'mouse_wheel'; delta: number}
  | {hostId: number; type: 'hotkey'; key: RemoteHotkey}
  | {hostId: number; type: 'text'; text: string}
  | {hostId: number; type: 'block_input'; seconds: number}
  | {hostId: number; type: 'monitor_off'; seconds: number};

export interface SberConfigStatus {
  acquiringConfigured: boolean;
  merchantUrlConfigured: boolean;
  merchantUrl?: string;
}

export interface SberOrderResponse {
  mode: 'sber_api' | 'merchant_link';
  orderId: string;
  orderNumber: string;
  amount: number;
  formUrl: string;
  qrPayload: string;
}

export interface SberOrderStatusResponse {
  orderId: string;
  orderStatus: number;
  status: 'paid' | 'pending' | 'failed';
  amountRub?: number;
  description?: string;
}

export type SmartShellPaymentMethod = 'CARD' | 'CASH' | 'DEPOSIT' | 'BONUS' | 'CLOUD_PAYMENTS' | 'POST_PAY';
export type SmartShellPaymentItemType = 'DEPOSIT' | 'GOOD' | 'SERVICE';

export interface SbpTransactionResult {
  id: string;
  status?: string | null;
  amount?: number | null;
  sum?: number | null;
  label?: string | null;
  additional?: {
    public_id?: string | null;
    data?: string | null;
  } | null;
}

export interface SmartShellPaymentResult {
  id: number;
  sum?: number | null;
  payment_method?: string | null;
  created_at?: string | null;
}
