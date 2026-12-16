<#
.SYNOPSIS
  Removes a session's worktree (and optionally its branch) once the session that
  lives in it has exited. On Windows a running process keeps its working folder
  locked, so a session cannot delete its own worktree; and the Claude desktop app,
  when it archives a session, keeps clean worktrees in a reuse pool instead of
  deleting them. This helper runs outside the session and finishes the job.

.DESCRIPTION
  Three modes:
    (default)  Launcher. Finds the Claude Code session process this shell runs under,
               starts a detached copy of this script (via WMI, so it is not part of the
               session's process tree and survives archiving) and returns at once.
    -WaitPid   Worker. Waits for that process to exit, then removes.
    -Now       Removes right away. For a parent session removing an archived child's
               worktree.

  Safety: never touches the main checkout; skips a worktree that a new session has
  already taken (checked out on a branch other than -Branch); skips a dirty worktree
  unless -Force; deletes -Branch only if no worktree has it checked out. If the session
  is still running after -TimeoutMinutes (e.g. archiving was refused), removes nothing.

.EXAMPLE
  pwsh -NoProfile -File remove-after-exit.ps1 -Worktree C:\src\repo\.claude\worktrees\x-1a2b3c -Branch cc/x-1a2b3c
#>
param(
    [Parameter(Mandatory)] [string] $Worktree,
    [string] $Branch,
    [string] $Repo,
    [int]    $WaitPid,
    [switch] $Now,
    [switch] $Force,
    [int]    $TimeoutMinutes = 60,
    [string] $Log
)

$ErrorActionPreference = 'Continue'
$Worktree = [IO.Path]::GetFullPath($Worktree).TrimEnd('\', '/')
if (-not $Repo) {
    $common = & git.exe -C $Worktree rev-parse --path-format=absolute --git-common-dir 2>$null
    if ($common) { $Repo = Split-Path ([IO.Path]::GetFullPath($common)) -Parent }
}
if (-not $Repo) { Write-Output "Cannot find the main checkout for $Worktree; pass -Repo."; exit 2 }
$Repo = [IO.Path]::GetFullPath($Repo).TrimEnd('\', '/')
if ($Repo -eq $Worktree) { Write-Output "Refusing: $Worktree is the main checkout."; exit 2 }
if (-not $Log) {
    $dir = Join-Path ([IO.Path]::GetTempPath()) 'skillbelle-cleanup'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $Log = Join-Path $dir ((Split-Path $Worktree -Leaf) + '.log')
}

# ---------- Launcher ----------
if (-not $WaitPid -and -not $Now) {
    $p = $PID; $session = $null
    while ($p -and -not $session) {
        $x = Get-CimInstance Win32_Process -Filter "ProcessId=$p"
        if (-not $x) { break }
        if ($x.ProcessId -ne $PID -and $x.Name -match '^(claude|node)(\.exe)?$' -and $x.CommandLine -match 'claude' -and $x.CommandLine -notmatch 'cleanup\.mjs') { $session = $x.ProcessId }
        $p = $x.ParentProcessId
    }
    if (-not $session) { Write-Output 'Could not find the Claude Code session process above this shell; nothing scheduled.'; exit 1 }

    $shell = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
    if (-not $shell) { $shell = (Get-Command powershell).Source }
    $q = { param($s) '"' + ($s -replace '"', '\"') + '"' }
    $cmd = "$(& $q $shell) -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File $(& $q $PSCommandPath) " +
           "-Worktree $(& $q $Worktree) -Repo $(& $q $Repo) -WaitPid $session -TimeoutMinutes $TimeoutMinutes -Log $(& $q $Log)"
    if ($Branch) { $cmd += " -Branch $(& $q $Branch)" }
    if ($Force)  { $cmd += ' -Force' }
    # Start its console hidden (SW_HIDE); -WindowStyle Hidden alone hides it only after it
    # has flashed on screen. The git.exe calls inside the helper share that hidden console.
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = $cmd; CurrentDirectory = $Repo; ProcessStartupInformation = $startup }
    if ($r.ReturnValue -ne 0) { Write-Output "Could not start the helper (Win32_Process.Create returned $($r.ReturnValue))."; exit 1 }
    Write-Output "Scheduled: helper pid $($r.ProcessId) removes $Worktree$(if ($Branch) { " and branch $Branch" }) after session process $session exits. Log: $Log"
    exit 0
}

# ---------- Worker ----------
function Say($m) { Add-Content -Path $Log -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), $m) }
function git { & git.exe -C $Repo @args 2>&1 }
Say "start: worktree=$Worktree repo=$Repo branch=$Branch waitPid=$WaitPid force=$Force"

if ($WaitPid) {
    $proc = Get-Process -Id $WaitPid -ErrorAction SilentlyContinue
    if ($proc -and -not $proc.WaitForExit($TimeoutMinutes * 60000)) {
        Say "session process $WaitPid still running after $TimeoutMinutes min (archive refused?); nothing removed"
        exit 1
    }
    Say "session process $WaitPid exited"
    Start-Sleep -Seconds 10   # let the app finish its own archive handling first
}

function Get-Worktree {
    $cur = $null
    foreach ($l in (git worktree list --porcelain)) {
        if ($l -like 'worktree *') { $cur = @{ path = [IO.Path]::GetFullPath($l.Substring(9)).TrimEnd('\', '/') } }
        elseif ($cur -and $l -like 'branch *') { $cur.branch = $l.Substring(7) -replace '^refs/heads/', '' }
        elseif ($cur -and $l -eq 'detached') { $cur.detached = $true }
        elseif (-not $l -and $cur) { if ($cur.path -eq $Worktree) { return $cur }; $cur = $null }
    }
    if ($cur -and $cur.path -eq $Worktree) { return $cur }
}

function Stop-Leftovers {
    $all = Get-CimInstance Win32_Process
    # Never this helper itself, nor its own launcher chain (e.g. a pwsh.exe shim around dotnet).
    $self = @{}; $p = $PID
    while ($p -and -not $self[$p]) { $self[$p] = $true; $p = ($all | Where-Object ProcessId -eq $p).ParentProcessId }
    $all | Where-Object {
        -not $self[$_.ProcessId] -and $_.CommandLine -notlike '*remove-after-exit.ps1*' -and
        ("$($_.CommandLine)|$($_.ExecutablePath)" -like "*$Worktree*")
    } | ForEach-Object {
        Say "killing leftover $($_.ProcessId) $($_.Name)"
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

$wt = Get-Worktree
if ($wt) {
    if ($wt.branch -and $wt.branch -ne $Branch) {
        Say "skip: worktree is now on branch '$($wt.branch)' (taken by another session)"; $wt = $null
    } elseif (-not $Force -and (& git.exe -C $Worktree status --porcelain 2>$null)) {
        Say "skip: worktree has uncommitted changes and -Force was not given; branch kept too"; $wt = $null; $Branch = $null
    }
}
if ($wt) {
    for ($i = 1; $i -le 12 -and (Test-Path $Worktree); $i++) {
        Stop-Leftovers
        $out = git worktree remove --force --force $Worktree
        if (Test-Path $Worktree) {
            Say "try ${i}: git worktree remove failed: $out"
            Remove-Item -LiteralPath $Worktree -Recurse -Force -ErrorAction SilentlyContinue
        }
        if (Test-Path $Worktree) { Start-Sleep -Seconds 5 }
    }
    if (Test-Path $Worktree) { Say "FAILED: $Worktree still on disk after 12 tries" } else { Say "removed $Worktree" }
} elseif (-not (Test-Path $Worktree)) {
    Say "worktree already gone"
}
git worktree prune | Out-Null

if ($Branch -and (git rev-parse --verify --quiet "refs/heads/$Branch")) {
    $inUse = (git worktree list --porcelain) -contains "branch refs/heads/$Branch"
    if ($inUse) { Say "kept branch ${Branch}: still checked out in a worktree" }
    else { $out = git branch -D $Branch; Say "branch: $out" }
}
Say 'done'
