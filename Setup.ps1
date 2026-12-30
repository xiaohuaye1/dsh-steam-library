param([switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Security
[Windows.Forms.Application]::EnableVisualStyles()
$folder = Join-Path $env:LOCALAPPDATA 'DshSteam'
$file = Join-Path $folder 'settings.json'
$saved = @{steamid='';country='CN';encryptedKey=''}
if (Test-Path -LiteralPath $file) {
    try { $saved = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { if (-not $Check) { [void][Windows.Forms.MessageBox]::Show('旧配置无法读取。保存后将重新生成。') } }
}
function Protect-SteamSecret([string]$Value) {
    $bytes = [Text.Encoding]::ASCII.GetBytes($Value)
    return [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,'CurrentUser'))
}
$form = New-Object Windows.Forms.Form
$form.Text = 'Steam 游戏助手  ·  DeepSeek Harness'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.ClientSize = New-Object Drawing.Size(540,454)
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI',10)
$form.AutoScaleMode = 'Dpi'
$form.BackColor = [Drawing.Color]::White
function New-SteamControl($kind, $caption, $x, $y, $w, $h) {
    $c = New-Object ("Windows.Forms." + $kind)
    $c.Text = $caption
    $c.SetBounds($x,$y,$w,$h)
    $form.Controls.Add($c)
    return $c
}
$heading = New-SteamControl Label 'Steam 游戏助手' 24 16 300 36
$heading.Font = New-Object Drawing.Font('Microsoft YaHei UI',15,[Drawing.FontStyle]::Bold)
$heading.ForeColor = [Drawing.Color]::FromArgb(16,65,105)
$copy = New-SteamControl Button '复制插件目录' 368 17 148 34
$rootPath = $PSScriptRoot
$copy.Add_Click({
    [Windows.Forms.Clipboard]::SetText($rootPath)
    $copy.Text = '已复制路径'
})
$null = New-SteamControl Label '在 Harness 的「插件 → 添加插件」中粘贴目录，安装后选标准模式。' 24 60 500 32
$null = New-SteamControl Label '默认 SteamID64（可选，17 位）' 24 100 345 24
$null = New-SteamControl Label '商店地区' 394 100 124 24
$idBox = New-SteamControl TextBox ([string]$saved.steamid) 24 128 350 30
$region = New-SteamControl TextBox ([string]$saved.country) 394 128 122 30
$region.CharacterCasing = 'Upper'
$null = New-SteamControl Label 'Steam Web API Key（可选，完整游戏库和排行需要）' 24 177 380 26
$link = New-SteamControl LinkLabel 'Steam 官方申请' 404 177 116 26
$link.Add_LinkClicked({ Start-Process 'https://steamcommunity.com/dev/apikey' })
$keyBox = New-SteamControl TextBox '' 24 207 492 30
$keyBox.UseSystemPasswordChar = $true
$clear = New-SteamControl CheckBox '移除已保存的 Key' 24 244 200 27
$clear.Enabled = [bool]$saved.encryptedKey
$clear.Add_CheckedChanged({ $keyBox.Enabled = -not $clear.Checked })
$info = if ($saved.encryptedKey) { '已有 Key，留空可保留。' } else { '仅查价格时所有字段均可留空。' }
$null = New-SteamControl Label $info 231 247 290 27
$desc = New-SteamControl Label '无需 Steam 密码。Key 由当前 Windows 用户加密保存，仅发往 Steam Web API。查询结果会进入 DeepSeek 会话，使用共享环境时请留意隐私。' 24 286 492 74
$desc.ForeColor = [Drawing.Color]::FromArgb(74,94,109)
$save = New-SteamControl Button '保存设置' 238 386 132 42
$save.FlatStyle = 'Flat'
$save.BackColor = [Drawing.Color]::FromArgb(20,92,153)
$save.ForeColor = [Drawing.Color]::White
$cancel = New-SteamControl Button '关闭' 384 386 132 42
$cancel.Add_Click({ $form.Close() })
$form.AcceptButton = $save
$form.CancelButton = $cancel
$save.Add_Click({
    try {
        $sid = $idBox.Text.Trim()
        $cc = $region.Text.Trim().ToUpperInvariant()
        if (!$cc) { $cc = 'CN' }
        if ($sid -and ($sid -notmatch '^[0-9]{17}$' -or [long]$sid -le 76561197960265728 -or [long]$sid -gt 76561202255233023)) { throw '请填写有效的 17 位个人 SteamID64，或留空。' }
        if ($cc -notmatch '^[A-Z]{2}$') { throw '商店地区请用两个字母，例如 CN 或 US。' }
        $encrypted = [string]$saved.encryptedKey
        if ($clear.Checked) { $encrypted = '' }
        elseif ($keyBox.Text.Trim()) {
            if ($keyBox.Text.Trim() -notmatch '^[a-fA-F0-9]{32}$') { throw 'Steam Web API Key 应为 32 位十六进制字符。' }
            $encrypted = Protect-SteamSecret $keyBox.Text.Trim()
        }
        [void][IO.Directory]::CreateDirectory($folder)
        $json = @{steamid=$sid;country=$cc;encryptedKey=$encrypted} | ConvertTo-Json
        [IO.File]::WriteAllText($file,$json,[Text.UTF8Encoding]::new($false))
        [void][Windows.Forms.MessageBox]::Show('设置已保存，下次查询生效。','Steam 游戏助手')
        $form.Close()
    } catch { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'保存失败') }
})
if ($Check) { Write-Output $form.Controls.Count }
else { [void]$form.ShowDialog() }
$form.Dispose()
