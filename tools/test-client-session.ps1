param([Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase,System.Web.Extensions
Add-Type -Path (Join-Path $PSScriptRoot 'ClientAuthFixture.cs')
$assembly=[Reflection.Assembly]::LoadFrom((Resolve-Path $Exe))
$folder=Join-Path (Split-Path $PSScriptRoot -Parent) ('test-output\client-session-'+[Guid]::NewGuid().ToString('N'))
$env:MOMOPET_DATA_DIR=Join-Path $folder 'data'
[IO.Directory]::CreateDirectory($env:MOMOPET_DATA_DIR)|Out-Null
$auth=$assembly.GetType('MomoPetApp.ClientAuthentication');$store=$assembly.GetType('MomoPetApp.ClientAccountStore')
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
function Check($condition,$message){if(!$condition){throw $message};Write-Output ('PASS: '+$message)}
function Field($obj,$name){return ,$obj.GetType().GetField($name,$flags).GetValue($obj)}
function Call($obj,$name){$obj.GetType().GetMethod($name,$flags).Invoke($obj,@())}
function PumpUntil($condition){
    $deadline=[DateTime]::UtcNow.AddSeconds(35)
    while(!( & $condition)){
        if([DateTime]::UtcNow -gt $deadline){throw 'Timed out waiting for the client state transition'}
        $frame=[Windows.Threading.DispatcherFrame]::new()
        $clock=[Windows.Threading.DispatcherTimer]::new();$clock.Interval=[TimeSpan]::FromMilliseconds(40)
        $clock.Add_Tick({$frame.Continue=$false});$clock.Start()
        [Windows.Threading.Dispatcher]::PushFrame($frame);$clock.Stop()
    }
}
$server=[ClientAuthFixture]::new()
try {
    $account=[Activator]::CreateInstance($assembly.GetType('MomoPetApp.MomoAccountState'))
    $account.ServerBase=$server.Url;$account.SkinId='default';$account.RememberSession=$true
    $arguments=@($account,$null,'client_test','fixture-password',$null,$false,$false)
    $result=$auth.GetMethod('Authenticate').Invoke($null,$arguments)
    Check ($result.Account.MemberId -eq 'fixture' -and $server.LastPath -eq '/api/momo/auth/login') 'Existing password login endpoint and member identity are reused'
    $body=ConvertFrom-Json $server.LastBody
    Check ($body.username -eq 'client_test' -and $body.password -eq 'fixture-password') 'Existing username/password field names are preserved'
    $resume=$auth.GetMethod('Authenticate').Invoke($null,@($account,$result.Token,$null,$null,$null,$false,$true))
    Check ($server.LastPath -eq '/api/momo/auth/me' -and $server.LastAuthorization -eq 'Bearer fixture-session') 'Remembered sessions are validated on the server before entry'
    $server.Malformed=$true
    $rejected=$false;try{$auth.GetMethod('Authenticate').Invoke($null,$arguments)|Out-Null}catch{$rejected=$true}
    Check $rejected 'Incomplete service responses cannot start the desktop'
    $server.Malformed=$false
    $store.GetMethod('Save').Invoke($null,@($result.Account,$result.Token))|Out-Null
    $app=[Windows.Application]::new();$app.ShutdownMode='OnExplicitShutdown'
    $client=[Activator]::CreateInstance($assembly.GetType('MomoPetApp.MomoClient'),[object[]]@($app))
    $client.Start()
    $login=Field $client 'login'
    $server.ReplyStatus=401
    Call $login 'Submit'
    PumpUntil { !(Field $login 'busy') }
    Check (!(Field $login 'resume') -and $null -eq (Field $client 'controller')) 'Expired session stays on password login and never starts the pet'
    (Field $login 'username').Text='client_test';(Field $login 'password').Password='fixture-password'
    Call $login 'Submit'
    PumpUntil { !(Field $login 'busy') }
    Check ((Field $login 'status').Text -eq 'Wrong credentials' -and $null -eq (Field $client 'controller')) 'Wrong password remains visible and retryable'
    $server.ReplyStatus=200
    Call $login 'Submit'
    PumpUntil { $null -ne (Field $client 'controller') }
    $controller=Field $client 'controller'
    Check ((Field $controller 'pet').IsVisible -and $null -eq (Field $client 'login')) 'Successful login closes the gate and shows the pet'
    Check ((Field $controller 'momoAccount').MemberId -eq 'fixture') 'Desktop modules receive the same validated account'
    Call $controller 'BuildMessengerPanel'|Out-Null
    Call $controller 'RefreshMessengerBody'|Out-Null
    $peer=[Activator]::CreateInstance($assembly.GetType('MomoPetApp.MomoRemoteMember'));$peer.Id='fixture-peer'
    $controller.GetType().GetField('selectedMessengerMember',$flags).SetValue($controller,$peer)
    (Field $controller 'messengerInput').Text="First line`r`nSecond line"
    Call $controller 'SendMomoMessage'
    PumpUntil { $null -ne $server.MessageBody }
    $sent=ConvertFrom-Json $server.MessageBody
    Check ($sent.content.Replace("`r`n","`n") -eq "First line`nSecond line") 'Message request preserves line breaks end-to-end'
    PumpUntil { !(Field $controller 'messengerSendBusy') }
    Call $controller 'LogoutMomoAccount'
    Check ($null -eq (Field $client 'controller') -and (Field $client 'login').IsVisible) 'Sign-out returns to a fresh login page'
    Check (!(Field $controller 'pet').IsVisible -and !(Field $controller 'messengerPollTimer').IsEnabled -and !(Field $controller 'healthTimer').IsEnabled) 'Sign-out stops the pet, mailbox polling and health reminders'
    Check ($app.Windows.Count -eq 1) 'No old account work windows remain after sign-out'
    $login=Field $client 'login'
    (Field $login 'password').Password='fixture-password'
    Call $login 'Submit'
    PumpUntil { $null -ne (Field $client 'controller') }
    Check ((Field (Field $client 'controller') 'pet').IsVisible) 'Signing in again creates a working new desktop session'
    (Field $client 'controller').StopDesktopSession($true)
} finally { $server.Dispose() }
Write-Output 'All authentication and lifecycle checks used only a loopback mock service and isolated test data.'
