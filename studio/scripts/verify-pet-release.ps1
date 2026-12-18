$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
$stage=(Resolve-Path $args[0]).Path
$pet=Join-Path $stage 'pet\博道咪.exe'
$target=Join-Path $project ('博道咪-电商运营平台正式版-'+(Get-Date -Format 'MMdd-HHmmss')+'.exe')
$assembly=[Reflection.Assembly]::ReflectionOnlyLoadFrom($pet)
if(!$assembly.EntryPoint){throw 'Missing entry point'}
$stream=$assembly.GetManifestResourceStream('retention-studio.exe.gz')
$gzip=New-Object IO.Compression.GZipStream($stream,[IO.Compression.CompressionMode]::Decompress)
$extracted=Join-Path $stage ('studio-verified-'+[guid]::NewGuid().ToString('N')+'.exe')
$dest=[IO.File]::Open($extracted,[IO.FileMode]::CreateNew)
try{$gzip.CopyTo($dest)}finally{$dest.Dispose();$gzip.Dispose();$stream.Dispose()}
if((Get-FileHash -LiteralPath $extracted).Hash -ne (Get-FileHash -LiteralPath (Join-Path $stage 'retention-studio.exe')).Hash){throw 'Embedded app mismatch'}
& node (Join-Path $PSScriptRoot 'verify-studio-bundle.cjs') $extracted
if($LASTEXITCODE){exit $LASTEXITCODE}
[IO.File]::Copy($pet,$target,$false)
if((Get-FileHash -LiteralPath $pet).Hash -ne (Get-FileHash -LiteralPath $target).Hash){throw 'Release mismatch'}
$f=Get-Item -LiteralPath $target
$f.FullName;$f.Length;(Get-FileHash -LiteralPath $target).Hash
