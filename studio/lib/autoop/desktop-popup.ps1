param([Parameter(Mandatory=$true)][string]$Payload)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$json = [System.IO.File]::ReadAllText($Payload, [System.Text.Encoding]::UTF8)
$d = $json | ConvertFrom-Json

[System.Windows.Forms.Application]::EnableVisualStyles()

$fontName = 'Microsoft YaHei UI'
$form = New-Object System.Windows.Forms.Form
$form.Text = [string]$d.title
$form.TopMost = $true
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ShowInTaskbar = $true
$form.ClientSize = New-Object System.Drawing.Size(420, 210)
$form.Font = New-Object System.Drawing.Font($fontName, 10)
$form.BackColor = [System.Drawing.Color]::White
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
# 放到屏幕左下角：不遮挡右侧内嵌浏览器，方便边看边确认
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(16, ($wa.Bottom - $form.Height - 16))

$kind = [string]$d.kind

$head = New-Object System.Windows.Forms.Label
$head.Text = [string]$d.head
$head.Font = New-Object System.Drawing.Font($fontName, 12, [System.Drawing.FontStyle]::Bold)
if ($kind -eq 'manual') { $head.ForeColor = [System.Drawing.Color]::FromArgb(180, 35, 24) } else { $head.ForeColor = [System.Drawing.Color]::FromArgb(31, 94, 255) }
$head.AutoSize = $true
$head.Location = New-Object System.Drawing.Point(16, 12)
$form.Controls.Add($head)

$lbl = New-Object System.Windows.Forms.Label
$lbl.Text = [string]$d.message
$lbl.Location = New-Object System.Drawing.Point(18, 46)
$lbl.Size = New-Object System.Drawing.Size(384, 86)
$lbl.AutoSize = $false
$form.Controls.Add($lbl)

$btnOk = New-Object System.Windows.Forms.Button
$btnOk.Text = [string]$d.okText
$btnOk.Size = New-Object System.Drawing.Size(140, 36)
$btnOk.Location = New-Object System.Drawing.Point(262, 156)
$btnOk.DialogResult = [System.Windows.Forms.DialogResult]::OK
$form.Controls.Add($btnOk)

$btnCancel = New-Object System.Windows.Forms.Button
$btnCancel.Text = [string]$d.cancelText
$btnCancel.Size = New-Object System.Drawing.Size(116, 36)
$btnCancel.Location = New-Object System.Drawing.Point(136, 156)
$btnCancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.Controls.Add($btnCancel)

$form.AcceptButton = $btnOk
$form.CancelButton = $btnCancel
$result = $form.ShowDialog()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { exit 0 } else { exit 1 }
