param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase,System.Web.Extensions
$repo=Split-Path $PSScriptRoot -Parent
$folder=Join-Path $repo ('test-output\client-'+[Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($folder)|Out-Null
$env:MOMOPET_DATA_DIR=Join-Path $folder 'data'
$assembly=[Reflection.Assembly]::LoadFrom((Resolve-Path $Exe))
$type=$assembly.GetType('MomoPetApp.ClientLoginWindow')
$store=$assembly.GetType('MomoPetApp.ClientAccountStore')
$auth=$assembly.GetType('MomoPetApp.ClientAuthentication')
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
function Check($value,$message){if(!$value){throw $message};Write-Output ('PASS: '+$message)}
function Field($obj,$name){return ,$obj.GetType().GetField($name,$flags).GetValue($obj)}
function Call($obj,$name){$obj.GetType().GetMethod($name,$flags).Invoke($obj,@())}
function Render($window,$name,$width,$height){
    $view=$window.Content
    $view.Measure([Windows.Size]::new($width,$height));$view.Arrange([Windows.Rect]::new(0,0,$width,$height));$view.UpdateLayout()
    $bitmap=[Windows.Media.Imaging.RenderTargetBitmap]::new($width,$height,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($view)
    $encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new();$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $out=Join-Path $folder ($name+'.png');$stream=[IO.File]::Create($out)
    try{$encoder.Save($stream)}finally{$stream.Dispose()}
    Write-Output $out
}
$app=[Windows.Application]::new();$app.ShutdownMode='OnExplicitShutdown'
$window=[Activator]::CreateInstance($type)
Check ($window.Title -eq '博道咪 · 登录') 'Client window uses the 博道咪 brand'
Check ($app.Windows.Count -eq 1) 'Before authentication, only the login window exists; no pet or reminders'
Check (!(Test-Path (Join-Path $env:MOMOPET_DATA_DIR 'app'))) 'Login appears without extracting the desktop runtime'
Call $window 'Submit'
Check ((Field $window 'status').Text -eq '请填写账号和密码。') 'Empty form stays on login with a useful message'
Render $window 'login' 940 640
$loginText=New-Object System.Collections.Generic.List[string]
function CollectText($node){
    if($node -is [Windows.Controls.TextBlock]){$loginText.Add($node.Text)}
    $count=0;try{$count=[Windows.Media.VisualTreeHelper]::GetChildrenCount($node)}catch{}
    for($i=0;$i -lt $count;$i++){CollectText ([Windows.Media.VisualTreeHelper]::GetChild($node,$i))}
}
CollectText $window.Content
$allText=$loginText -join "`n"
Check (!$allText.Contains('MomoPet') -and !$allText.Contains('Momo ')) 'Login page has no old public brand name'
Check (!$allText.Contains('让忙碌的日常') -and !$allText.Contains('陪你专注') -and !$allText.Contains('沿用原有桌宠')) 'Requested promotional and account-source copy was removed'
(Field $window 'modeButton').RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
Check ((Field $window 'nicknameField').Visibility -eq 'Visible') 'Registration exposes nickname in the same client'
Render $window 'register' 940 700
(Field $window 'modeButton').RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
# Match the compact breakpoint without displaying the window.
(Field $window 'hero').Visibility='Collapsed';$window.Content.ColumnDefinitions[0].Width=[Windows.GridLength]::new(0);$window.Content.ColumnDefinitions[1].Width=[Windows.GridLength]::new(1,[Windows.GridUnitType]::Star)
Render $window 'compact-login' 480 600
$window.Close()

$account=[Activator]::CreateInstance($assembly.GetType('MomoPetApp.MomoAccountState'))
$account.ServerBase='http://127.0.0.1';$account.MemberId='local-test';$account.Username='client-test';$account.Nickname='测试伙伴';$account.SkinId='default';$account.RememberSession=$true
$store.GetMethod('Save').Invoke($null,@($account,'synthetic-test-token'))|Out-Null
$args=[object[]]@($null);$loaded=$store.GetMethod('Load').Invoke($null,$args)
Check ($args[0] -eq 'synthetic-test-token') 'Remembered session uses the existing encrypted account store'
Check (![Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes((Join-Path $env:MOMOPET_DATA_DIR 'momo-account-token.dat'))).Contains('synthetic-test-token')) 'Persisted token is not plaintext'
$window=[Activator]::CreateInstance($type)
Check (Field $window 'resume') 'Remembered account offers explicit entry instead of showing the pet immediately'
Render $window 'returning-user' 940 640
(Field $window 'passwordButton').RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
Check (!(Field $window 'resume') -and (Field $window 'passwordField').Visibility -eq 'Visible') 'Switch account returns to password login'
$window.Close()
$account.RememberSession=$false
$store.GetMethod('Save').Invoke($null,@($account,'synthetic-test-token'))|Out-Null
Check (!(Test-Path (Join-Path $env:MOMOPET_DATA_DIR 'momo-account-token.dat'))) 'Not remembering removes the persisted token'
Check (!(Test-Path (Join-Path $env:MOMOPET_DATA_DIR 'momo-account-token.dat.bak'))) 'Not remembering removes token backups too'
Write-Output ('Preview folder: '+$folder)
