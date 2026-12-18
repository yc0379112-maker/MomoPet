param(
    [string]$Exe = (Join-Path (Split-Path $PSScriptRoot -Parent) '博道咪-发布版.exe'),
    [string]$Destination = [Environment]::GetFolderPath('DesktopDirectory')
)
$ErrorActionPreference='Stop'
$target=(Resolve-Path -LiteralPath $Exe).Path
$shortcutPath=Join-Path $Destination '博道咪.lnk'
if(Test-Path -LiteralPath $shortcutPath){
    $previous=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
    if($previous.TargetPath -ne $target){
        Copy-Item -LiteralPath $shortcutPath -Destination ($shortcutPath+'.backup-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
    }
}
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath=$target
$shortcut.WorkingDirectory=Split-Path $target -Parent
$shortcut.IconLocation=$target+',0'
$shortcut.Description='博道咪桌面伙伴 · 登录后遇见你的小猫'
$shortcut.WindowStyle=1
$shortcut.Save()
Write-Output "Shortcut: $shortcutPath"
