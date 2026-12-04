#Requires -Version 7.4
# register the daily laptop pull of the box backup as a scheduled task for the current user
[CmdletBinding(SupportsShouldProcess)]
param(
  [string]$Destination = "D:\backups\taxhacker",
  [string]$TaskName = "TaxHacker backup pull",
  [string]$At = "09:00"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$script = Join-Path $PSScriptRoot "pull-backup.ps1"
$pwsh = (Get-Command pwsh).Source
$Destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$user = [Security.Principal.WindowsIdentity]::GetCurrent()

$action = New-ScheduledTaskAction -Execute $pwsh `
  -Argument "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File `"$script`" -Destination `"$Destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# interactive logon: the task only runs while the user is logged on, when the ssh key and agent are available
$principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)

if ($PSCmdlet.ShouldProcess($Destination, "create and restrict to $($user.Name) with icacls")) {
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  # it holds .env and db.dump
  & icacls $Destination /inheritance:r /grant:r "*$($user.User.Value):(OI)(CI)F" /q | Out-Null
}
if ($PSCmdlet.ShouldProcess($TaskName, "register daily at $At running $pwsh -File $script -Destination $Destination")) {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description "Pull the newest TaxHacker box backup to $Destination (log: $Destination\pull.log)" -Force | Out-Null
  Write-Host "registered '$TaskName': daily at $At, pulls to $Destination"
}
