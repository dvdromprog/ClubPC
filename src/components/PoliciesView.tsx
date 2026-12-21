import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  CheckSquare,
  Download,
  Lock,
  MonitorOff,
  Plus,
  Power,
  Send,
  ShieldAlert,
  Trash2,
  Wrench,
} from 'lucide-react';
import {VoiceModerationPanel} from './VoiceModerationPanel';
import {
  createHandoffFromSession,
  sendHostPenalty,
  sendHostsCommand,
  sendWakeHosts,
  setHostServiceMode,
} from '../lib/smartshellApi';
import type {
  AuthSession,
  HostCommandAction,
  HostCommandTemplate,
  HostOverview,
  HostRuleProfile,
} from '../types/smartshell';

interface PoliciesViewProps {
  session: AuthSession | null;
  hosts: HostOverview[];
  templates: HostCommandTemplate[];
  hostRuleProfiles?: Record<number, HostRuleProfile>;
  onUpdateHostRule?: (hostId: number, patch: Partial<HostRuleProfile>) => void;
  onBulkUpdateHostRules?: (hostIds: number[], patch: Partial<HostRuleProfile>) => void;
  initialSubTab?: 'restrictions' | 'remote';
  onRefreshHosts: () => void;
}

const DEFAULT_ALLOWLIST = [
  'C:\\Program Files\\SmartShell\\*',
  'C:\\Program Files (x86)\\Steam\\*',
  'C:\\Games\\*',
  'discord.exe',
  'chrome.exe',
];

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PoliciesView: React.FC<PoliciesViewProps> = ({
  session,
  hosts,
  templates,
  hostRuleProfiles = {},
  onUpdateHostRule,
  onBulkUpdateHostRules,
  initialSubTab,
  onRefreshHosts,
}) => {
  const [subTab, setSubTab] = useState<'restrictions' | 'remote'>(
    initialSubTab === 'restrictions' ? 'restrictions' : 'remote'
  );

  // Shared Target Scope: all PCs, online PCs, or manual per-PC selection
  const [scopeMode, setScopeMode] = useState<'all' | 'online' | 'custom'>('all');
  const [customHostIds, setCustomHostIds] = useState<number[]>([]);

  // Remote commands & penalty state
  const [messageText, setMessageText] = useState('Предупреждение администратора: соблюдайте правила клуба.');
  const [penaltySeconds, setPenaltySeconds] = useState(5);
  const [selectedAction, setSelectedAction] = useState<HostCommandAction>('SHOW_MESSAGE');
  const [runParam, setRunParam] = useState('');
  const [cmdLoading, setCmdLoading] = useState(false);
  const [cmdFeedback, setCmdFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // Restrictions & automatic permissions builder state
  const [blockInstallers, setBlockInstallers] = useState(true);
  const [blockBrowserDownloads, setBlockBrowserDownloads] = useState(true);
  const [autoAllowMicPolicy, setAutoAllowMicPolicy] = useState(true);
  const [allowNotificationsPermission, setAllowNotificationsPermission] = useState(true);
  const [allowAutoplayPermission, setAllowAutoplayPermission] = useState(true);
  const [allowCameraPermission, setAllowCameraPermission] = useState(false);
  const [allowlist, setAllowlist] = useState<string[]>(DEFAULT_ALLOWLIST);
  const [newAllowedItem, setNewAllowedItem] = useState('');

  const [handoffLaunchUrl, setHandoffLaunchUrl] = useState<string | null>(null);
  const [browserHandoffUrls, setBrowserHandoffUrls] = useState<{
    chrome: string;
    firefox: string;
    edge: string;
  } | null>(null);
  const [selectedLaunchBrowsers, setSelectedLaunchBrowsers] = useState({
    chrome: true,
    firefox: true,
    edge: true,
  });
  const [alsoOpenSmartShellAdmin, setAlsoOpenSmartShellAdmin] = useState(true);
  const [rulesApplyLoading, setRulesApplyLoading] = useState(false);
  const [rulesApplyFeedback, setRulesApplyFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [copiedBrowserKey, setCopiedBrowserKey] = useState<'chrome' | 'firefox' | 'edge' | null>(null);
  const [batchLauncherBusy, setBatchLauncherBusy] = useState(false);
  const [handoffPreparing, setHandoffPreparing] = useState(false);
  const [handoffPrepareError, setHandoffPrepareError] = useState<string | null>(null);
  const handoffTimestampRef = useRef(0);

  const safeMicOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000';

  const effectiveHosts = useMemo(() => {
    if (scopeMode === 'all') return hosts;
    if (scopeMode === 'online') return hosts.filter((h) => h.online);
    return hosts.filter((h) => customHostIds.includes(h.id));
  }, [hosts, scopeMode, customHostIds]);

  const effectiveHostIds = useMemo(() => effectiveHosts.map((h) => h.id), [effectiveHosts]);

  const scopeSummaryLabel = useMemo(() => {
    if (scopeMode === 'all') return `Все ПК клуба (${effectiveHostIds.length})`;
    if (scopeMode === 'online') return `Все онлайн ПК (${effectiveHostIds.length})`;
    return `Выбранные ПК (${effectiveHostIds.length})`;
  }, [scopeMode, effectiveHostIds.length]);

  const toggleCustomHost = (id: number) => {
    setScopeMode('custom');
    setCustomHostIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const getRuleForHost = (hostId: number): HostRuleProfile =>
    hostRuleProfiles[hostId] ?? {
      rulesEnabled: true,
      blockInstallers: true,
      blockDownloads: true,
      autoAllowMic: true,
      profanityMonitor: true,
    };

  const enabledRuleHosts = useMemo(
    () => hosts.filter((h) => getRuleForHost(h.id).rulesEnabled),
    [hosts, hostRuleProfiles]
  );

  const handleNotifyRuleHosts = async (targetIds: number[]) => {
    if (targetIds.length === 0) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Нет выбранных ПК с включённым переключателем правил.',
      });
      return;
    }
    if (!session) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Войдите в аккаунт администратора SmartShell, чтобы отправить уведомление.',
      });
      return;
    }
    const onlineTargets = hosts
      .filter((host) => targetIds.includes(host.id) && host.online)
      .map((host) => host.id);
    if (onlineTargets.length === 0) {
      setRulesApplyFeedback({
        type: 'err',
        text: 'Среди выбранных ПК нет станций в сети. Уведомление не отправлено.',
      });
      return;
    }

    setRulesApplyLoading(true);
    setRulesApplyFeedback(null);
    try {
      await sendHostsCommand({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostIds: onlineTargets,
        action: 'SHOW_MESSAGE',
        param: 'Администратор обновил настройки правил. Для применения запустите сценарий Windows.',
      });
      setRulesApplyFeedback({
        type: 'ok',
        text: `Уведомление отправлено на ${onlineTargets.length} ПК. Чтобы применить настройки, запустите сценарий Windows на станциях.`,
      });
      onRefreshHosts();
    } catch (err) {
      setRulesApplyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось применить правила к станциям.',
      });
    } finally {
      setRulesApplyLoading(false);
    }
  };

  const handleApplyPenalty = async (seconds: number) => {
    if (!session) {
      setCmdFeedback({type: 'err', text: 'Войдите в аккаунт администратора SmartShell, чтобы управлять станциями.'});
      return;
    }
    if (effectiveHostIds.length === 0) {
      setCmdFeedback({type: 'err', text: 'Нет выбранных станций для применения команды.'});
      return;
    }

    setCmdLoading(true);
    setCmdFeedback(null);
    try {
      for (const hostId of effectiveHostIds) {
        await sendHostPenalty({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostId,
          seconds,
        });
      }
      setCmdFeedback({
        type: 'ok',
        text: `Штрафная блокировка на ${seconds} сек. применена (${scopeSummaryLabel}).`,
      });
      onRefreshHosts();
    } catch (err) {
      setCmdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка отправки штрафа SmartShell.',
      });
    } finally {
      setCmdLoading(false);
    }
  };

  const handleQuickShellAction = async (
    action: 'ALLOW_ADMIN_MODE' | 'DISABLE_SHELL',
    label: string
  ) => {
    if (!session) {
      setCmdFeedback({type: 'err', text: 'Требуется вход в аккаунт администратора SmartShell.'});
      return;
    }
    if (effectiveHostIds.length === 0) {
      setCmdFeedback({type: 'err', text: 'Нет выбранных станций для выполнения действия.'});
      return;
    }
    setCmdLoading(true);
    setCmdFeedback(null);
    try {
      const count = await sendHostsCommand({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostIds: effectiveHostIds,
        action,
      });
      setCmdFeedback({
        type: 'ok',
        text: `${label} отправлено на станций: ${count}.`,
      });
      onRefreshHosts();
    } catch (err) {
      setCmdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка отправки команды SmartShell.',
      });
    } finally {
      setCmdLoading(false);
    }
  };

  const handleQuickPowerAction = async (mode: 'WAKE' | 'SHUTDOWN') => {
    if (!session) {
      setCmdFeedback({type: 'err', text: 'Требуется вход в аккаунт администратора SmartShell.'});
      return;
    }
    if (effectiveHostIds.length === 0) {
      setCmdFeedback({type: 'err', text: 'Нет выбранных станций для управления питанием.'});
      return;
    }
    setCmdLoading(true);
    setCmdFeedback(null);
    try {
      if (mode === 'WAKE') {
        await sendWakeHosts({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: effectiveHostIds,
        });
        setCmdFeedback({
          type: 'ok',
          text: `Wake-on-LAN сигнал включения отправлен (${scopeSummaryLabel}).`,
        });
      } else {
        const count = await sendHostsCommand({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostIds: effectiveHostIds,
          action: 'SHUTDOWN',
        });
        setCmdFeedback({
          type: 'ok',
          text: `Команда выключения (SHUTDOWN) отправлена на станций: ${count}.`,
        });
      }
      onRefreshHosts();
    } catch (err) {
      setCmdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка управления питанием станций.',
      });
    } finally {
      setCmdLoading(false);
    }
  };

  const handleBulkServiceMode = async (enableService: boolean) => {
    if (!session) {
      setCmdFeedback({type: 'err', text: 'Требуется вход в аккаунт администратора SmartShell.'});
      return;
    }
    if (effectiveHostIds.length === 0) {
      setCmdFeedback({type: 'err', text: 'Нет выбранных станций.'});
      return;
    }
    setCmdLoading(true);
    setCmdFeedback(null);
    try {
      for (const hostId of effectiveHostIds) {
        await setHostServiceMode({
          token: session.accessToken,
          endpointKey: session.endpointKey,
          hostId,
          value: enableService,
        });
      }
      setCmdFeedback({
        type: 'ok',
        text: enableService
          ? `Режим обслуживания включён (${scopeSummaryLabel}).`
          : `Режим обслуживания снят (${scopeSummaryLabel}).`,
      });
      onRefreshHosts();
    } catch (err) {
      setCmdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка изменения режима обслуживания.',
      });
    } finally {
      setCmdLoading(false);
    }
  };

  const handleSendCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) {
      setCmdFeedback({type: 'err', text: 'Требуется вход в аккаунт администратора SmartShell.'});
      return;
    }
    if (effectiveHostIds.length === 0) {
      setCmdFeedback({type: 'err', text: 'Выберите хотя бы одну станцию или режим «Все ПК».'});
      return;
    }

    const paramToUse =
      selectedAction === 'SHOW_MESSAGE'
        ? messageText
        : selectedAction === 'RUN'
          ? runParam
          : undefined;

    setCmdLoading(true);
    setCmdFeedback(null);
    try {
      const count = await sendHostsCommand({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        hostIds: effectiveHostIds,
        action: selectedAction,
        param: paramToUse,
      });
      setCmdFeedback({
        type: 'ok',
        text: `Команда ${selectedAction} поставлена в очередь для ${count} станций.`,
      });
    } catch (err) {
      setCmdFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ошибка выполнения команды SmartShell.',
      });
    } finally {
      setCmdLoading(false);
    }
  };

  const generatedMicAllowReg = useMemo(() => {
    const lines: string[] = [
      'Windows Registry Editor Version 5.00',
      '',
      '; Автоматические разрешения Windows и браузеров для адреса панели клуба',
    ];
    if (autoAllowMicPolicy) {
      lines.push(
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone]',
        '"Value"="Allow"',
        '',
        '[HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone]',
        '"Value"="Allow"',
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\YandexBrowser\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        ''
      );
    }
    if (allowNotificationsPermission) {
      lines.push(
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\NotificationsAllowedForUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\NotificationsAllowedForUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\YandexBrowser\\NotificationsAllowedForUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        ''
      );
    }
    if (allowAutoplayPermission) {
      lines.push(
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\AutoplayAllowlist]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\AutoplayAllowlist]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        ''
      );
    }
    if (allowCameraPermission) {
      lines.push(
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam]',
        '"Value"="Allow"',
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\VideoCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\VideoCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        ''
      );
    }
    return lines.join('\r\n');
  }, [
    allowAutoplayPermission,
    allowCameraPermission,
    allowNotificationsPermission,
    autoAllowMicPolicy,
    safeMicOrigin,
  ]);

  const generatedMicAllowPs1 = useMemo(() => {
    const targetAliases =
      scopeMode === 'custom' && effectiveHosts.length > 0
        ? effectiveHosts.map((h) => h.alias || `PC-${h.id}`)
        : [];

    const scopeGuard =
      targetAliases.length > 0
        ? `# Применение только на выбранных ПК (${targetAliases.join(', ')})
$targetHosts = @(${targetAliases.map((a) => JSON.stringify(a.toLowerCase())).join(', ')})
if ($targetHosts -notcontains $env:COMPUTERNAME.ToLower()) {
  Write-Host "ПК $env:COMPUTERNAME не входит в выбранный список. Выход."
  exit 0
}
`
        : '# Область применения: все ПК клуба\n';

    const firefoxPerms: Record<string, unknown> = {};
    if (autoAllowMicPolicy) {
      firefoxPerms.Microphone = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }
    if (allowNotificationsPermission) {
      firefoxPerms.Notifications = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }
    if (allowAutoplayPermission) {
      firefoxPerms.Autoplay = {Allow: [safeMicOrigin], Default: 'allow-audio-video'};
    }
    if (allowCameraPermission) {
      firefoxPerms.Camera = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }
    const firefoxJsonString = JSON.stringify({policies: {Permissions: firefoxPerms}}, null, 2);

    const selectedBrowserList = [
      selectedLaunchBrowsers.chrome ? '"chrome"' : null,
      selectedLaunchBrowsers.firefox ? '"firefox"' : null,
      selectedLaunchBrowsers.edge ? '"edge"' : null,
    ].filter(Boolean);

    return `# Автовыдача разрешений, вход и открытие вкладок Chrome / Firefox / Edge на ПК клуба
# Запуск от Администратора; для автологина задайте SMARTSHELL_LOGIN и SMARTSHELL_PASSWORD или введите при запросе
$ErrorActionPreference = "Stop"
${scopeGuard}
$clubOrigin = ${JSON.stringify(safeMicOrigin)}
$targetBrowsers = @(${selectedBrowserList.length > 0 ? selectedBrowserList.join(', ') : '"chrome", "firefox", "edge"'})

# 1. Разрешения Windows (микрофон / камера)
$consentNames = @(${[
      autoAllowMicPolicy ? '"microphone"' : null,
      allowCameraPermission ? '"webcam"' : null,
    ]
      .filter(Boolean)
      .join(', ')})
foreach ($cname in $consentNames) {
  foreach ($hive in @("HKLM:", "HKCU:")) {
    $cp = "$hive\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\$cname"
    New-Item -Path $cp -Force | Out-Null
    Set-ItemProperty -Path $cp -Name "Value" -Value "Allow" -Type String
  }
}

# 2. Политики авторазрешения в Chrome / Edge / Яндекс Браузере для URL клуба
$browserRoots = @(
  "HKLM:\\SOFTWARE\\Policies\\Google\\Chrome",
  "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge",
  "HKLM:\\SOFTWARE\\Policies\\YandexBrowser"
)
$policyLists = @(${[
      autoAllowMicPolicy ? '"AudioCaptureAllowedUrls"' : null,
      allowNotificationsPermission ? '"NotificationsAllowedForUrls"' : null,
      allowAutoplayPermission ? '"AutoplayAllowlist"' : null,
      allowCameraPermission ? '"VideoCaptureAllowedUrls"' : null,
    ]
      .filter(Boolean)
      .join(', ')})
foreach ($root in $browserRoots) {
  foreach ($listName in $policyLists) {
    $fullPath = "$root\\$listName"
    New-Item -Path $fullPath -Force | Out-Null
    Set-ItemProperty -Path $fullPath -Name "1" -Value $clubOrigin -Type String
  }
}

# 3. Политика Firefox (если установлен)
$ffPolicy = @'
${firefoxJsonString}
'@
foreach ($ffDir in @("$env:ProgramFiles\\Mozilla Firefox", "\${env:ProgramFiles(x86)}\\Mozilla Firefox")) {
  if (Test-Path $ffDir) {
    $distDir = Join-Path $ffDir "distribution"
    New-Item -Path $distDir -ItemType Directory -Force | Out-Null
    Set-Content -Path (Join-Path $distDir "policies.json") -Value $ffPolicy -Encoding UTF8
  }
}

# 4. Получение одноразовых кодов (60 сек) для каждого выбранного браузера
$loginName = $env:SMARTSHELL_LOGIN
$rawPass = $env:SMARTSHELL_PASSWORD
if ((-not $loginName -or -not $rawPass) -and [Environment]::UserInteractive) {
  if (-not $loginName) { $loginName = Read-Host "Логин SmartShell (Enter чтобы пропустить)" }
  if ($loginName -and -not $rawPass) {
    $sec = Read-Host "Пароль SmartShell" -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $rawPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  }
}

$baseLaunchUrl = "$clubOrigin/?tab=policies&subtab=restrictions&host=$([Uri]::EscapeDataString($env:COMPUTERNAME))"
$codes = @()

if ($loginName -and $rawPass) {
  try {
    $payload = @{
      login = $loginName
      password = $rawPass
      accountMode = ${JSON.stringify(session?.accountMode ?? 'staff')}
      endpointKey = "billing"
      count = $targetBrowsers.Count
    } | ConvertTo-Json
    $handoff = Invoke-RestMethod -Uri "$clubOrigin/api/smartshell/handoff" -Method Post -ContentType "application/json" -Body $payload
    if ($handoff.handoffCodes) {
      $codes = @($handoff.handoffCodes)
    } elseif ($handoff.handoffCode) {
      $codes = @($handoff.handoffCode)
    }
  } catch {
    Write-Warning "Автологин не удался: $($_.Exception.Message). Откроется форма входа."
  } finally {
    $rawPass = $null
  }
}

function Find-BrowserExe($candidates) {
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) { return $c }
  }
  return $null
}

$browserMap = @{
  chrome = Find-BrowserExe @(
    "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
    "\${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe",
    "$env:LocalAppData\\Google\\Chrome\\Application\\chrome.exe"
  )
  firefox = Find-BrowserExe @(
    "$env:ProgramFiles\\Mozilla Firefox\\firefox.exe",
    "\${env:ProgramFiles(x86)}\\Mozilla Firefox\\firefox.exe",
    "$env:LocalAppData\\Mozilla Firefox\\firefox.exe"
  )
  edge = Find-BrowserExe @(
    "\${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe",
    "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe",
    "$env:LocalAppData\\Microsoft\\Edge\\Application\\msedge.exe"
  )
}

$openedCount = 0
for ($i = 0; $i -lt $targetBrowsers.Count; $i++) {
  $bKey = $targetBrowsers[$i]
  $exe = $browserMap[$bKey]
  if ($exe) {
    $url = if ($i -lt $codes.Count -and $codes[$i]) { "$baseLaunchUrl#handoff=$($codes[$i])" } else { $baseLaunchUrl }
    if ($bKey -eq "firefox") {
      Start-Process -FilePath $exe -ArgumentList @("-new-tab", $url)
      ${alsoOpenSmartShellAdmin ? 'Start-Process -FilePath $exe -ArgumentList @("-new-tab", "https://admin.smartshell.gg")' : ''}
    } else {
      Start-Process -FilePath $exe -ArgumentList @($url)
      ${alsoOpenSmartShellAdmin ? 'Start-Process -FilePath $exe -ArgumentList @("https://admin.smartshell.gg")' : ''}
    }
    $openedCount++
  }
}

if ($openedCount -eq 0) {
  $fallbackUrl = if ($codes.Count -gt 0) { "$baseLaunchUrl#handoff=$($codes[0])" } else { $baseLaunchUrl }
  Start-Process $fallbackUrl
  ${alsoOpenSmartShellAdmin ? 'Start-Process "https://admin.smartshell.gg"' : ''}
}
Write-Host "Открыто вкладок с авторазрешениями для $clubOrigin: $openedCount"
`;
  }, [
    allowAutoplayPermission,
    allowCameraPermission,
    allowNotificationsPermission,
    alsoOpenSmartShellAdmin,
    autoAllowMicPolicy,
    effectiveHosts,
    safeMicOrigin,
    scopeMode,
    selectedLaunchBrowsers.chrome,
    selectedLaunchBrowsers.edge,
    selectedLaunchBrowsers.firefox,
    session?.accountMode,
  ]);

  const generatedRegScript = useMemo(() => {
    const lines: string[] = ['Windows Registry Editor Version 5.00', ''];
    if (blockInstallers) {
      lines.push(
        '; Запрет стандартных установщиков Windows (MSI) для пользовательских сессий',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Windows\\Installer]',
        '"DisableMSI"=dword:00000002',
        ''
      );
    }
    if (blockBrowserDownloads) {
      lines.push(
        '; Запрет любых загрузок файлов в Google Chrome (DownloadRestrictions = 3)',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome]',
        '"DownloadRestrictions"=dword:00000003',
        '',
        '; Запрет любых загрузок файлов в Microsoft Edge',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge]',
        '"DownloadRestrictions"=dword:00000003',
        '',
        '; Запрет любых загрузок файлов в Яндекс Браузере',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\YandexBrowser]',
        '"DownloadRestrictions"=dword:00000003',
        ''
      );
    }
    if (autoAllowMicPolicy) {
      lines.push(
        '; Автоматическое разрешение микрофона в Windows и браузерах для адреса клуба',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone]',
        '"Value"="Allow"',
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        '',
        '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\YandexBrowser\\AudioCaptureAllowedUrls]',
        `"1"=${JSON.stringify(safeMicOrigin)}`,
        ''
      );
    }
    if (allowlist.length > 0) {
      lines.push(
        '; Разрешение запуска только указанных исполняемых файлов (Explorer RestrictRun)',
        '[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer]',
        '"RestrictRun"=dword:00000001',
        '',
        '[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\\RestrictRun]'
      );
      allowlist.forEach((entry, idx) => {
        const exeName = entry.split('\\').pop() || entry;
        lines.push(`"${idx + 1}"=${JSON.stringify(exeName)}`);
      });
      lines.push('');
    }
    return lines.join('\r\n');
  }, [allowlist, autoAllowMicPolicy, blockBrowserDownloads, blockInstallers, safeMicOrigin]);

  const generatedPowerShellScript = useMemo(() => {
    const disabledAliases = hosts
      .filter((h) => !getRuleForHost(h.id).rulesEnabled)
      .map((h) => h.alias || `PC-${h.id}`);

    const targetAliases =
      scopeMode === 'custom' && effectiveHosts.length > 0
        ? effectiveHosts
            .filter((h) => getRuleForHost(h.id).rulesEnabled)
            .map((h) => h.alias || `PC-${h.id}`)
        : hosts.length > 0 && disabledAliases.length > 0
          ? enabledRuleHosts.map((h) => h.alias || `PC-${h.id}`)
          : [];

    const scopeGuard =
      targetAliases.length > 0
        ? `# Применение только к ПК с включённым переключателем правил (${targetAliases.join(', ')})
$targetHosts = @(${targetAliases.map((a) => JSON.stringify(a.toLowerCase())).join(', ')})
if ($targetHosts -notcontains $env:COMPUTERNAME.ToLower()) {
  Write-Host "Для ПК $env:COMPUTERNAME правила отключены. Выход."
  exit 0
}
`
        : disabledAliases.length > 0
          ? `# Исключённые ПК (переключатель правил выключен): ${disabledAliases.join(', ')}
$disabledHosts = @(${disabledAliases.map((a) => JSON.stringify(a.toLowerCase())).join(', ')})
if ($disabledHosts -contains $env:COMPUTERNAME.ToLower()) {
  Write-Host "Для ПК $env:COMPUTERNAME правила выключены. Выход."
  exit 0
}
`
          : '# Область применения: все ПК клуба с включёнными правилами\n';

    return `# Политика ограничений для игрового ПК клуба (запускать от имени Администратора)
$ErrorActionPreference = "Stop"
${scopeGuard}
${blockBrowserDownloads ? `# 1. Блокировка загрузок в Chromium-браузерах (Chrome / Edge / Yandex)
$browserPaths = @(
  "HKLM:\\SOFTWARE\\Policies\\Google\\Chrome",
  "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge",
  "HKLM:\\SOFTWARE\\Policies\\YandexBrowser"
)
foreach ($p in $browserPaths) {
  New-Item -Path $p -Force | Out-Null
  Set-ItemProperty -Path $p -Name "DownloadRestrictions" -Value 3 -Type DWord
}
` : '# Блокировка загрузок браузеров отключена'}
${blockInstallers ? `# 2. Запрет Windows Installer (MSI)
New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Installer" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Installer" -Name "DisableMSI" -Value 2 -Type DWord
` : '# Запрет MSI отключён'}
${autoAllowMicPolicy ? `# 3. Автоматическое разрешение микрофона в Windows и браузерах для адреса клуба
$clubOrigin = ${JSON.stringify(safeMicOrigin)}
New-Item -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone" -Name "Value" -Value "Allow" -Type String

$micPolicyPaths = @(
  "HKLM:\\SOFTWARE\\Policies\\Google\\Chrome\\AudioCaptureAllowedUrls",
  "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\AudioCaptureAllowedUrls",
  "HKLM:\\SOFTWARE\\Policies\\YandexBrowser\\AudioCaptureAllowedUrls"
)
foreach ($mp in $micPolicyPaths) {
  New-Item -Path $mp -Force | Out-Null
  Set-ItemProperty -Path $mp -Name "1" -Value $clubOrigin -Type String
}
` : '# Авторазрешение микрофона отключено'}
# 4. Разрешённые пути и приложения (AppLocker)
Set-Service -Name AppIDSvc -StartupType Automatic
Start-Service -Name AppIDSvc -ErrorAction SilentlyContinue

$allowedList = @(
${allowlist.map((a) => `  ${JSON.stringify(a)}`).join(',\n')}
)
Write-Host "Активных правил белого списка:" $allowedList.Count
`;
  }, [allowlist, autoAllowMicPolicy, blockBrowserDownloads, blockInstallers, effectiveHosts, enabledRuleHosts, hostRuleProfiles, hosts, safeMicOrigin, scopeMode]);

  const generatedFirefoxPolicy = useMemo(() => {
    const permissions: Record<string, unknown> = {};
    if (autoAllowMicPolicy) {
      permissions.Microphone = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }
    if (allowNotificationsPermission) {
      permissions.Notifications = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }
    if (allowAutoplayPermission) {
      permissions.Autoplay = {Allow: [safeMicOrigin], Default: 'allow-audio-video'};
    }
    if (allowCameraPermission) {
      permissions.Camera = {Allow: [safeMicOrigin], BlockNewRequests: false};
    }

    return JSON.stringify(
      {
        policies: {
          DisablePrivateBrowsing: true,
          DisableDeveloperTools: true,
          ...(Object.keys(permissions).length > 0 ? {Permissions: permissions} : {}),
          ...(blockBrowserDownloads
            ? {
                DownloadDirectory: '',
                PromptForDownloadLocation: false,
                Handlers: {
                  mimeTypes: {
                    'application/octet-stream': {action: 'saveToDisk', ask: false},
                  },
                },
                DisableFirefoxAccounts: true,
              }
            : {}),
        },
      },
      null,
      2
    );
  }, [
    allowAutoplayPermission,
    allowCameraPermission,
    allowNotificationsPermission,
    autoAllowMicPolicy,
    blockBrowserDownloads,
    safeMicOrigin,
  ]);

  const handleAddAllowed = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAllowedItem.trim();
    if (!trimmed || allowlist.includes(trimmed)) return;
    setAllowlist((prev) => [...prev, trimmed]);
    setNewAllowedItem('');
  };

  const refreshHandoffLaunchUrl = async () => {
    setHandoffPrepareError(null);
    const baseUrl = `${safeMicOrigin}/?tab=policies&subtab=restrictions`;
    if (!session) {
      setHandoffLaunchUrl(baseUrl);
      setBrowserHandoffUrls({chrome: baseUrl, firefox: baseUrl, edge: baseUrl});
      handoffTimestampRef.current = Date.now();
      return;
    }
    setHandoffPreparing(true);
    try {
      const {handoffCodes} = await createHandoffFromSession(session, 3);
      const chromeUrl = handoffCodes[0]
        ? `${baseUrl}#handoff=${encodeURIComponent(handoffCodes[0])}`
        : baseUrl;
      const firefoxUrl = handoffCodes[1]
        ? `${baseUrl}#handoff=${encodeURIComponent(handoffCodes[1])}`
        : baseUrl;
      const edgeUrl = handoffCodes[2]
        ? `${baseUrl}#handoff=${encodeURIComponent(handoffCodes[2])}`
        : baseUrl;
      setHandoffLaunchUrl(chromeUrl);
      setBrowserHandoffUrls({chrome: chromeUrl, firefox: firefoxUrl, edge: edgeUrl});
      handoffTimestampRef.current = Date.now();
    } catch (err) {
      setHandoffPrepareError(
        err instanceof Error ? err.message : 'Не удалось подготовить ссылки быстрого входа.'
      );
      setHandoffLaunchUrl(baseUrl);
      setBrowserHandoffUrls({chrome: baseUrl, firefox: baseUrl, edge: baseUrl});
    } finally {
      setHandoffPreparing(false);
    }
  };

  const toSafeHttpUrl = (rawUrl: string): string | null => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      return parsed.toString();
    } catch {
      return null;
    }
  };

  const safeEdgeProtocolHref = useMemo(() => {
    const raw =
      browserHandoffUrls?.edge ||
      `${safeMicOrigin}/?tab=policies&subtab=restrictions`;
    const checked = toSafeHttpUrl(raw);
    return checked ? `microsoft-edge:${checked}` : undefined;
  }, [browserHandoffUrls?.edge, safeMicOrigin]);

  const handleCopyBrowserHandoffUrl = async (browserKey: 'chrome' | 'firefox' | 'edge') => {
    setHandoffPrepareError(null);
    const baseUrl = `${safeMicOrigin}/?tab=policies&subtab=restrictions`;
    try {
      let targetUrl = baseUrl;
      if (session) {
        const {handoffCode} = await createHandoffFromSession(session, 1);
        targetUrl = `${baseUrl}#handoff=${encodeURIComponent(handoffCode)}`;
      }
      await navigator.clipboard.writeText(targetUrl);
      setCopiedBrowserKey(browserKey);
      setTimeout(() => {
        setCopiedBrowserKey((prev) => (prev === browserKey ? null : prev));
      }, 3000);
    } catch (err) {
      setHandoffPrepareError(
        err instanceof Error ? err.message : 'Не удалось скопировать ссылку автовхода.'
      );
    }
  };

  const handleDownloadBrowsersBat = async () => {
    setHandoffPrepareError(null);
    const activeBrowsers = (['chrome', 'firefox', 'edge'] as const).filter(
      (b) => selectedLaunchBrowsers[b]
    );
    if (activeBrowsers.length === 0) {
      setHandoffPrepareError('Выберите хотя бы один браузер (Chrome, Firefox или Edge).');
      return;
    }

    const baseUrl = toSafeHttpUrl(
      `${safeMicOrigin}/?tab=policies&subtab=restrictions`
    );
    if (!baseUrl) {
      setHandoffPrepareError('Укажите корректный http/https адрес панели клуба.');
      return;
    }

    setBatchLauncherBusy(true);
    try {
      const codes = session
        ? (await createHandoffFromSession(session, activeBrowsers.length)).handoffCodes
        : [];

      const escapeForBatch = (rawUrl: string): string => {
        if (!/^https?:\/\/[a-zA-Z0-9.:/?=&_%#-]+$/.test(rawUrl)) {
          throw new Error('URL содержит недопустимые символы для безопасного запуска.');
        }
        return rawUrl.replace(/%/g, '%%');
      };

      const urlMap: Record<'chrome' | 'firefox' | 'edge', string> = {
        chrome: '',
        firefox: '',
        edge: '',
      };
      activeBrowsers.forEach((b, idx) => {
        const code = codes[idx];
        const fullUrl = code ? `${baseUrl}#handoff=${encodeURIComponent(code)}` : baseUrl;
        urlMap[b] = escapeForBatch(fullUrl);
      });

      const batLines: string[] = [
        '@echo off',
        'chcp 65001 >nul',
        'setlocal enabledelayedexpansion',
        'echo Открытие вкладок ShellDeck с автологином (Chrome / Firefox / Edge)...',
        '',
      ];

      if (selectedLaunchBrowsers.chrome) {
        batLines.push(
          'set "CHROME_EXE="',
          'for %%P in ("%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe") do (',
          '  if not defined CHROME_EXE if exist "%%~P" set "CHROME_EXE=%%~P"',
          ')',
          'if defined CHROME_EXE (',
          `  start "" "!CHROME_EXE!" "${urlMap.chrome}"`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" "!CHROME_EXE!" "https://admin.smartshell.gg"'] : []),
          ') else (',
          `  start "" chrome "${urlMap.chrome}" 2>nul`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" chrome "https://admin.smartshell.gg" 2>nul'] : []),
          ')',
          ''
        );
      }

      if (selectedLaunchBrowsers.firefox) {
        batLines.push(
          'set "FF_EXE="',
          'for %%P in ("%ProgramFiles%\\Mozilla Firefox\\firefox.exe" "%ProgramFiles(x86)%\\Mozilla Firefox\\firefox.exe" "%LocalAppData%\\Mozilla Firefox\\firefox.exe") do (',
          '  if not defined FF_EXE if exist "%%~P" set "FF_EXE=%%~P"',
          ')',
          'if defined FF_EXE (',
          `  start "" "!FF_EXE!" -new-tab "${urlMap.firefox}"`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" "!FF_EXE!" -new-tab "https://admin.smartshell.gg"'] : []),
          ') else (',
          `  start "" firefox "${urlMap.firefox}" 2>nul`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" firefox -new-tab "https://admin.smartshell.gg" 2>nul'] : []),
          ')',
          ''
        );
      }

      if (selectedLaunchBrowsers.edge) {
        batLines.push(
          'set "EDGE_EXE="',
          'for %%P in ("%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" "%LocalAppData%\\Microsoft\\Edge\\Application\\msedge.exe") do (',
          '  if not defined EDGE_EXE if exist "%%~P" set "EDGE_EXE=%%~P"',
          ')',
          'if defined EDGE_EXE (',
          `  start "" "!EDGE_EXE!" "${urlMap.edge}"`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" "!EDGE_EXE!" "https://admin.smartshell.gg"'] : []),
          ') else (',
          `  start "" "microsoft-edge:${urlMap.edge}"`,
          ...(alsoOpenSmartShellAdmin ? ['  start "" "microsoft-edge:https://admin.smartshell.gg"'] : []),
          ')',
          ''
        );
      }

      batLines.push('echo Готово. Ссылки действуют 60 секунд (одноразовый вход).', 'endlocal', '');
      downloadTextFile('open_smartshell_tabs_chrome_firefox_edge.bat', batLines.join('\r\n'));
    } catch (err) {
      setHandoffPrepareError(
        err instanceof Error ? err.message : 'Не удалось сформировать скрипт запуска браузеров.'
      );
    } finally {
      setBatchLauncherBusy(false);
    }
  };

  useEffect(() => {
    if (subTab === 'restrictions') {
      void refreshHandoffLaunchUrl();
    }
  }, [subTab, session?.accessToken, safeMicOrigin]);

  useEffect(() => {
    setSubTab(initialSubTab === 'restrictions' ? 'restrictions' : 'remote');
  }, [initialSubTab]);

  return (
    <div className="space-y-6">
      {/* Sub-tabs + Target Scope Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('remote')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'remote'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Команды и доступ
          </button>
          <button
            type="button"
            onClick={() => setSubTab('restrictions')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'restrictions'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Программы и браузеры
          </button>
        </div>

        {/* Global Target Scope Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">Область:</span>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setScopeMode('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Все ПК ({hosts.length})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('online')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'online'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Все онлайн ({hosts.filter((h) => h.online).length})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('custom')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scopeMode === 'custom'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Выборочно ({customHostIds.length})
            </button>
          </div>
        </div>
      </div>

      {/* Per-PC Selection Strip (shown when scopeMode === 'custom' or in remote tab) */}
      {(scopeMode === 'custom' || subTab === 'remote') && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <CheckSquare className="w-4 h-4 text-blue-500" />
              <span>Применяется к: {scopeSummaryLabel}</span>
            </div>
            {hosts.length > 0 && (
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('custom');
                    setCustomHostIds(hosts.map((h) => h.id));
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Отметить все
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('custom');
                    setCustomHostIds([]);
                  }}
                  className="text-slate-500 hover:underline whitespace-nowrap"
                >
                  Снять выбор
                </button>
              </div>
            )}
          </div>

          {hosts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {session
                ? 'Станции ещё не загружены. Откройте вкладку «Зал и ПК» или обновите данные.'
                : 'Войдите в аккаунт администратора SmartShell, чтобы выбирать конкретные ПК клуба.'}
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2 max-h-40 overflow-y-auto">
              {hosts.map((host) => {
                const isIncluded =
                  scopeMode === 'all' ||
                  (scopeMode === 'online' && Boolean(host.online)) ||
                  (scopeMode === 'custom' && customHostIds.includes(host.id));

                return (
                  <button
                    key={host.id}
                    type="button"
                    onClick={() => toggleCustomHost(host.id)}
                    className={`p-2 rounded-lg border text-left transition-colors ${
                      isIncluded
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">
                      {host.alias || `ПК #${host.position ?? host.id}`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                      {host.online ? 'В сети' : 'Офлайн'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUBTAB 1: LIVE SMARTSHELL COMMANDS & PENALTY */}
      {subTab === 'remote' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <section className="xl:col-span-6 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-blue-500" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Режим администратора, рабочий стол и сервис
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Применяется сразу ко всем выбранным выше станциям ({scopeSummaryLabel}).
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() =>
                    void handleQuickShellAction(
                      'ALLOW_ADMIN_MODE',
                      'Включение высокого доступа (ALLOW_ADMIN_MODE)'
                    )
                  }
                  className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Запустить с высоким доступом</span>
                </button>
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() =>
                    void handleQuickShellAction(
                      'DISABLE_SHELL',
                      'Выход на рабочий стол (DISABLE_SHELL)'
                    )
                  }
                  className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-slate-900 dark:text-white text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <MonitorOff className="w-4 h-4" />
                  <span>Выйти на рабочий стол</span>
                </button>
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() => void handleBulkServiceMode(true)}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <Wrench className="w-3.5 h-3.5 text-amber-500" />
                  <span>Перевести в обслуживание</span>
                </button>
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() => void handleBulkServiceMode(false)}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <Wrench className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Снять обслуживание</span>
                </button>
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() => void handleQuickPowerAction('WAKE')}
                  className="h-9 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>Включить ПК (WoL)</span>
                </button>
                <button
                  type="button"
                  disabled={cmdLoading}
                  onClick={() => void handleQuickPowerAction('SHUTDOWN')}
                  className="h-9 px-3 rounded-lg border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-2"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>Выключить ПК</span>
                </button>
              </div>
              {cmdFeedback && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    cmdFeedback.type === 'ok'
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  {cmdFeedback.text}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-500" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Штрафная блокировка станции (penaltyHost)
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Блокирует экран и клавиатуру/мышь на выбранное количество секунд ({scopeSummaryLabel}).
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {[5, 15, 30, 60].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={cmdLoading}
                    onClick={() => void handleApplyPenalty(sec)}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 font-mono tabular-nums whitespace-nowrap"
                  >
                    Блок {sec} сек
                  </button>
                ))}
                <div className="flex items-center gap-2 ml-auto">
                  <input
                    type="number"
                    min={1}
                    max={3600}
                    value={penaltySeconds}
                    onChange={(e) => setPenaltySeconds(Math.max(1, Number(e.target.value) || 5))}
                    className="w-20 h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={cmdLoading}
                    onClick={() => void handleApplyPenalty(penaltySeconds)}
                    className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap"
                  >
                    Заблокировать
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="xl:col-span-6">
            <form
              onSubmit={handleSendCommand}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
            >
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Удалённая команда (createCommands)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Действие
                  </label>
                  <select
                    value={selectedAction}
                    onChange={(e) => setSelectedAction(e.target.value as HostCommandAction)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                  >
                    <option value="SHOW_MESSAGE">Показать сообщение (SHOW_MESSAGE)</option>
                    <option value="RUN">Запустить шаблон / команду (RUN)</option>
                    <option value="REBOOT">Перезагрузить ПК (REBOOT)</option>
                    <option value="LOGOFF">Завершить сеанс Windows (LOGOFF)</option>
                    <option value="SHUTDOWN">Выключить ПК (SHUTDOWN)</option>
                    <option value="ALLOW_ADMIN_MODE">Режим администратора (ALLOW_ADMIN_MODE)</option>
                    <option value="DISABLE_SHELL">Отключить оболочку (DISABLE_SHELL)</option>
                  </select>
                </div>

                {selectedAction === 'RUN' && templates.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Шаблон команды клуба
                    </label>
                    <select
                      onChange={(e) => setRunParam(e.target.value)}
                      defaultValue=""
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                    >
                      <option value="">Выберите шаблон...</option>
                      {templates.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.title} ({t.path})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {selectedAction === 'SHOW_MESSAGE' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Текст сообщения на экран игрока
                  </label>
                  <input
                    type="text"
                    required
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs"
                  />
                </div>
              )}

              {selectedAction === 'RUN' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Параметр (ID шаблона или путь/команда)
                  </label>
                  <input
                    type="text"
                    required
                    value={runParam}
                    onChange={(e) => setRunParam(e.target.value)}
                    placeholder="Укажите ID шаблона из SmartShell или параметр"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
                  />
                </div>
              )}

              {cmdFeedback && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    cmdFeedback.type === 'ok'
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  {cmdFeedback.text}
                </div>
              )}

              <button
                type="submit"
                disabled={cmdLoading}
                className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-2"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {cmdLoading ? 'Отправка...' : `Отправить (${scopeSummaryLabel})`}
                </span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* SUBTAB 2: RESTRICTIONS, PER-PC RULE SWITCHES & BROWSER LOCKS */}
      {subTab === 'restrictions' && (
        <div className="space-y-6">
          {/* Per-PC Rule Toggles & Apply Panel */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Переключатели правил для каждого ПК ({enabledRuleHosts.length} из {hosts.length} вкл.)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Настройте профиль ограничений и скачайте сценарий Windows ниже. Кнопки отправки
                  уведомляют онлайн-станции, но не применяют системные настройки удалённо.
                </p>
              </div>
              {hosts.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onBulkUpdateHostRules?.(
                        hosts.map((h) => h.id),
                        {rulesEnabled: true}
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    Включить все ПК
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onBulkUpdateHostRules?.(
                        hosts.map((h) => h.id),
                        {rulesEnabled: false}
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    Отключить все
                  </button>
                  <button
                    type="button"
                    disabled={rulesApplyLoading || enabledRuleHosts.length === 0}
                    onClick={() => void handleNotifyRuleHosts(enabledRuleHosts.map((h) => h.id))}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
                  >
                    {rulesApplyLoading
                      ? 'Отправка...'
                      : `Уведомить онлайн ПК (${enabledRuleHosts.length})`}
                  </button>
                </div>
              )}
            </div>

            {rulesApplyFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  rulesApplyFeedback.type === 'ok'
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                }`}
              >
                {rulesApplyFeedback.text}
              </div>
            )}

            {hosts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {session
                  ? 'Загрузите список станций на вкладке «Зал и ПК», чтобы управлять переключателями правил по каждому ПК.'
                  : 'Подключите аккаунт SmartShell для отображения списка ПК клуба.'}
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0B0F17] border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">ПК клуба</th>
                      <th className="py-2.5 px-3 font-medium">Правила (Вкл/Выкл)</th>
                      <th className="py-2.5 px-3 font-medium">Установки</th>
                      <th className="py-2.5 px-3 font-medium">Загрузки</th>
                      <th className="py-2.5 px-3 font-medium">Микрофон</th>
                      <th className="py-2.5 px-3 font-medium">Лексика</th>
                      <th className="py-2.5 px-3 font-medium text-right">Действие</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {hosts.map((host) => {
                      const rule = getRuleForHost(host.id);
                      const label = host.alias || `ПК #${host.position ?? host.id}`;
                      return (
                        <tr key={host.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900 dark:text-white">{label}</div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              ID {host.id} · {host.online ? 'В сети' : 'Офлайн'}
                              {rule.lastAppliedAt ? ` · уведомление ${rule.lastAppliedAt}` : ''}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={rule.rulesEnabled}
                              onClick={() =>
                                onUpdateHostRule?.(host.id, {rulesEnabled: !rule.rulesEnabled})
                              }
                              className="inline-flex items-center gap-2 text-xs font-medium"
                            >
                              <span
                                className={`w-9 h-5 rounded-full relative transition-colors ${
                                  rule.rulesEnabled
                                    ? 'bg-blue-600'
                                    : 'bg-slate-300 dark:bg-slate-700'
                                }`}
                              >
                                <span
                                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                                    rule.rulesEnabled ? 'left-4.5' : 'left-0.5'
                                  }`}
                                />
                              </span>
                              <span
                                className={
                                  rule.rulesEnabled
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {rule.rulesEnabled ? 'Вкл' : 'Выкл'}
                              </span>
                            </button>
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Запрет установок для ${label}`}
                              checked={rule.blockInstallers}
                              disabled={!rule.rulesEnabled}
                              onChange={(e) =>
                                onUpdateHostRule?.(host.id, {blockInstallers: e.target.checked})
                              }
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Запрет загрузок для ${label}`}
                              checked={rule.blockDownloads}
                              disabled={!rule.rulesEnabled}
                              onChange={(e) =>
                                onUpdateHostRule?.(host.id, {blockDownloads: e.target.checked})
                              }
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Авторазрешение микрофона для ${label}`}
                              checked={rule.autoAllowMic}
                              disabled={!rule.rulesEnabled}
                              onChange={(e) =>
                                onUpdateHostRule?.(host.id, {autoAllowMic: e.target.checked})
                              }
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Контроль лексики для ${label}`}
                              checked={rule.profanityMonitor}
                              disabled={!rule.rulesEnabled}
                              onChange={(e) =>
                                onUpdateHostRule?.(host.id, {profanityMonitor: e.target.checked})
                              }
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 disabled:opacity-40"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              disabled={rulesApplyLoading}
                              onClick={() => void handleNotifyRuleHosts([host.id])}
                              className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                            >
                              Уведомить
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <section className="xl:col-span-6 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Ограничения Windows и браузеров ({scopeSummaryLabel})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  В `.ps1`-сценарий автоматически подставляются ПК, у которых включён переключатель
                  правил выше.
                </p>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockInstallers}
                    onChange={(e) => setBlockInstallers(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      Запретить установку любых новых приложений (DisableMSI + RestrictRun)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Блокирует `.msi`-установщики и запуск программ, не входящих в белый список.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockBrowserDownloads}
                    onChange={(e) => setBlockBrowserDownloads(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      Запретить загрузку любых файлов из браузеров
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Включает корпоративную политику `DownloadRestrictions = 3` для Chrome, Edge,
                      Яндекс Браузера и конфигурацию для Firefox.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAllowMicPolicy}
                    onChange={(e) => setAutoAllowMicPolicy(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      Автоматически разрешить микрофон в Windows и браузерах
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Разрешает `ConsentStore\microphone` в Windows и добавляет адрес панели в
                      `AudioCaptureAllowedUrls` (Chrome, Edge, Яндекс, Firefox) без всплывающих запросов.
                    </div>
                  </div>
                </label>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Белый список разрешённых программ и путей
                </h4>

                <form onSubmit={handleAddAllowed} className="flex gap-2">
                  <input
                    type="text"
                    value={newAllowedItem}
                    onChange={(e) => setNewAllowedItem(e.target.value)}
                    placeholder="Например: cs2.exe или C:\Games\Valorant\*"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-xs font-mono"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Добавить</span>
                  </button>
                </form>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {allowlist.map((item) => (
                    <div key={item} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
                        {item}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAllowlist((prev) => prev.filter((x) => x !== item))}
                        aria-label={`Удалить ${item}`}
                        className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="xl:col-span-6 space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Готовые файлы политик для ПК клуба
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadTextFile('smartshell_club_policies.reg', generatedRegScript)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Скачать .reg</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextFile('smartshell_club_policies.ps1', generatedPowerShellScript)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Скачать .ps1</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextFile('policies.json', generatedFirefoxPolicy, 'application/json')}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Firefox JSON</span>
                  </button>
                </div>
              </div>

              <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono text-slate-800 dark:text-slate-200 max-h-[380px] overflow-auto whitespace-pre-wrap">
                {generatedPowerShellScript}
              </pre>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Открытие вкладок с авторизацией SmartShell (Chrome, Firefox, Edge)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Одноразовый автовход SmartShell на 60 сек для выдачи микрофона и разрешений.
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={batchLauncherBusy}
                  onClick={() => void handleDownloadBrowsersBat()}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{batchLauncherBusy ? 'Подготовка...' : 'Открыть все 3 (.bat)'}</span>
                </button>
              </div>
            </div>
          </section>
          </div>
          <VoiceModerationPanel
            session={session}
            hosts={hosts}
            serverUrl={safeMicOrigin}
            hostRuleProfiles={hostRuleProfiles}
          />
        </div>
      )}

    </div>
  );
};
