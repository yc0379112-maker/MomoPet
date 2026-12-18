# 云同步 v2 派生表建表入口。
# 从博道咪本机加密凭证（%LOCALAPPDATA%\MomoPet\aliyun-credentials.dat）取出 AccessKey，
# 只注入当前进程与 node 子进程的环境变量：不打印明文、不落盘、不写入任何文件、不进 exe。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\init-sync-tables.ps1 --apply

$ErrorActionPreference = 'Stop'

$dataDir = if ($env:MOMOPET_DATA_DIR) { $env:MOMOPET_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'MomoPet' }
$credPath = Join-Path $dataDir 'aliyun-credentials.dat'

if (-not (Test-Path -LiteralPath $credPath)) {
  Write-Host ('[FAIL] 找不到本机凭证：' + $credPath)
  Write-Host '       请先打开博道咪，在云同步设置里填写 AccessKey。'
  exit 1
}

try { Add-Type -AssemblyName System.Security } catch { }

$entropy = [Text.Encoding]::UTF8.GetBytes('MomoPet.Aliyun.Credentials.v1')
$protectedBytes = [IO.File]::ReadAllBytes($credPath)

try {
  $raw = [System.Security.Cryptography.ProtectedData]::Unprotect(
    $protectedBytes,
    $entropy,
    [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  )
} catch {
  Write-Host ('[FAIL] 解密本机凭证失败：' + $_.Exception.Message)
  Write-Host '       凭证绑定写入它的 Windows 用户，请用同一个用户账号运行。'
  exit 1
}

$json = [Text.Encoding]::UTF8.GetString($raw)
[Array]::Clear($raw, 0, $raw.Length)

$cred = $json | ConvertFrom-Json
if (-not $cred.Id -or -not $cred.Secret) {
  Write-Host '[FAIL] 本机凭证内容不完整，请重新在博道咪里填写 AccessKey。'
  exit 1
}

$env:ALIYUN_TS_ACCESS_KEY_ID = $cred.Id
$env:ALIYUN_TS_ACCESS_KEY_SECRET = $cred.Secret
if (-not $env:ALIYUN_TS_ENDPOINT) { $env:ALIYUN_TS_ENDPOINT = 'https://AI-study.cn-hangzhou.ots.aliyuncs.com' }
if (-not $env:ALIYUN_TS_INSTANCE_NAME) { $env:ALIYUN_TS_INSTANCE_NAME = 'AI-study' }
if (-not $env:ALIYUN_TS_TABLE_PREFIX) { $env:ALIYUN_TS_TABLE_PREFIX = 'cafe_' }

$tail = $cred.Id.Substring([Math]::Max(0, $cred.Id.Length - 4))
Write-Host ('[cred] 已从本机凭证取出 AccessKey（尾号 ' + $tail + '），仅注入当前进程环境变量。')

$scriptPath = Join-Path $PSScriptRoot 'init-sync-tables.cjs'
node $scriptPath @args
exit $LASTEXITCODE
