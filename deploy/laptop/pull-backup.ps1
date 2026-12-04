#Requires -Version 7.4
# pull the newest daily box backup to this laptop, verify it file by file and keep it restorable
[CmdletBinding(SupportsShouldProcess, DefaultParameterSetName = "Pull")]
param(
  [string]$Destination = "D:\backups\taxhacker",
  [Parameter(ParameterSetName = "Pull")]
  [ValidatePattern('^\d{4}-\d{2}-\d{2}$')]
  [string]$Day,
  [Parameter(Mandatory, ParameterSetName = "Assemble")]
  [ValidatePattern('^\d{4}-\d{2}-\d{2}$')]
  [string]$Assemble,
  [Parameter(Mandatory, ParameterSetName = "Assemble")]
  [string]$To,
  [Parameter(Mandatory, ParameterSetName = "Verify")]
  [ValidatePattern('^\d{4}-\d{2}-\d{2}$')]
  [string]$Verify,
  [string]$BoxHost = "192.168.42.190",
  [string]$BoxRoot = "taxhacker-backups",
  [string]$BoxStatusDir = "taxhacker/data/backup-status",
  [int]$KeepDaily = 14,
  [int]$KeepMonthly = 12
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$DayPattern = '^\d{4}-\d{2}-\d{2}$'
# the hash list names files only, and restore.sh fails on a day without data/
$DayDirs = @("data", "data/uploads")
$openSsh = Join-Path $env:SystemRoot "System32\OpenSSH"
# Git's ssh may come first on PATH; the task relies on the Windows agent and keys
$ssh = if (Test-Path -LiteralPath "$openSsh\ssh.exe") { "$openSsh\ssh.exe" } else { (Get-Command ssh).Source }
$scp = if (Test-Path -LiteralPath "$openSsh\scp.exe") { "$openSsh\scp.exe" } else { (Get-Command scp).Source }
$tar = Join-Path $env:SystemRoot "System32\tar.exe"
$sshOptions = @("-o", "BatchMode=yes", "-o", "ConnectTimeout=10")
$Destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$imagesDir = Join-Path $Destination "images"
$logFile = Join-Path $Destination "pull.log"

function Get-Stamp { Get-Date -Format "yyyy-MM-dd'T'HH:mm:ssK" }

function Format-Size([long]$Bytes) {
  if ($Bytes -ge 1GB) { return "{0:N1} GB" -f ($Bytes / 1GB) }
  if ($Bytes -ge 1MB) { return "{0:N1} MB" -f ($Bytes / 1MB) }
  return "{0:N0} KB" -f ($Bytes / 1KB)
}

function ConvertTo-ShellWord([string]$Value) { "'" + ($Value -replace "'", "'\''") + "'" }

# the login shell on the box is fish, so the bash script travels base64-encoded inside one single-quoted word
function Get-BoxCommand([string]$Script, [hashtable]$Vars = @{}) {
  $lines = @(
    "set -euo pipefail"
    "root=$(ConvertTo-ShellWord $BoxRoot)"
    "status=$(ConvertTo-ShellWord $BoxStatusDir)"
    'case $root in /*) ;; *) root=$HOME/$root ;; esac'
    'case $status in /*) ;; *) status=$HOME/$status ;; esac'
  )
  foreach ($name in $Vars.Keys) { $lines += "$name=$(ConvertTo-ShellWord $Vars[$name])" }
  $text = (($lines + $Script) -join "`n") -replace "`r", ""
  $encoded = [Convert]::ToBase64String($utf8.GetBytes($text))
  "bash -c 'eval `"`$(printf %s $encoded | base64 -d)`"'"
}

function Invoke-Box([string]$Script, [hashtable]$Vars = @{}) {
  & $ssh -n @sshOptions $BoxHost (Get-BoxCommand $Script $Vars)
}

function Assert-SafePath([string]$Path) {
  if ($Path -match '(^|/)\.\.?(/|$)' -or $Path -match '^/' -or $Path -match '[\\:*?"<>|\x00-\x1f]') {
    throw "unsupported path in the hash list: $Path"
  }
}

function Read-HashLines([string[]]$Lines) {
  $files = [ordered]@{}
  $images = [ordered]@{}
  foreach ($line in $Lines) {
    if (-not $line) { continue }
    # sha256sum starts a line with a backslash when the name needs escaping; such names are refused here
    if ($line -notmatch '^([0-9a-f]{64}) [ *](.+)$') { throw "unexpected hash line: $line" }
    $hash = $Matches[1]
    $path = $Matches[2] -replace '^\./', ''
    if ($path -match '^images/([^/]+)$') {
      $name = $Matches[1]
      if ($name -notmatch '^[A-Za-z0-9._-]+$') { throw "unsupported image name: $name" }
      $images[$name] = $hash
      continue
    }
    Assert-SafePath $path
    if ($files.Contains($path)) { throw "duplicate path (names differ only in case?): $path" }
    $files[$path] = $hash
  }
  [pscustomobject]@{ Files = $files; Images = $images }
}

function Read-HashFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  Read-HashLines @(Get-Content -LiteralPath $Path)
}

function Get-HeldDays {
  if (-not (Test-Path -LiteralPath $Destination)) { return @() }
  @(Get-ChildItem -LiteralPath $Destination -Directory | Where-Object Name -Match $DayPattern | ForEach-Object { $_.Name } | Sort-Object)
}

function Get-NewestHeldDay {
  $held = @(Get-HeldDays)
  if ($held.Count) { $held[-1] } else { $null }
}

function Test-Hash([string]$Path, [string]$Hash) {
  (Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Hash
}

function Get-DayProblems([string]$Dir, $List, [string]$ImagesDir, [switch]$HashImages) {
  $problems = [Collections.Generic.List[string]]::new()
  foreach ($sub in $DayDirs) {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir $sub) -PathType Container)) { $problems.Add("missing directory $sub") }
  }
  foreach ($path in $List.Files.Keys) {
    $file = Join-Path $Dir $path
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { $problems.Add("missing $path") }
    elseif (-not (Test-Hash $file $List.Files[$path])) { $problems.Add("checksum mismatch $path") }
  }
  foreach ($name in $List.Images.Keys) {
    $file = Join-Path $ImagesDir $name
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { $problems.Add("missing image $name") }
    elseif ($HashImages -and -not (Test-Hash $file $List.Images[$name])) { $problems.Add("checksum mismatch image $name") }
  }
  , $problems
}

function Get-KeptDays([string[]]$Days) {
  $sorted = @($Days | Sort-Object -Unique)
  $keep = [Collections.Generic.SortedSet[string]]::new()
  foreach ($d in @($sorted | Select-Object -Last $KeepDaily)) { [void]$keep.Add($d) }
  $months = @($sorted | Group-Object { $_.Substring(0, 7) } | Sort-Object Name | Select-Object -Last $KeepMonthly)
  foreach ($month in $months) { [void]$keep.Add(@($month.Group | Sort-Object)[0]) }
  , $keep
}

function Get-ImageReferences([string[]]$Days) {
  $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($d in $Days) {
    $manifest = Read-HashFile (Join-Path $Destination "$d\MANIFEST.sha256")
    # without a readable manifest the images this day needs are unknown, so nothing is deleted
    if (-not $manifest) { return $null }
    foreach ($name in $manifest.Images.Keys) { [void]$names.Add($name) }
  }
  , $names
}

function Get-RetentionPlan([string[]]$Days, [string]$Pending, [string[]]$PendingImages = @()) {
  $keep = Get-KeptDays $Days
  $prune = @($Days | Where-Object { -not $keep.Contains($_) })
  $referenced = Get-ImageReferences @($keep | Where-Object { $_ -ne $Pending })
  if ($null -ne $referenced) { foreach ($name in $PendingImages) { [void]$referenced.Add($name) } }
  $dropImages = @()
  if ($null -ne $referenced -and (Test-Path -LiteralPath $imagesDir)) {
    $dropImages = @(Get-ChildItem -LiteralPath $imagesDir -File | Where-Object {
        $_.Name.EndsWith(".partial") -or -not $referenced.Contains($_.Name)
      } | ForEach-Object { $_.Name })
  }
  [pscustomobject]@{ Keep = @($keep); Prune = $prune; DropImages = $dropImages }
}

function Invoke-Retention {
  $plan = Get-RetentionPlan @(Get-HeldDays)
  foreach ($d in $plan.Prune) { Remove-Item -LiteralPath (Join-Path $Destination $d) -Recurse -Force }
  foreach ($name in $plan.DropImages) { Remove-Item -LiteralPath (Join-Path $imagesDir $name) -Force }
  $plan
}

function Write-BoxStatus([bool]$Ok) {
  $json = [ordered]@{ day = Get-NewestHeldDay; pulledAt = Get-Stamp; ok = $Ok; host = $env:COMPUTERNAME } |
    ConvertTo-Json -Compress
  Invoke-Box 'mkdir -p "$status"
printf "%s\n" "$json" >"$status/laptop.json.tmp"
mv "$status/laptop.json.tmp" "$status/laptop.json"' @{ json = $json }
  $json
}

function Write-Log([string]$Message) {
  Add-Content -LiteralPath $logFile -Value "$(Get-Stamp) $Message" -Encoding utf8NoBOM
}

function Get-BoxList([string]$TargetDay) {
  $lines = @(Invoke-Box 'cd "$root/daily/$day"
[ -f MANIFEST.sha256 ] || { echo "no MANIFEST.sha256 in $day" >&2; exit 3; }
sha256sum ./MANIFEST.sha256
cat MANIFEST.sha256
if [ -d data ]; then find ./data -type f -print0 | sort -z | xargs -0 -r sha256sum; fi' @{ day = $TargetDay })
  Read-HashLines $lines
}

function Get-TransferPlan($List, [string]$PrevDay, [switch]$CheckLinks) {
  $link = [Collections.Generic.List[string]]::new()
  $copy = [Collections.Generic.List[string]]::new()
  $prevList = if ($PrevDay) { Read-HashFile (Join-Path $Destination "$PrevDay\FILES.sha256") } else { $null }
  foreach ($path in $List.Files.Keys) {
    $hash = $List.Files[$path]
    $prevFile = if ($prevList) { Join-Path $Destination "$PrevDay\$path" } else { $null }
    # New-Item reads [ and ] as wildcards, so such names are transferred instead of linked
    $candidate = $prevList -and $prevList.Files[$path] -eq $hash -and $path -notmatch '[\[\]]'
    # a damaged older copy is not linked: the file is transferred again instead
    if ($candidate -and (-not $CheckLinks -or (Test-Hash $prevFile $hash))) { $link.Add($path) } else { $copy.Add($path) }
  }
  $newImages = @($List.Images.Keys | Where-Object { -not (Test-Path -LiteralPath (Join-Path $imagesDir $_)) })
  [pscustomobject]@{ Link = $link; Copy = $copy; NewImages = $newImages }
}

function Select-TargetDay([string[]]$BoxDays, [string[]]$Held) {
  $BoxDays = @($BoxDays)
  $Held = @($Held)
  if ($Day) {
    if ($Day -notin $BoxDays) { throw "the box has no backup for $Day" }
    if ($Day -in $Held) { return $null }
    return $Day
  }
  if (-not $BoxDays.Count) { throw "the box has no daily backups" }
  $newest = $BoxDays[-1]
  # only a day newer than everything held: an older gap would be pruned again and pulled every run
  if ($Held.Count -and $Held[-1] -ge $newest) { return $null }
  $newest
}

function Get-BoxDays {
  @(Invoke-Box 'find "$root/daily" -mindepth 1 -maxdepth 1 -type d -name "????-??-??" -printf "%f\n" | sort' |
    Where-Object { $_ -match $DayPattern })
}

function Set-PrivateAcl([string]$Path) {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls $Path /inheritance:r /grant:r "*${sid}:(OI)(CI)F" /q | Out-Null
}

function Invoke-WhatIfPull {
  $held = @(Get-HeldDays)
  $boxDays = @(Get-BoxDays)
  $target = Select-TargetDay $boxDays $held
  $days = $held
  if ($target) {
    $list = Get-BoxList $target
    $prev = @($held | Where-Object { $_ -lt $target }) | Select-Object -Last 1
    $plan = Get-TransferPlan $list $prev
    Write-Host "What if: pull $target from ${BoxHost}: $($list.Files.Count) files, $($plan.Link.Count) hardlinked from $(if ($prev) { $prev } else { 'nothing' }), $($plan.Copy.Count) transferred"
    Write-Host "What if: copy images: $(if ($plan.NewImages.Count) { $plan.NewImages -join ', ' } else { 'none' })"
    $days = @($held + $target)
  }
  else {
    Write-Host "What if: nothing to pull (newest on the box: $(if ($boxDays.Count) { $boxDays[-1] } else { 'none' }); held: $(if ($held.Count) { $held[-1] } else { 'none' }))"
  }
  $retention = if ($target) { Get-RetentionPlan @($days) $target @($list.Images.Keys) } else { Get-RetentionPlan @($days) }
  Write-Host "What if: keep $($retention.Keep.Count) days: $($retention.Keep -join ', ')"
  Write-Host "What if: prune $($retention.Prune.Count) days: $(if ($retention.Prune.Count) { $retention.Prune -join ', ' } else { 'none' })"
  Write-Host "What if: delete images: $(if ($retention.DropImages.Count) { $retention.DropImages -join ', ' } else { 'none' })"
  Write-Host "What if: write laptop.json on $BoxHost and a line to $logFile"
}

function Invoke-Pull {
  $started = Get-Date
  $partial = $null
  $newImageFiles = [Collections.Generic.List[string]]::new()
  if (-not (Test-Path -LiteralPath $Destination)) {
    New-Item -ItemType Directory -Path $Destination | Out-Null
    # it holds .env and db.dump
    Set-PrivateAcl $Destination
  }
  New-Item -ItemType Directory -Force -Path $imagesDir | Out-Null
  $lockStream = $null
  try {
    $lockStream = [IO.File]::Open((Join-Path $Destination ".pull.lock"), "OpenOrCreate", "ReadWrite", "None")
  }
  catch {
    Write-Error "another pull is running in $Destination"
    exit 1
  }
  try {
    Get-ChildItem -LiteralPath $Destination -Directory -Force | Where-Object Name -Match '^\.\d{4}-\d{2}-\d{2}\.partial$' |
      Remove-Item -Recurse -Force
    $held = @(Get-HeldDays)
    $target = Select-TargetDay (Get-BoxDays) $held
    $summary = "nothing new"
    if ($target) {
      $list = Get-BoxList $target
      $prev = @($held | Where-Object { $_ -lt $target }) | Select-Object -Last 1
      $plan = Get-TransferPlan $list $prev -CheckLinks
      $partial = Join-Path $Destination ".$target.partial"
      New-Item -ItemType Directory -Path $partial | Out-Null
      foreach ($sub in $DayDirs) { New-Item -ItemType Directory -Force -Path (Join-Path $partial $sub) | Out-Null }

      foreach ($path in $plan.Link) {
        $file = Join-Path $partial $path
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
        New-Item -ItemType HardLink -Path $file -Value (Join-Path $Destination "$prev\$path") | Out-Null
      }
      if ($plan.Copy.Count) {
        Write-Host "transferring $($plan.Copy.Count) files of $target"
        $remote = Get-BoxCommand 'cd "$root/daily/$day"
tr -d "\r" | tar --verbatim-files-from -cf - -T -' @{ day = $target }
        $plan.Copy | & $ssh @sshOptions $BoxHost $remote | & $tar -xf - -C $partial
      }
      foreach ($name in $plan.NewImages) {
        Write-Host "copying image $name"
        $tmp = Join-Path $imagesDir ".$name.partial"
        $newImageFiles.Add($tmp)
        & $scp -q @sshOptions "${BoxHost}:$($BoxRoot.TrimEnd('/'))/daily/$target/images/$name" $tmp
        if (-not (Test-Hash $tmp $list.Images[$name])) { throw "checksum mismatch for image $name" }
        Move-Item -LiteralPath $tmp -Destination (Join-Path $imagesDir $name)
        $newImageFiles.Remove($tmp) | Out-Null
      }

      $fileLines = foreach ($path in $list.Files.Keys) { "$($list.Files[$path])  $path" }
      [IO.File]::WriteAllText((Join-Path $partial "FILES.sha256"), (($fileLines -join "`n") + "`n"), $utf8)
      $problems = Get-DayProblems $partial $list $imagesDir
      if ($problems.Count) {
        throw "verification of ${target}: $($problems.Count) problem(s): $(@($problems | Select-Object -First 5) -join '; ')"
      }
      Rename-Item -LiteralPath $partial -NewName $target
      $partial = $null

      $copiedBytes = 0L
      foreach ($path in $plan.Copy) { $copiedBytes += (Get-Item -LiteralPath (Join-Path $Destination "$target\$path")).Length }
      $imageBytes = 0L
      foreach ($name in $plan.NewImages) { $imageBytes += (Get-Item -LiteralPath (Join-Path $imagesDir $name)).Length }
      $summary = "pulled $target from ${BoxHost}: $($list.Files.Count) files verified, $($plan.Link.Count) hardlinked to $(if ($prev) { $prev } else { 'nothing' }), $($plan.Copy.Count) transferred ($(Format-Size $copiedBytes)), $($plan.NewImages.Count) new images ($(Format-Size $imageBytes))"
    }
    $retention = Invoke-Retention
    $pruned = if ($retention.Prune.Count) { $retention.Prune -join ", " } else { "none" }
    $json = Write-BoxStatus $true
    $message = "ok $summary; pruned: $pruned; images deleted: $($retention.DropImages.Count); status $json; $([int]((Get-Date) - $started).TotalSeconds) s"
    Write-Log $message
    Write-Host $message
    exit 0
  }
  catch {
    $failure = $_.Exception.Message
    if ($partial -and (Test-Path -LiteralPath $partial)) { Remove-Item -LiteralPath $partial -Recurse -Force -ErrorAction Continue }
    foreach ($tmp in $newImageFiles) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    $statusNote = try { "status $(Write-BoxStatus $false)" } catch { "status not written: $($_.Exception.Message)" }
    $message = "FAILED $failure; $statusNote; $([int]((Get-Date) - $started).TotalSeconds) s"
    Write-Log $message
    [Console]::Error.WriteLine($message)
    exit 1
  }
  finally {
    if ($lockStream) { $lockStream.Dispose() }
  }
}

function Get-HeldList([string]$HeldDay) {
  $dir = Join-Path $Destination $HeldDay
  $files = Read-HashFile (Join-Path $dir "FILES.sha256")
  $manifest = Read-HashFile (Join-Path $dir "MANIFEST.sha256")
  if (-not $files -or -not $manifest) { throw "$dir is not a pulled day (FILES.sha256 or MANIFEST.sha256 missing)" }
  [pscustomobject]@{ Dir = $dir; List = [pscustomobject]@{ Files = $files.Files; Images = $manifest.Images } }
}

function Invoke-Verify {
  $held = Get-HeldList $Verify
  $problems = Get-DayProblems $held.Dir $held.List $imagesDir -HashImages
  if ($problems.Count) {
    $problems | ForEach-Object { [Console]::Error.WriteLine($_) }
    [Console]::Error.WriteLine("$Verify FAILED verification: $($problems.Count) problem(s)")
    exit 1
  }
  Write-Host "$Verify verified: $($held.List.Files.Count) files, $($held.List.Images.Count) images"
  exit 0
}

function Invoke-Assemble {
  $held = Get-HeldList $Assemble
  $target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($To)
  if ((Test-Path -LiteralPath $target) -and @(Get-ChildItem -LiteralPath $target -Force).Count) { throw "$target is not empty" }
  if ($WhatIfPreference) {
    Write-Host "What if: copy $($held.List.Files.Count) files of $Assemble and images $($held.List.Images.Keys -join ', ') to $target"
    return
  }
  foreach ($sub in $DayDirs) { New-Item -ItemType Directory -Force -Path (Join-Path $target $sub) | Out-Null }
  foreach ($path in @($held.List.Files.Keys) + "FILES.sha256") {
    $file = Join-Path $target $path
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
    Copy-Item -LiteralPath (Join-Path $held.Dir $path) -Destination $file
  }
  $targetImages = Join-Path $target "images"
  New-Item -ItemType Directory -Force -Path $targetImages | Out-Null
  foreach ($name in $held.List.Images.Keys) {
    Copy-Item -LiteralPath (Join-Path $imagesDir $name) -Destination (Join-Path $targetImages $name)
  }
  $problems = Get-DayProblems $target $held.List $targetImages -HashImages
  if ($problems.Count) { throw "assembled copy failed verification: $(@($problems | Select-Object -First 5) -join '; ')" }
  Write-Host "assembled $Assemble in $target ($($held.List.Files.Count) files, $($held.List.Images.Count) images, all verified)"
  Write-Host "restore: copy the folder to the box, then: bash restore.sh <folder>   (add --yes to replace the live data)"
}

switch ($PSCmdlet.ParameterSetName) {
  "Verify" { Invoke-Verify }
  "Assemble" { Invoke-Assemble }
  default { if ($WhatIfPreference) { Invoke-WhatIfPull } else { Invoke-Pull } }
}
