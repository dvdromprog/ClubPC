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
  hostId: number
): Promise<void> {
  const response = await fetch('/api/remote/agent-token/revoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({hostId}),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'Не удалось отозвать код агента.');
  }
}

export async function fetchRemoteHostsStatus(
  session: AuthSession
): Promise<RemoteSessionStatus[]> {
  const response = await fetch('/api/remote/hosts', {
    headers: {Authorization: `Bearer ${session.accessToken}`},
  });
  const data = (await response.json()) as {items?: RemoteSessionStatus[]; error?: string};
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось получить статус агентов экрана.');
  }
  return Array.isArray(data.items) ? data.items : [];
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

export function generateRemoteScreenAgentPs1(params: {
  serverOrigin: string;
  hostId: number;
  hostLabel: string;
  agentToken: string;
}): string {
  const safeOrigin = escapePsSingleQuoted(params.serverOrigin.replace(/\/+$/, ''));
  const safeLabel = escapePsSingleQuoted(params.hostLabel);
  const safeToken = escapePsSingleQuoted(params.agentToken);

  return `# ShellDeck Unified PC Agent (Экран + Управление + Телеметрия + Автозапуск)
# Станция: ${safeLabel} (ID: ${params.hostId})
# 1) Запустите ОДИН РАЗ от имени администратора: агент установится в Планировщик заданий Windows
#    и будет автоматически запускаться скрыто при каждом включении/входе на ПК.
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

if ($Uninstall) {
  try {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Invoke-RestMethod -Uri "$ServerUrl/api/remote/agent-token/revoke" -Method Post -Headers $Headers -TimeoutSec 3 | Out-Null
  } catch {}
  if (Test-Path $InstallPath) { Remove-Item $InstallPath -Force -ErrorAction SilentlyContinue }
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

  # Останавливаем прошлую задачу, если была установлена ранее
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

  # Используем AtLogOn (интерактивная сессия пользователя), чтобы работали захват экрана и ввод мыши/клавиатуры
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$InstallPath\`" -RunWorker"
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
  $principal = New-ScheduledTaskPrincipal -GroupId 'BUILTIN\\Users' -RunLevel Highest

  try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  } catch {
    # Fallback на текущего пользователя, если группа недоступна
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  }

  Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Write-Host "Готово! Агент ShellDeck установлен для ${safeLabel} (ID $HostId) и запущен." -ForegroundColor Green
  Write-Host "Он будет автоматически запускаться после каждой перезагрузки ПК." -ForegroundColor Green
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
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
}
"@

$JpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$EncParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$EncParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$JpegQuality)

function Send-HardwareTelemetry {
  $gpuTemp = $null
  $gpuName = $null
  if (Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue) {
    $nv = & nvidia-smi --query-gpu=temperature.gpu,name --format=csv,noheader,nounits 2>$null | Select-Object -First 1
    if ($nv -and $nv.Contains(',')) {
      $parts = $nv.Split(',', 2)
      $tVal = 0
      if ([double]::TryParse($parts[0].Trim(), [ref]$tVal)) { $gpuTemp = $tVal }
      $gpuName = $parts[1].Trim()
    }
  }

  $cpuTemp = $null
  try {
    $tz = Get-CimInstance -Namespace root/WMI -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($tz -and $tz.CurrentTemperature) {
      $cpuTemp = [math]::Round(($tz.CurrentTemperature - 2732) / 10.0, 1)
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

  $telPayload = @{
    hostId    = $HostId
    hostAlias = '${safeLabel}'
    cpuTemp   = $cpuTemp
    gpuTemp   = $gpuTemp
    gpuName   = $gpuName
    diskTemp  = $diskTemp
    disks     = $disks
  } | ConvertTo-Json -Depth 4 -Compress

  Invoke-RestMethod -Uri "$ServerUrl/api/telemetry/report" -Method Post -Headers $Headers -Body $telPayload -TimeoutSec 5 | Out-Null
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

Write-Host "ShellDeck PC Agent запущен для ${safeLabel} (ID $HostId): экран + управление + телеметрия. Ctrl+C для остановки." -ForegroundColor Cyan

$lastTelemetryAt = [DateTime]::MinValue

try {
  while ($true) {
    $now = Get-Date
    if (($now - $lastTelemetryAt).TotalSeconds -ge $TelemetryIntervalSec) {
      try {
        Send-HardwareTelemetry
        $lastTelemetryAt = $now
      } catch {
        $code = $_.Exception.Response.StatusCode.value__
        if ($code -eq 401) {
          Write-Host "Код агента истёк или отозван администратором. Остановка." -ForegroundColor Yellow
          break
        }
      }
    }

    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $gfx.Dispose()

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
      $rg.Dispose()
      $bmp.Dispose()
      $outBmp = $resized
    }

    $ms = New-Object System.IO.MemoryStream
    $outBmp.Save($ms, $JpegCodec, $EncParams)
    $b64 = [Convert]::ToBase64String($ms.ToArray())
    $ms.Dispose()
    $outBmp.Dispose()

    $payload = @{
      frame  = "data:image/jpeg;base64,$b64"
      width  = $targetW
      height = $targetH
    } | ConvertTo-Json -Compress

    try {
      $resp = Invoke-RestMethod -Uri "$ServerUrl/api/remote/frame" -Method Post -Headers $Headers -Body $payload -TimeoutSec 5
      if ($resp.pendingCommands -gt 0) {
        $cmdResp = Invoke-RestMethod -Uri "$ServerUrl/api/remote/commands" -Method Get -Headers $Headers -TimeoutSec 4
        if ($cmdResp.commands) {
          foreach ($c in $cmdResp.commands) {
            Apply-RemoteCommand $c $bounds
          }
        }
      }
    } catch {
      $statusCode = $_.Exception.Response.StatusCode.value__
      if ($statusCode -eq 401) {
        Write-Host "Код агента истёк или отозван администратором. Остановка." -ForegroundColor Yellow
        break
      }
    }

    Start-Sleep -Milliseconds $IntervalMs
  }
} finally {
  # Не отзываем постоянный ключ при обычной перезагрузке ПК или выходе из Windows.
  # Отзыв выполняется только администратором из панели или с флагом -Uninstall.
}
`;
}

export function downloadRemoteScreenAgentPs1(params: {
  serverOrigin: string;
  hostId: number;
  hostLabel: string;
  agentToken: string;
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
