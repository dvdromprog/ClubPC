import type {
  AuthSession,
  RemoteControlPayload,
  RemoteFrameResponse,
  RemoteSessionStatus,
} from '../types/smartshell';

export async function issueRemoteAgentToken(
  session: AuthSession,
  hostId: number,
  persistent = true
): Promise<{token: string; hostId: number; expiresAt: number | null; persistent: boolean}> {
  const response = await fetch('/api/remote/agent-token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({hostId, persistent}),
  });
  const data = (await response.json()) as {
    token?: string;
    hostId?: number;
    expiresAt?: number | null;
    persistent?: boolean;
    error?: string;
  };
  if (!response.ok || !data.token) {
    throw new Error(data.error || 'Не удалось создать код агента экрана.');
  }
  return {
    token: data.token,
    hostId: data.hostId ?? hostId,
    expiresAt: data.expiresAt === undefined ? null : data.expiresAt,
    persistent: Boolean(data.persistent ?? persistent),
  };
}

export async function revokeRemoteAgentToken(
  session: AuthSession,
  hostId: number,
  uninstallRemote = true
): Promise<void> {
  const response = await fetch('/api/remote/agent-token/revoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({hostId, uninstallRemote}),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'Не удалось отозвать код агента.');
  }
}

export async function revokeAllRemoteAgentTokens(
  session: AuthSession,
  uninstallRemote = true
): Promise<{
  revokedCount: number;
  activeSessionsCleared: number;
  voiceTokensCleared: number;
}> {
  const response = await fetch('/api/remote/agent-token/revoke-all', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({uninstallRemote}),
  });
  const data = (await response.json().catch(() => ({}))) as {
    revokedCount?: number;
    activeSessionsCleared?: number;
    voiceTokensCleared?: number;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось отменить и удалить агенты.');
  }
  return {
    revokedCount: Number(data.revokedCount ?? 0),
    activeSessionsCleared: Number(data.activeSessionsCleared ?? 0),
    voiceTokensCleared: Number(data.voiceTokensCleared ?? 0),
  };
}

export interface RemoteHostsOverview {
  items: RemoteSessionStatus[];
  registeredAgentsCount: number;
  registeredHostIds: number[];
}

export async function fetchRemoteHostsOverview(
  session: AuthSession
): Promise<RemoteHostsOverview> {
  const response = await fetch('/api/remote/hosts', {
    headers: {Authorization: `Bearer ${session.accessToken}`},
  });
  const data = (await response.json()) as {
    items?: RemoteSessionStatus[];
    registeredAgentsCount?: number;
    registeredHostIds?: number[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось получить статус агентов экрана.');
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const registeredHostIds = Array.isArray(data.registeredHostIds)
    ? data.registeredHostIds.filter((id): id is number => typeof id === 'number')
    : [];
  return {
    items,
    registeredAgentsCount:
      typeof data.registeredAgentsCount === 'number'
        ? data.registeredAgentsCount
        : registeredHostIds.length,
    registeredHostIds,
  };
}

export async function fetchRemoteHostsStatus(
  session: AuthSession
): Promise<RemoteSessionStatus[]> {
  const overview = await fetchRemoteHostsOverview(session);
  return overview.items;
}

export async function fetchRemoteFrame(
  session: AuthSession,
  hostId: number
): Promise<RemoteFrameResponse> {
  const response = await fetch(`/api/remote/frame/${hostId}`, {
    headers: {Authorization: `Bearer ${session.accessToken}`},
  });
  const data = (await response.json()) as RemoteFrameResponse & {error?: string};
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось получить кадр экрана.');
  }
  return data;
}

export async function sendRemoteControlCommand(
  session: AuthSession,
  payload: RemoteControlPayload
): Promise<void> {
  const response = await fetch('/api/remote/control', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'Не удалось отправить команду управления.');
  }
}

function escapePsSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

export interface UnifiedAgentPolicyConfig {
  blockInstallers?: boolean;
  blockBrowserDownloads?: boolean;
  autoAllowMicPolicy?: boolean;
  allowNotifications?: boolean;
  allowAutoplay?: boolean;
  allowCamera?: boolean;
  allowlist?: string[];
  moderationWords?: string[];
  autoMonitorOffOnViolation?: boolean;
}

export function generateRemoteScreenAgentPs1(params: {
  serverOrigin: string;
  hostId: number;
  hostLabel: string;
  agentToken: string;
  policies?: UnifiedAgentPolicyConfig;
  moderationWords?: string[];
  autoMonitorOffOnViolation?: boolean;
}): string {
  const safeOrigin = escapePsSingleQuoted(params.serverOrigin.replace(/\/+$/, ''));
  const safeLabel = escapePsSingleQuoted(params.hostLabel);
  const safeToken = escapePsSingleQuoted(params.agentToken);

  const policy = params.policies;
  const hasPolicies = Boolean(policy);
  const blockInstallers = policy?.blockInstallers ?? false;
  const blockDownloads = policy?.blockBrowserDownloads ?? false;
  const allowMic = policy?.autoAllowMicPolicy ?? false;
  const allowNotif = policy?.allowNotifications ?? false;
  const allowAutoplay = policy?.allowAutoplay ?? false;
  const allowCamera = policy?.allowCamera ?? false;
  const autoMonitorOffOnViolation = Boolean(
    params.autoMonitorOffOnViolation ?? policy?.autoMonitorOffOnViolation ?? false
  );
  const allowlistItems = Array.isArray(policy?.allowlist)
    ? policy.allowlist.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];
  const rawWords = params.moderationWords ?? policy?.moderationWords ?? [];
  const moderationWordsList = [...new Set(
    rawWords
      .filter((w): w is string => typeof w === 'string')
      .map((w) => w.trim().toLocaleLowerCase('ru-RU'))
      .filter((w) => w.length > 0 && w.length <= 64 && !/[\u0000-\u001f]/.test(w))
  )];

  const firefoxPerms: Record<string, unknown> = {};
  if (allowMic) {
    firefoxPerms.Microphone = {Allow: [params.serverOrigin.replace(/\/+$/, '')], BlockNewRequests: false};
  }
  if (allowNotif) {
    firefoxPerms.Notifications = {Allow: [params.serverOrigin.replace(/\/+$/, '')], BlockNewRequests: false};
  }
  if (allowAutoplay) {
    firefoxPerms.Autoplay = {Allow: [params.serverOrigin.replace(/\/+$/, '')], Default: 'allow-audio-video'};
  }
  if (allowCamera) {
    firefoxPerms.Camera = {Allow: [params.serverOrigin.replace(/\/+$/, '')], BlockNewRequests: false};
  }
  const hasFirefoxPolicy = Object.keys(firefoxPerms).length > 0 || blockDownloads;
  const firefoxJson = JSON.stringify(
    {
      policies: {
        ...(hasFirefoxPolicy ? {DisablePrivateBrowsing: true, DisableDeveloperTools: true} : {}),
        ...(Object.keys(firefoxPerms).length > 0 ? {Permissions: firefoxPerms} : {}),
        ...(blockDownloads
          ? {
              DownloadDirectory: '',
              PromptForDownloadLocation: false,
              DisableFirefoxAccounts: true,
            }
          : {}),
      },
    },
    null,
    2
  );

  const browserPolicyLists = [
    allowMic ? "'AudioCaptureAllowedUrls'" : null,
    allowNotif ? "'NotificationsAllowedForUrls'" : null,
    allowAutoplay ? "'AutoplayAllowlist'" : null,
    allowCamera ? "'VideoCaptureAllowedUrls'" : null,
  ].filter(Boolean);

  const policyBlock = hasPolicies
    ? `
  # Применяем политики Windows и браузеров для этой станции
  $clubOrigin = '${safeOrigin}'
  ${
    blockInstallers
      ? `New-Item -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Installer' -Force | Out-Null
  Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Installer' -Name 'DisableMSI' -Value 2 -Type DWord`
      : ''
  }
  ${
    blockDownloads
      ? `foreach ($bp in @('HKLM:\\SOFTWARE\\Policies\\Google\\Chrome','HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge','HKLM:\\SOFTWARE\\Policies\\YandexBrowser')) {
    New-Item -Path $bp -Force | Out-Null
    Set-ItemProperty -Path $bp -Name 'DownloadRestrictions' -Value 3 -Type DWord
  }`
      : ''
  }
  ${
    allowMic
      ? `foreach ($hive in @('HKLM:', 'HKCU:')) {
    $mp = "$hive\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone"
    New-Item -Path $mp -Force | Out-Null
    Set-ItemProperty -Path $mp -Name 'Value' -Value 'Allow' -Type String
  }`
      : ''
  }
  ${
    allowCamera
      ? `foreach ($hive in @('HKLM:', 'HKCU:')) {
    $cp = "$hive\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam"
    New-Item -Path $cp -Force | Out-Null
    Set-ItemProperty -Path $cp -Name 'Value' -Value 'Allow' -Type String
  }`
      : ''
  }
  ${
    browserPolicyLists.length > 0
      ? `$policyLists = @(${browserPolicyLists.join(', ')})
  foreach ($root in @('HKLM:\\SOFTWARE\\Policies\\Google\\Chrome','HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge','HKLM:\\SOFTWARE\\Policies\\YandexBrowser')) {
    foreach ($listName in $policyLists) {
      $fullPath = "$root\\$listName"
      New-Item -Path $fullPath -Force | Out-Null
      Set-ItemProperty -Path $fullPath -Name '1' -Value $clubOrigin -Type String
    }
  }`
      : ''
  }
  ${
    hasFirefoxPolicy
      ? `$ffPolicy = @'
${firefoxJson}
'@
  foreach ($ffDir in @("$env:ProgramFiles\\Mozilla Firefox", "\${env:ProgramFiles(x86)}\\Mozilla Firefox")) {
    if (Test-Path $ffDir) {
      $distDir = Join-Path $ffDir 'distribution'
      New-Item -Path $distDir -ItemType Directory -Force | Out-Null
      Set-Content -Path (Join-Path $distDir 'policies.json') -Value $ffPolicy -Encoding UTF8
    }
  }`
      : ''
  }
  ${
    allowlistItems.length > 0
      ? `$allowedList = @(${allowlistItems.map((a) => `'${escapePsSingleQuoted(a)}'`).join(', ')})
  Write-Host "Белый список учтён: $($allowedList.Count) записей." -ForegroundColor Cyan`
      : ''
  }`
    : '';

  return `# ShellDeck Unified PC Agent (Экран + Управление + Телеметрия + Политики + Автозапуск)
# Станция: ${safeLabel} (ID: ${params.hostId})
# 1) Запустите ОДИН РАЗ от имени администратора: агент применит политики, установится в Планировщик
#    заданий Windows и будет автоматически запускаться скрыто при каждом включении/входе на ПК.
# 2) Удалить автозапуск: powershell -ExecutionPolicy Bypass -File "C:\\ProgramData\\ShellDeck\\agent.ps1" -Uninstall
# Использует постоянный ключ только для этой станции (без пароля и без токена администратора).

param(
  [switch]$RunWorker,
  [switch]$Uninstall
)

$ErrorActionPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ServerUrl  = '${safeOrigin}'
$AgentToken = '${safeToken}'
$HostId     = ${params.hostId}
$MaxWidth   = 1280
$JpegQuality = 58
$IntervalMs = 450
$TelemetryIntervalSec = 8

$InstallDir  = 'C:\\ProgramData\\ShellDeck'
$InstallPath = Join-Path $InstallDir 'agent.ps1'
$TaskName    = 'ShellDeckAgent'

$Headers = @{
  'Authorization' = "Bearer $AgentToken"
  'Content-Type'  = 'application/json'
}

function Invoke-ShellDeckSelfUninstall {
  try {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  } catch {}
  try {
    if (Test-Path $InstallPath) { Remove-Item $InstallPath -Force -ErrorAction SilentlyContinue }
  } catch {}
  try {
    if ((Test-Path $InstallDir) -and -not (Get-ChildItem $InstallDir -Force -ErrorAction SilentlyContinue)) {
      Remove-Item $InstallDir -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}

if ($Uninstall) {
  try {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like "*$InstallPath*" -and $_.ProcessId -ne $PID } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Invoke-RestMethod -Uri "$ServerUrl/api/remote/agent-token/revoke" -Method Post -Headers $Headers -Body '{"uninstallRemote":false}' -TimeoutSec 3 | Out-Null
  } catch {}
  Invoke-ShellDeckSelfUninstall
  Write-Host "Агент ShellDeck удалён из автозагрузки." -ForegroundColor Yellow
  exit 0
}

if (-not $RunWorker) {
  # Проверяем права администратора для регистрации задачи для всех пользователей ПК
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    Write-Host "Запрашиваем права администратора для установки в автозагрузку..." -ForegroundColor Cyan
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-ExecutionPolicy Bypass -File \`"$PSCommandPath\`""
    exit 0
  }

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  if ($PSCommandPath -and ($PSCommandPath -ne $InstallPath)) {
    Copy-Item -Path $PSCommandPath -Destination $InstallPath -Force
  }
${policyBlock}

  # Останавливаем прошлую задачу, если была установлена ранее
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

  # Используем AtLogOn (интерактивная сессия) + сторожевой триггер каждые 5 мин (бессрочно)
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$InstallPath\`" -RunWorker"
  $triggerLogon = New-ScheduledTaskTrigger -AtLogOn
  $triggerWatchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -GroupId 'BUILTIN\\Users' -RunLevel Highest

  try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($triggerLogon, $triggerWatchdog) -Settings $settings -Principal $principal -Force | Out-Null
  } catch {
    # Fallback на текущего пользователя, если группа недоступна
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($triggerLogon, $triggerWatchdog) -Settings $settings -Force | Out-Null
  }

  Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Write-Host "Готово! Бессрочный агент ShellDeck установлен для ${safeLabel} (ID $HostId) и запущен." -ForegroundColor Green
  Write-Host "Он будет работать постоянно и автоматически перезапускаться после каждой перезагрузки, пока не будет удалён (-Uninstall)." -ForegroundColor Green
  Start-Sleep -Seconds 3
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellDeckNativeInput {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool BlockInput(bool fBlockIt);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    public const uint MOUSEEVENTF_MOVE = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    private const int HWND_BROADCAST = 0xffff;
    private const uint WM_SYSCOMMAND = 0x0112;
    private static readonly IntPtr SC_MONITORPOWER = (IntPtr)0xF170;
    public static void TurnOffMonitor() {
        PostMessage((IntPtr)HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, (IntPtr)2);
    }
    public static void WakeMonitor() {
        PostMessage((IntPtr)HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, (IntPtr)(-1));
        mouse_event(MOUSEEVENTF_MOVE, 0, 1, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_MOVE, 0, -1, 0, UIntPtr.Zero);
    }
}
"@

$script:AgentState = [hashtable]::Synchronized(@{
  InputUnlockAt = $null
  MonitorWakeAt = $null
})

$JpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$EncParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$EncParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$JpegQuality)

$script:CachedHardwareSpecs = $null
$script:LastHardwareSentAt = [DateTime]::MinValue

function Get-HardwareInventory {
  $cpuName = $null; $cpuCores = $null; $cpuThreads = $null
  try {
    $cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cpu) {
      $cpuName = ([string]$cpu.Name -replace '\s+', ' ').Trim()
      if ($cpu.NumberOfCores -gt 0) { $cpuCores = [int]$cpu.NumberOfCores }
      if ($cpu.NumberOfLogicalProcessors -gt 0) { $cpuThreads = [int]$cpu.NumberOfLogicalProcessors }
    }
  } catch {}

  $gpuName = $null; $gpuVramGb = $null
  try {
    if (Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue) {
      $nvInfo = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>$null | Select-Object -First 1
      if ($nvInfo -and $nvInfo.Contains(',')) {
        $np = $nvInfo.Split(',', 2)
        $gpuName = $np[0].Trim()
        $mb = 0.0
        if ([double]::TryParse($np[1].Trim(), [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$mb) -and $mb -gt 0) {
          $gpuVramGb = [math]::Round($mb / 1024.0, 1)
        }
      }
    }
  } catch {}
  if (-not $gpuName) {
    try {
      $gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -and $_.Name -notmatch 'Basic Display|Remote Desktop|RDP|Virtual|Parsec|Citrix' })
      if ($gpus.Count -eq 0) {
        $gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name })
      }
      # Предпочитаем дискретную карту NVIDIA / AMD перед встроенной графикой
      $bestGpu = $gpus | Sort-Object -Property @{ Expression = { if ($_.Name -match 'NVIDIA|GeForce|RTX|GTX|Radeon RX|AMD|Arc') { 0 } else { 1 } } } | Select-Object -First 1
      if ($bestGpu) {
        $gpuName = ([string]$bestGpu.Name -replace '\s+', ' ').Trim()
        if ($bestGpu.AdapterRAM -and [double]$bestGpu.AdapterRAM -gt 0) {
          $gpuVramGb = [math]::Round([double]$bestGpu.AdapterRAM / 1GB, 1)
        }
        # Читаем реальный объём VRAM из реестра (обходит лимит 4 ГБ у AdapterRAM)
        $regPaths = Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue
        foreach ($rp in $regPaths) {
          if ($rp.DriverDesc -and ($rp.DriverDesc -eq $bestGpu.Name) -and $null -ne $rp.'HardwareInformation.qwMemorySize') {
            $rawMem = $rp.'HardwareInformation.qwMemorySize'
            $qw = 0.0
            if ($rawMem -is [byte[]] -and $rawMem.Length -ge 8) {
              $qw = [double][BitConverter]::ToUInt64($rawMem, 0)
            } else {
              $qw = [double]$rawMem
            }
            if ($qw -gt 0) { $gpuVramGb = [math]::Round($qw / 1GB, 1) }
            break
          }
        }
      }
    } catch {}
  }

  $ramTotalGb = $null; $ramDetail = $null
  try {
    $sticks = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue)
    if ($sticks.Count -gt 0) {
      $totalBytes = ($sticks | Measure-Object -Property Capacity -Sum).Sum
      if ($totalBytes -gt 0) { $ramTotalGb = [math]::Round([double]$totalBytes / 1GB, 1) }
      $speeds = @($sticks | Where-Object { $_.ConfiguredClockSpeed -gt 0 } | Select-Object -ExpandProperty ConfiguredClockSpeed -Unique)
      if ($speeds.Count -eq 0) {
        $speeds = @($sticks | Where-Object { $_.Speed -gt 0 } | Select-Object -ExpandProperty Speed -Unique)
      }
      $memTypeCode = ($sticks | Select-Object -First 1).SMBIOSMemoryType
      $ddr = switch ([int]$memTypeCode) {
        24 { 'DDR3' }
        26 { 'DDR4' }
        34 { 'DDR5' }
        default { '' }
      }
      $parts = @()
      if ($ddr) { $parts += $ddr }
      $parts += "$($sticks.Count) шт."
      if ($speeds.Count -gt 0) { $parts += "$($speeds[0]) МГц" }
      $ramDetail = $parts -join ' · '
    } else {
      $cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($cs -and $cs.TotalPhysicalMemory -gt 0) {
        $ramTotalGb = [math]::Round([double]$cs.TotalPhysicalMemory / 1GB, 1)
      }
    }
  } catch {}

  $motherboard = $null
  try {
    $bb = Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($bb) {
      $m = ([string]$bb.Manufacturer).Trim()
      $p = ([string]$bb.Product).Trim()
      $full = ("$m $p" -replace '\s+', ' ').Trim()
      if ($full -and $full -notmatch 'To Be Filled|Default string') { $motherboard = $full }
    }
  } catch {}

  $storage = @()
  try {
    $pDisks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue)
    if ($pDisks.Count -gt 0) {
      foreach ($pd in $pDisks) {
        $sz = if ($pd.Size -gt 0) { "$([math]::Round([double]$pd.Size / 1GB)) ГБ" } else { '' }
        $mt = if ($pd.MediaType -and $pd.MediaType -ne 'Unspecified') { [string]$pd.MediaType } else { '' }
        $bus = if ($pd.BusType -and $pd.BusType -eq 'NVMe') { 'NVMe' } else { '' }
        $tag = (@($bus, $mt) | Where-Object { $_ }) -join ' '
        $name = ([string]$pd.FriendlyName -replace '\s+', ' ').Trim()
        $entry = (@($name, $tag, $sz) | Where-Object { $_ }) -join ' · '
        if ($entry) { $storage += $entry }
      }
    }
  } catch {}
  if ($storage.Count -eq 0) {
    try {
      Get-CimInstance Win32_DiskDrive -ErrorAction SilentlyContinue | ForEach-Object {
        $sz = if ($_.Size -gt 0) { "$([math]::Round([double]$_.Size / 1GB)) ГБ" } else { '' }
        $name = ([string]$_.Model -replace '\s+', ' ').Trim()
        $entry = (@($name, $sz) | Where-Object { $_ }) -join ' · '
        if ($entry) { $storage += $entry }
      }
    } catch {}
  }

  $osName = $null
  try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($os -and $os.Caption) { $osName = ([string]$os.Caption -replace '\s+', ' ').Trim() }
  } catch {}

  $resolution = $null
  try {
    $sc = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    if ($sc -and $sc.Width -gt 0) { $resolution = "$($sc.Width)x$($sc.Height)" }
  } catch {}

  return @{
    cpuName     = $cpuName
    cpuCores    = $cpuCores
    cpuThreads  = $cpuThreads
    gpuName     = $gpuName
    gpuVramGb   = $gpuVramGb
    ramTotalGb  = $ramTotalGb
    ramDetail   = $ramDetail
    motherboard = $motherboard
    storage     = $storage
    osName      = $osName
    resolution  = $resolution
  }
}

function Send-HardwareTelemetry {
  $gpuTemp = $null
  $gpuName = $null
  if (Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue) {
    $nv = & nvidia-smi --query-gpu=temperature.gpu,name --format=csv,noheader,nounits 2>$null | Select-Object -First 1
    if ($nv -and $nv.Contains(',')) {
      $parts = $nv.Split(',', 2)
      $tVal = 0.0
      if ([double]::TryParse($parts[0].Trim(), [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tVal)) { $gpuTemp = $tVal }
      $gpuName = $parts[1].Trim()
    }
  }

  $cpuTemp = $null
  try {
    $tz = Get-CimInstance -Namespace root/WMI -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($tz -and $tz.CurrentTemperature) {
      $cand = [math]::Round(($tz.CurrentTemperature - 2732) / 10.0, 1)
      if ($cand -ge 15 -and $cand -le 115) { $cpuTemp = $cand }
    }
  } catch {}
  if ($null -eq $cpuTemp) {
    try {
      foreach ($ns in @('root/LibreHardwareMonitor', 'root/OpenHardwareMonitor')) {
        $sensors = Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Temperature'" -ErrorAction SilentlyContinue
        if ($sensors) {
          $cpuSensor = $sensors | Where-Object { $_.Name -match 'CPU|Package|Core' } | Select-Object -First 1
          if ($cpuSensor -and $cpuSensor.Value) { $cpuTemp = [math]::Round([double]$cpuSensor.Value, 1) }
          if ($null -eq $gpuTemp) {
            $gpuSensor = $sensors | Where-Object { $_.Name -match 'GPU' } | Select-Object -First 1
            if ($gpuSensor -and $gpuSensor.Value) { $gpuTemp = [math]::Round([double]$gpuSensor.Value, 1) }
          }
          break
        }
      }
    } catch {}
  }

  $diskTemp = $null
  try {
    $rel = Get-StorageReliabilityCounter -ErrorAction SilentlyContinue | Where-Object { $_.Temperature -gt 0 } | Select-Object -First 1
    if ($rel -and $rel.Temperature) { $diskTemp = [double]$rel.Temperature }
  } catch {}

  $perfMap = @{}
  try {
    Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
      if ($_.Name -match '^[A-Za-z]:$') {
        $perfMap[$_.Name.ToUpper()] = [math]::Min(100, [math]::Max(0, [int]$_.PercentDiskTime))
      }
    }
  } catch {}

  $disks = @()
  Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    $sizeBytes = [double]$_.Size
    $freeBytes = [double]$_.FreeSpace
    if ($sizeBytes -gt 0) {
      $usedBytes = $sizeBytes - $freeBytes
      $usedPct = [math]::Round(($usedBytes / $sizeBytes) * 100)
      $drv = $_.DeviceID.ToUpper()
      $ioPct = if ($perfMap.ContainsKey($drv)) { $perfMap[$drv] } else { $null }
      $disks += @{
        letter  = $drv.TrimEnd(':')
        usedPct = $usedPct
        ioPct   = $ioPct
        usedGb  = [math]::Round($usedBytes / 1GB, 1)
        totalGb = [math]::Round($sizeBytes / 1GB, 1)
      }
    }
  }

  $nowHw = Get-Date
  if ($null -eq $script:CachedHardwareSpecs) {
    $script:CachedHardwareSpecs = Get-HardwareInventory
  }
  $includeHw = (($nowHw - $script:LastHardwareSentAt).TotalSeconds -ge 60)
  if (-not $gpuName -and $script:CachedHardwareSpecs -and $script:CachedHardwareSpecs.gpuName) {
    $gpuName = $script:CachedHardwareSpecs.gpuName
  }

  $telObj = @{
    hostId    = $HostId
    hostAlias = '${safeLabel}'
    cpuTemp   = $cpuTemp
    gpuTemp   = $gpuTemp
    gpuName   = $gpuName
    diskTemp  = $diskTemp
    disks     = $disks
  }
  if ($includeHw -and $script:CachedHardwareSpecs) {
    $telObj.hardware = $script:CachedHardwareSpecs
    $script:LastHardwareSentAt = $nowHw
  }
  $telPayload = $telObj | ConvertTo-Json -Depth 5 -Compress

  Invoke-RestMethod -Uri "$ServerUrl/api/telemetry/report" -Method Post -Headers $Headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($telPayload)) -TimeoutSec 5 | Out-Null
}

function Invoke-RemoteHotkey([string]$key) {
  switch ($key) {
    'esc'        { [System.Windows.Forms.SendKeys]::SendWait('{ESC}') }
    'enter'      { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
    'tab'        { [System.Windows.Forms.SendKeys]::SendWait('{TAB}') }
    'backspace'  { [System.Windows.Forms.SendKeys]::SendWait('{BS}') }
    'space'      { [System.Windows.Forms.SendKeys]::SendWait(' ') }
    'up'         { [System.Windows.Forms.SendKeys]::SendWait('{UP}') }
    'down'       { [System.Windows.Forms.SendKeys]::SendWait('{DOWN}') }
    'left'       { [System.Windows.Forms.SendKeys]::SendWait('{LEFT}') }
    'right'      { [System.Windows.Forms.SendKeys]::SendWait('{RIGHT}') }
    'alt_tab'    { [System.Windows.Forms.SendKeys]::SendWait('%{TAB}') }
    'win'        { [System.Windows.Forms.SendKeys]::SendWait('^{ESC}') }
    'task_mgr'   { Start-Process taskmgr.exe }
    'ctrl_alt_del' { Start-Process taskmgr.exe }
  }
}

function Escape-SendKeysText([string]$text) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $text.ToCharArray()) {
    switch ($ch) {
      '+' { [void]$sb.Append('{+}') }
      '^' { [void]$sb.Append('{^}') }
      '%' { [void]$sb.Append('{%}') }
      '~' { [void]$sb.Append('{~}') }
      '(' { [void]$sb.Append('{(}') }
      ')' { [void]$sb.Append('{)}') }
      '{' { [void]$sb.Append('{{}') }
      '}' { [void]$sb.Append('{}}') }
      '[' { [void]$sb.Append('{[}') }
      ']' { [void]$sb.Append('{]}') }
      default { [void]$sb.Append($ch) }
    }
  }
  return $sb.ToString()
}

function Apply-RemoteCommand($cmd, $bounds) {
  $t = [string]$cmd.type
  if ($t -eq 'block_input') {
    $secs = 0
    try { $secs = [int]$cmd.seconds } catch { $secs = 5 }
    if ($secs -le 0) {
      [ShellDeckNativeInput]::BlockInput($false) | Out-Null
      $script:AgentState.InputUnlockAt = $null
    } else {
      if ($secs -gt 60) { $secs = 60 }
      [ShellDeckNativeInput]::BlockInput($true) | Out-Null
      $script:AgentState.InputUnlockAt = (Get-Date).ToUniversalTime().AddSeconds($secs)
    }
    return
  } elseif ($t -eq 'monitor_off') {
    $secs = 5
    try { $secs = [int]$cmd.seconds } catch { $secs = 5 }
    if ($secs -lt 1) { $secs = 5 }
    if ($secs -gt 30) { $secs = 30 }
    [ShellDeckNativeInput]::TurnOffMonitor()
    $script:AgentState.MonitorWakeAt = (Get-Date).ToUniversalTime().AddSeconds($secs)
    return
  }
  if (-not $bounds) { return }
  if ($t -eq 'mouse_move') {
    $px = [int]($bounds.X + [double]$cmd.x * $bounds.Width)
    $py = [int]($bounds.Y + [double]$cmd.y * $bounds.Height)
    [ShellDeckNativeInput]::SetCursorPos($px, $py) | Out-Null
  } elseif ($t -eq 'mouse_click') {
    $px = [int]($bounds.X + [double]$cmd.x * $bounds.Width)
    $py = [int]($bounds.Y + [double]$cmd.y * $bounds.Height)
    [ShellDeckNativeInput]::SetCursorPos($px, $py) | Out-Null
    $btn = [string]$cmd.button
    if ($btn -eq 'right') {
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, [UIntPtr]::Zero)
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_RIGHTUP, 0, 0, 0, [UIntPtr]::Zero)
    } elseif ($btn -eq 'middle') {
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, [UIntPtr]::Zero)
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_MIDDLEUP, 0, 0, 0, [UIntPtr]::Zero)
    } else {
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
    }
  } elseif ($t -eq 'mouse_dblclick') {
    $px = [int]($bounds.X + [double]$cmd.x * $bounds.Width)
    $py = [int]($bounds.Y + [double]$cmd.y * $bounds.Height)
    [ShellDeckNativeInput]::SetCursorPos($px, $py) | Out-Null
    for ($i = 0; $i -lt 2; $i++) {
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
      [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
    }
  } elseif ($t -eq 'mouse_wheel') {
    [ShellDeckNativeInput]::mouse_event([ShellDeckNativeInput]::MOUSEEVENTF_WHEEL, 0, 0, [int]$cmd.delta, [UIntPtr]::Zero)
  } elseif ($t -eq 'hotkey') {
    Invoke-RemoteHotkey ([string]$cmd.key)
  } elseif ($t -eq 'text') {
    $safe = Escape-SendKeysText ([string]$cmd.text)
    if ($safe.Length -gt 0) {
      [System.Windows.Forms.SendKeys]::SendWait($safe)
    }
  }
}

Write-Host "ShellDeck PC Agent запущен для ${safeLabel} (ID $HostId): экран + управление + телеметрия + политики${moderationWordsList.length > 0 ? ' + контроль лексики' : ''}. Ctrl+C для остановки." -ForegroundColor Cyan

# Локальное неблокирующее распознавание лексики (не мешает экрану и телеметрии, если микрофона нет)
$speechRecognizer = $null
$speechWords = @(${moderationWordsList.map((w) => `'${escapePsSingleQuoted(w)}'`).join(', ')})
$lastSpeechSent = @{}
if ($speechWords.Count -gt 0) {
  try {
    Add-Type -AssemblyName System.Speech -ErrorAction Stop
    $culture = [System.Globalization.CultureInfo]::GetCultureInfo('ru-RU')
    $speechRecognizer = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
    $choices = New-Object System.Speech.Recognition.Choices
    foreach ($sw in $speechWords) { $choices.Add($sw) }
    $gb = New-Object System.Speech.Recognition.GrammarBuilder($culture)
    $gb.Append($choices)
    $speechRecognizer.LoadGrammar((New-Object System.Speech.Recognition.Grammar($gb)))
    $speechRecognizer.SetInputToDefaultAudioDevice()
    $eventMsg = @{
      ServerUrl      = $ServerUrl
      Headers        = $Headers
      HostId         = $HostId
      Words          = $speechWords
      LastSent       = $lastSpeechSent
      AutoMonitorOff = $${autoMonitorOffOnViolation ? 'true' : 'false'}
      State          = $script:AgentState
    }
    Register-ObjectEvent -InputObject $speechRecognizer -EventName 'SpeechRecognized' -SourceIdentifier 'ShellDeckVoiceMatch' -MessageData $eventMsg -Action {
      try {
        $res = $Event.SourceEventArgs.Result
        if (-not $res -or $res.Confidence -lt 0.70) { return }
        $m = $Event.MessageData
        $word = $res.Text.Trim().ToLowerInvariant()
        if ($m.Words -notcontains $word) { return }
        $nowUtc = [DateTimeOffset]::UtcNow
        if ($m.LastSent.ContainsKey($word) -and ($nowUtc - $m.LastSent[$word]).TotalSeconds -lt 15) { return }
        $m.LastSent[$word] = $nowUtc
        if ($m.AutoMonitorOff) {
          try {
            [ShellDeckNativeInput]::TurnOffMonitor()
            $m.State.MonitorWakeAt = (Get-Date).ToUniversalTime().AddSeconds(5)
          } catch {}
        }
        $mp = @{ hostId = $m.HostId; matchedWord = $word } | ConvertTo-Json -Compress
        Invoke-RestMethod -Uri "$($m.ServerUrl)/api/moderation/events" -Method Post -Headers $m.Headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($mp)) -TimeoutSec 4 | Out-Null
      } catch {}
    } | Out-Null
    $speechRecognizer.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  } catch {
    $speechRecognizer = $null
  }
}

$lastTelemetryAt = [DateTime]::MinValue

try {
  while ($true) {
    $now = Get-Date
    $nowUtcCheck = $now.ToUniversalTime()
    $backoffMs = $IntervalMs

    # Проверяем таймеры блокировки ввода и отключения монитора
    if ($script:AgentState.InputUnlockAt -and $nowUtcCheck -ge $script:AgentState.InputUnlockAt) {
      try { [ShellDeckNativeInput]::BlockInput($false) | Out-Null } catch {}
      $script:AgentState.InputUnlockAt = $null
    }
    if ($script:AgentState.MonitorWakeAt) {
      if ($nowUtcCheck -ge $script:AgentState.MonitorWakeAt) {
        try { [ShellDeckNativeInput]::WakeMonitor() } catch {}
        $script:AgentState.MonitorWakeAt = $null
      } else {
        try { [ShellDeckNativeInput]::TurnOffMonitor() } catch {}
      }
    }

    if (($now - $lastTelemetryAt).TotalSeconds -ge $TelemetryIntervalSec) {
      try {
        Send-HardwareTelemetry
        $lastTelemetryAt = $now
      } catch {
        $code = try { $_.Exception.Response.StatusCode.value__ } catch { 0 }
        if ($code -eq 410) {
          Invoke-ShellDeckSelfUninstall
          break
        }
        if ($code -eq 401) {
          # Не завершаем бессрочный агент: ждём восстановления ключа или сервера
          $backoffMs = 15000
        }
      }
    }

    $bmp = $null
    $gfx = $null
    $resized = $null
    $rg = $null
    $ms = $null
    $payload = $null
    $bounds = $null
    try {
      $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
      if ($bounds -and $bounds.Width -gt 0 -and $bounds.Height -gt 0) {
        $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        $gfx = [System.Drawing.Graphics]::FromImage($bmp)
        $gfx.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)

        $targetW = $bounds.Width
        $targetH = $bounds.Height
        $outBmp = $bmp
        if ($targetW -gt $MaxWidth) {
          $scale = $MaxWidth / [double]$targetW
          $targetW = $MaxWidth
          $targetH = [int][Math]::Round($bounds.Height * $scale)
          $resized = New-Object System.Drawing.Bitmap($targetW, $targetH)
          $rg = [System.Drawing.Graphics]::FromImage($resized)
          $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
          $rg.DrawImage($bmp, 0, 0, $targetW, $targetH)
          $outBmp = $resized
        }

        $ms = New-Object System.IO.MemoryStream
        $outBmp.Save($ms, $JpegCodec, $EncParams)
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        $payload = @{
          frame  = "data:image/jpeg;base64,$b64"
          width  = $targetW
          height = $targetH
        } | ConvertTo-Json -Compress
      }
    } catch {
      # Экран заблокирован, UAC или монитор выключен — продолжаем работу без остановки
      $payload = $null
    } finally {
      if ($ms) { $ms.Dispose() }
      if ($rg) { $rg.Dispose() }
      if ($resized) { $resized.Dispose() }
      if ($gfx) { $gfx.Dispose() }
      if ($bmp) { $bmp.Dispose() }
    }

    $shouldPollCommands = $false
    if ($payload) {
      try {
        $resp = Invoke-RestMethod -Uri "$ServerUrl/api/remote/frame" -Method Post -Headers $Headers -Body $payload -TimeoutSec 5
        if ($resp.pendingCommands -gt 0) {
          $shouldPollCommands = $true
        }
      } catch {
        $statusCode = try { $_.Exception.Response.StatusCode.value__ } catch { 0 }
        if ($statusCode -eq 410) {
          Invoke-ShellDeckSelfUninstall
          break
        }
        if ($statusCode -eq 401) {
          $backoffMs = 15000
        }
      }
    } else {
      $shouldPollCommands = $true
    }

    if ($shouldPollCommands -and $backoffMs -lt 15000) {
      try {
        $cmdResp = Invoke-RestMethod -Uri "$ServerUrl/api/remote/commands" -Method Get -Headers $Headers -TimeoutSec 4
        if ($cmdResp.commands) {
          foreach ($c in $cmdResp.commands) {
            try { Apply-RemoteCommand $c $bounds } catch {}
          }
        }
      } catch {
        $statusCode = try { $_.Exception.Response.StatusCode.value__ } catch { 0 }
        if ($statusCode -eq 410) {
          Invoke-ShellDeckSelfUninstall
          break
        }
        if ($statusCode -eq 401) {
          $backoffMs = 15000
        }
      }
    }

    Start-Sleep -Milliseconds $backoffMs
  }
} finally {
  if ($script:AgentState.InputUnlockAt) {
    try { [ShellDeckNativeInput]::BlockInput($false) | Out-Null } catch {}
    $script:AgentState.InputUnlockAt = $null
  }
  if ($script:AgentState.MonitorWakeAt) {
    try { [ShellDeckNativeInput]::WakeMonitor() } catch {}
    $script:AgentState.MonitorWakeAt = $null
  }
  if ($speechRecognizer) {
    try {
      Unregister-Event -SourceIdentifier 'ShellDeckVoiceMatch' -ErrorAction SilentlyContinue
      $speechRecognizer.RecognizeAsyncCancel()
      $speechRecognizer.Dispose()
    } catch {}
  }
  # Бессрочный ключ не отзывается при перезагрузке, выходе из Windows или перезапуске процесса.
  # Полное удаление выполняется только с флагом -Uninstall.
}
`;
}

export function downloadRemoteScreenAgentPs1(params: {
  serverOrigin: string;
  hostId: number;
  hostLabel: string;
  agentToken: string;
  policies?: UnifiedAgentPolicyConfig;
  moderationWords?: string[];
  autoMonitorOffOnViolation?: boolean;
}) {
  const script = generateRemoteScreenAgentPs1(params);
  const blob = new Blob([`\uFEFF${script}`], {type: 'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = params.hostLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `pc_${params.hostId}`;
  a.href = url;
  a.download = `shelldeck_agent_${safeName}.ps1`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
