if(!$env:MOMOPET_STAGE_DIR -or !$env:MOMOPET_STUDIO_EXE){throw 'Use staged release builder'}
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\桌面提醒'))
$source = @((Join-Path $root 'src\Ui.cs'), (Join-Path $root 'src\TextSelection.cs'), (Join-Path $root 'src\OfficeComfort.cs'), (Join-Path $root 'src\MomoPet.cs'), (Join-Path $root 'src\SkinWardrobe.cs'), (Join-Path $root 'src\StashWorkspace.cs'), (Join-Path $root 'src\PetExperience.cs'), (Join-Path $root 'src\AiSearch.cs'), (Join-Path $root 'src\ImageEditor.cs'), (Join-Path $root 'src\AiPocket.cs'), (Join-Path $root 'src\AiCommunity.cs'), (Join-Path $root 'src\Messenger.cs'), (Join-Path $root 'src\MomoAccount.cs'), (Join-Path $root 'src\Launcher.cs'), (Join-Path $root 'src\ComplianceUpgrade.cs'), (Join-Path $root 'src\OcrContracts.cs'), (Join-Path $root 'src\EmbeddedRuntime.cs'))
$source += (Join-Path $root 'src\HealthCompanion.cs')
$source += (Join-Path $root 'src\CommunityCloud.cs')
$source += (Join-Path $root 'src\ClientLogin.cs')
$source += (Join-Path $root 'src\RetentionStudio.cs')
$source += (Join-Path $root 'src\MomoBackend.cs')
$source += (Join-Path $root 'src\StudioSplash.cs')
$source += (Join-Path $root 'src\StreetLogin.cs')
# 编译中间文件可落在暂存目录，成品成功后移回项目目录（受限环境下 csc 需要写临时资源文件）。
$binDir = $root
if ($env:MOMOPET_STAGE_DIR) { $binDir = $env:MOMOPET_STAGE_DIR; New-Item -ItemType Directory -Force -Path $binDir | Out-Null }
$clientIcon=Join-Path $root 'assets\normalized\momopet.ico'
# 图标设计不变时复用现有文件：本目录的安全钩子会拦截覆盖已有文件。
if (-not (Test-Path -LiteralPath $clientIcon)) { throw "缺少客户端图标";
    & (Join-Path $root 'tools\build-client-icon.ps1') -OutputPath $clientIcon
}
# 注意：本目录被外部 safe-delete 钩子保护，任何"覆盖/删除已存在文件"都会被拦截且脚本内接不住。
# 因此所有编译产物一律写到全新的带时间戳文件名，永不覆盖旧文件。
$stamp = Get-Date -Format 'MMdd-HHmmss'
$output = Join-Path $binDir '博道咪.exe'
if (Test-Path -LiteralPath $output) {
    # 不覆盖旧版：交付一个可在退出旧版后启动的更新文件。
    $output = Join-Path $binDir ('博道咪.next-' + $stamp + '.exe')
}
$ocrOutput = Join-Path $binDir ('MomoOcr.build-' + $stamp + '.exe')
function FirstAssembly($folder,$name) { Get-ChildItem -LiteralPath $folder -Filter $name -Recurse -File | Select-Object -First 1 -ExpandProperty FullName }
$compilerRoot = Join-Path $env:WINDIR 'Microsoft.NET'
$frameworkDir = Join-Path $compilerRoot 'Framework64\v4.0.30319'
$compiler = Join-Path $frameworkDir 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Get-ChildItem -LiteralPath $compilerRoot -Filter 'csc.exe' -Recurse -File |
        Where-Object { $_.FullName -like '*\Framework64\v4.0.*' } |
        Sort-Object -Property LastWriteTimeUtc -Descending | Select-Object -First 1 -ExpandProperty FullName
    if ($compiler) { $frameworkDir = Split-Path -Parent $compiler }
}
if (-not $compiler -or -not (Test-Path -LiteralPath $compiler)) { throw '未找到 .NET Framework 64 位编译器，请先安装 .NET Framework 4.x 开发组件' }
# 用真实进程工作目录启动 csc；Push-Location 不会改变原生进程的 CurrentDirectory。
function Invoke-Csc([string]$Exe, [string[]]$CscArgs, [string]$WorkDir) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.Arguments = (($CscArgs | ForEach-Object { '"' + ([string]$_).Replace('"', '\"') + '"' }) -join ' ')
    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    if ($stdout) { Write-Host $stdout }
    if ($stderr) { Write-Host $stderr }
    return $proc.ExitCode
}
$gacRoot = Join-Path $compilerRoot 'assembly'
$unionMetadata = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\UnionMetadata'
$windowsMetadata = Get-ChildItem -LiteralPath $unionMetadata -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'Windows.winmd')) } |
    Sort-Object -Property { [Version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'Windows.winmd' } | Select-Object -First 1
if (-not $windowsMetadata) { throw '未找到 Windows SDK 的 Windows.winmd，请安装 Windows 10/11 SDK' }
# 街景登录页依赖 WebView2 SDK：优先复用缓存，缺失时从 NuGet 下载一次。
$wv2Version = '1.0.4370.26'
$wv2Candidates = @(
    (Join-Path ([IO.Path]::GetTempPath()) ('MomoPet-webview2-' + $wv2Version)),
    (Join-Path ([IO.Path]::GetTempPath()) 'wv2sdk\pkg'),
    (Join-Path $root 'tools\webview2')
)
$wv2Root = $null
foreach ($candidate in $wv2Candidates) {
    if (Test-Path -LiteralPath (Join-Path $candidate 'lib\net462\Microsoft.Web.WebView2.Core.dll')) { $wv2Root = $candidate; break }
}
if (-not $wv2Root) { throw "缺少已缓存的 WebView2 SDK";
    $wv2Root = $wv2Candidates[0]
    New-Item -ItemType Directory -Force -Path $wv2Root | Out-Null
    $wv2Zip = Join-Path $wv2Root 'sdk.zip'
    $wv2Url = 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/' + $wv2Version
    Write-Host ('下载 WebView2 SDK ' + $wv2Version + ' …')
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri $wv2Url -OutFile $wv2Zip
    Expand-Archive -LiteralPath $wv2Zip -DestinationPath $wv2Root -Force
    Remove-Item -LiteralPath $wv2Zip -Force -ErrorAction SilentlyContinue
}
$wv2Core = Join-Path $wv2Root 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$wv2Wpf = Join-Path $wv2Root 'lib\net462\Microsoft.Web.WebView2.Wpf.dll'
$wv2Loader = Join-Path $wv2Root 'runtimes\win-x64\native\WebView2Loader.dll'
foreach ($wv2File in @($wv2Core, $wv2Wpf, $wv2Loader)) {
    if (-not (Test-Path -LiteralPath $wv2File)) { throw ('缺少 WebView2 组件：' + $wv2File) }
}
$streetHtml = Join-Path $root 'assets\street-login.html'
if (-not (Test-Path -LiteralPath $streetHtml)) { throw '缺少街景登录页：assets\street-login.html' }
# 编译临时文件放到可写暂存目录，避免项目目录的安全钩子拦截 csc 临时资源。
$payloadDir = Join-Path $binDir ('MomoPet-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $payloadDir -Force | Out-Null
# 先编译 OCR 助手：主程序会把它作为嵌入资源打进单文件 exe。
$ocrReferences = @($windowsMetadata,(FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\System.Runtime.WindowsRuntime') 'System.Runtime.WindowsRuntime.dll'),(Join-Path $frameworkDir 'System.Runtime.dll'))
$ocrSources = @((Join-Path $root 'src\OcrContracts.cs'),(Join-Path $root 'src\LocalOcr.cs'),(Join-Path $root 'src\LocalOcrRunner.cs'))
$ocrArguments = @('/nologo','/target:exe',('/out:'+ $ocrOutput),('/win32icon:'+ $clientIcon)) + ($ocrReferences | ForEach-Object { '/reference:'+$_ }) + $ocrSources
# csc 的默认 Win32 资源临时文件建在当前目录；切到可写暂存目录，避开项目目录防覆盖钩子。
$ocrExit = Invoke-Csc $compiler $ocrArguments $payloadDir
if ($ocrExit -ne 0) { throw "OCR helper compiler failed with exit code $ocrExit" }
# 便携运行时：把 Node 与 .agents 技能库压缩后嵌入，使 exe 在全新电脑上零安装即可运行。
# Node 体积较大，先用 gzip 压缩（体积约为原来的三分之一），运行时释放时解压还原。
$nodeSource = Join-Path $root '本地部署\node.exe'
if (-not (Test-Path -LiteralPath $nodeSource)) {
    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { throw '未找到 node.exe：请安装 Node.js，或把便携版放到 本地部署\node.exe' }
    $nodeSource = $nodeCommand.Source
}
$nodeGzip = Join-Path $payloadDir 'node.exe.gz'
if (-not (Test-Path -LiteralPath $nodeGzip) -or (Get-Item -LiteralPath $nodeGzip).LastWriteTimeUtc -lt (Get-Item -LiteralPath $nodeSource).LastWriteTimeUtc) {
    $nodeInput = [System.IO.File]::OpenRead($nodeSource)
    try {
        $nodeOutput = [System.IO.File]::Create($nodeGzip)
        try {
            $nodeCompressor = New-Object System.IO.Compression.GZipStream($nodeOutput, [System.IO.Compression.CompressionMode]::Compress)
            try { $nodeInput.CopyTo($nodeCompressor) } finally { $nodeCompressor.Dispose() }
        } finally { $nodeOutput.Dispose() }
    } finally { $nodeInput.Dispose() }
}
# 博道电商工作台：把整个 retention-studio 单文件 exe 再压一层，作为桌宠的 AI 模块随包分发。
$studioSource = $env:MOMOPET_STUDIO_EXE
if (-not $studioSource) { $studioSource = Join-Path $root '本地部署\retention-studio.exe' }
if (-not (Test-Path -LiteralPath $studioSource)) {
    $studioSource = Join-Path (Split-Path -Parent $root) '做持营AI化\release\做持营工作台.exe'
}
if (-not (Test-Path -LiteralPath $studioSource)) { throw '未找到工作台 exe：请放到 本地部署\retention-studio.exe' }
$studioGzip = Join-Path $payloadDir 'retention-studio.exe.gz'
if (-not (Test-Path -LiteralPath $studioGzip) -or (Get-Item -LiteralPath $studioGzip).LastWriteTimeUtc -lt (Get-Item -LiteralPath $studioSource).LastWriteTimeUtc) {
    $studioInput = [System.IO.File]::OpenRead($studioSource)
    try {
        $studioOutput = [System.IO.File]::Create($studioGzip)
        try {
            $studioCompressor = New-Object System.IO.Compression.GZipStream($studioOutput, [System.IO.Compression.CompressionMode]::Compress)
            try { $studioInput.CopyTo($studioCompressor) } finally { $studioCompressor.Dispose() }
        } finally { $studioOutput.Dispose() }
    } finally { $studioInput.Dispose() }
}
# 桌宠账号后端（Node + 表格存储 + OSS）：随 exe 携带，首次运行释放到本机。
$momoSource = Join-Path $root '本地部署\momo-server.cjs'
if (-not (Test-Path -LiteralPath $momoSource)) {
    $momoSource = Join-Path (Split-Path -Parent $root) '做持营AI化\.build-tmp\momo-server.cjs'
}
if (-not (Test-Path -LiteralPath $momoSource)) { throw '未找到桌宠后端：请放到 本地部署\momo-server.cjs' }
$momoGzip = Join-Path $payloadDir 'momo-server.cjs.gz'
if (-not (Test-Path -LiteralPath $momoGzip) -or (Get-Item -LiteralPath $momoGzip).LastWriteTimeUtc -lt (Get-Item -LiteralPath $momoSource).LastWriteTimeUtc) {
    $momoInput = [System.IO.File]::OpenRead($momoSource)
    try {
        $momoOutput = [System.IO.File]::Create($momoGzip)
        try {
            $momoCompressor = New-Object System.IO.Compression.GZipStream($momoOutput, [System.IO.Compression.CompressionMode]::Compress)
            try { $momoInput.CopyTo($momoCompressor) } finally { $momoCompressor.Dispose() }
        } finally { $momoOutput.Dispose() }
    } finally { $momoInput.Dispose() }
}
$skillsArchive = Join-Path $payloadDir 'agents-skills.zip'
$skillsRoot = Join-Path $root '.agents'
$archiveStream = [IO.File]::Create($skillsArchive)
try {
    $archive = New-Object IO.Compression.ZipArchive($archiveStream, [IO.Compression.ZipArchiveMode]::Create, $false)
    try {
        # 公开发行包只携带执行文件与说明。请求缓存、更新状态、依赖缓存和版本库元数据
        # 可能包含开发机上的历史内容，绝不能进入可分发 EXE。
        Get-ChildItem -LiteralPath $skillsRoot -Recurse -File | Where-Object {
            $_.Name -notlike 'request-*.json' -and $_.Name -notlike '.env*' -and $_.Extension -notin @('.pem','.key','.pfx') -and $_.Name -notmatch '(?i)(credential|secret|token|ai-config).*[.]json$' -and
            $_.Name -ne 'update-state.json' -and
            $_.FullName -notlike '*\node_modules\*' -and
            $_.FullName -notlike '*\.git\*'
        } | ForEach-Object {
            $relative = $_.FullName.Substring($skillsRoot.Length + 1).Replace('\','/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, '.agents/' + $relative, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
} finally { $archiveStream.Dispose() }
# 收集嵌入资源：动画帧 + OCR 助手 + AI 桥接脚本 + 合规词库 + 便携 Node + 技能库，全部打进 exe。
$references = @(
    (FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\PresentationFramework') 'PresentationFramework.dll'),
    (FirstAssembly (Join-Path $gacRoot 'GAC_64\PresentationCore') 'PresentationCore.dll'),
    (FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\WindowsBase') 'WindowsBase.dll'),
    (FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\System.Xaml') 'System.Xaml.dll'),
    (FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\System.IO.Compression') 'System.IO.Compression.dll'),
    (FirstAssembly (Join-Path $gacRoot 'GAC_MSIL\System.IO.Compression.FileSystem') 'System.IO.Compression.FileSystem.dll'),
    $wv2Core,
    $wv2Wpf
    # System.Management 由编译器默认引用（用于识别本机账号服务进程的命令行），不要再显式添加，否则重复引用报 CS1703
) | Where-Object { $_ }
$assetsRoot = Join-Path $root 'assets\normalized'
$resources = @(Get-ChildItem -LiteralPath $assetsRoot -Recurse -File -Filter '*.png' | Where-Object { $_.Name -ne 'edge-peek-new.png' -and $_.FullName -notlike '*\skin-actions\*' } | ForEach-Object {
    $relative = $_.FullName.Substring($assetsRoot.Length + 1) -replace '\\','.'
    '/resource:' + $_.FullName + ',assets.normalized.' + $relative
})
$resources += @(
    ('/resource:' + $ocrOutput + ',MomoOcr.exe'),
    ('/resource:' + (Join-Path $root 'wind_bridge\wind_ai_search.mjs') + ',wind_bridge.wind_ai_search.mjs'),
    ('/resource:' + (Join-Path $root 'wind_bridge\image_ai.mjs') + ',wind_bridge.image_ai.mjs'),
    ('/resource:' + (Join-Path $root 'compliance-rules.txt') + ',compliance-rules.txt'),
    ('/resource:' + $nodeGzip + ',node.exe.gz'),
    ('/resource:' + $skillsArchive + ',agents-skills.zip'),
    ('/resource:' + $studioGzip + ',retention-studio.exe.gz'),
    ('/resource:' + $momoGzip + ',momo-server.cjs.gz'),
    ('/resource:' + $wv2Core + ',Microsoft.Web.WebView2.Core.dll'),
    ('/resource:' + $wv2Wpf + ',Microsoft.Web.WebView2.Wpf.dll'),
    ('/resource:' + $wv2Loader + ',WebView2Loader.dll'),
    ('/resource:' + $streetHtml + ',street-login.html')
)
$arguments = @('/nologo','/target:winexe',('/out:'+ $output),('/win32icon:'+ $clientIcon),('/resource:'+ $clientIcon+',momopet.ico')) + ($references | ForEach-Object { '/reference:'+$_ }) + $resources + $source
$compileExit = Invoke-Csc $compiler $arguments $payloadDir
if ($compileExit -ne 0) { throw "C# compiler failed with exit code $compileExit" }

$assembly=[Reflection.Assembly]::ReflectionOnlyLoadFrom($output)
foreach($name in @('MomoOcr.exe','retention-studio.exe.gz','node.exe.gz','agents-skills.zip','momo-server.cjs.gz','WebView2Loader.dll')){if($assembly.GetManifestResourceNames() -notcontains $name){throw ('Missing: '+$name)}}
$stream=$assembly.GetManifestResourceStream('retention-studio.exe.gz')
$gzip=New-Object IO.Compression.GZipStream($stream,[IO.Compression.CompressionMode]::Decompress)
$sha=[Security.Cryptography.SHA256]::Create()
try{$actual=[BitConverter]::ToString($sha.ComputeHash($gzip)).Replace('-','')}finally{$gzip.Dispose();$stream.Dispose();$sha.Dispose()}
if($actual -ne (Get-FileHash -LiteralPath $studioSource -Algorithm SHA256).Hash){throw 'Studio hash mismatch'}
Write-Host ('EMBEDDED_STUDIO_OK '+$actual)
Write-Host ('PET_OK '+$output)
