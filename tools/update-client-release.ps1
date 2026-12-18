param([Parameter(Mandatory=$true)][string]$Build,[switch]$StopBackgroundInstance)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent))
$source=(Resolve-Path -LiteralPath $Build).Path
if([IO.Path]::GetDirectoryName($source) -ne $repo -or ([IO.Path]::GetFileName($source) -ne '博道咪.exe' -and [IO.Path]::GetFileName($source) -notlike '博道咪.next-*.exe' -and [IO.Path]::GetFileName($source) -notlike 'MomoPet.next-*.exe')){throw '请选择工作区生成的博道咪 EXE。'}
$target=Join-Path $repo '博道咪-发布版.exe'
$legacyTarget=Join-Path $repo 'MomoPet-发布版.exe'
$backupRoot=Join-Path $repo ('release\backups\'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backupRoot -Force|Out-Null
if(Test-Path -LiteralPath $target){Copy-Item -LiteralPath $target -Destination (Join-Path $backupRoot '博道咪-发布版.exe')}
if(Test-Path -LiteralPath $legacyTarget){Copy-Item -LiteralPath $legacyTarget -Destination (Join-Path $backupRoot 'MomoPet-发布版.exe')}
$instances=Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $target -or $_.Path -eq $legacyTarget}
foreach($instance in $instances){
    if($instance.CloseMainWindow()){$instance.WaitForExit(8000)|Out-Null}
    $instance.Refresh()
    if(!$instance.HasExited){
        if(!$StopBackgroundInstance){throw 'The old client is still running. Exit it before updating.'}
        # Only this exact release executable is in scope, never other Office apps or services.
        $verified=Get-Process -Id $instance.Id -ErrorAction SilentlyContinue
        if($verified -and ($verified.Path -eq $target -or $verified.Path -eq $legacyTarget)){Stop-Process -Id $verified.Id -Force;$verified.WaitForExit(8000)|Out-Null}
    }
}
Copy-Item -LiteralPath $source -Destination $target -Force
$expected=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
$actual=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
if($actual -ne $expected){throw 'Release copy verification failed.'}
& (Join-Path $PSScriptRoot 'create-client-shortcut.ps1') -Exe $target
if(Test-Path -LiteralPath $legacyTarget){Move-Item -LiteralPath $legacyTarget -Destination (Join-Path $backupRoot 'MomoPet-发布版-旧名称.exe') -Force}
$legacyShortcut=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'MomoPet.lnk'
if(Test-Path -LiteralPath $legacyShortcut){Move-Item -LiteralPath $legacyShortcut -Destination (Join-Path $backupRoot 'MomoPet-旧快捷方式.lnk') -Force}
Write-Output "Release: $target"
Write-Output "SHA256: $actual"
Write-Output "Previous release backup: $backupRoot"
