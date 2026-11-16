<#
.SYNOPSIS
  Tells whether a branch's work already landed in one or more target branches,
  however it got there: merge / fast-forward, rebase or cherry-pick, squash merge,
  or the same content committed some other way.

.EXAMPLE
  pwsh -File landed.ps1 -Repo C:\src\my-repo -Branch feature/x -Targets main,origin/main,orchestrator-branch

  Exit code 0 = landed in at least one target, 1 = not landed (or only partly), 2 = usage error.
#>
param(
    [Parameter(Mandatory)] [string]   $Repo,
    [Parameter(Mandatory)] [string]   $Branch,
    [Parameter(Mandatory)] [string[]] $Targets
)

$ErrorActionPreference = 'Stop'
function git { & git.exe -C $Repo @args 2>$null }

$tip = git rev-parse --verify --quiet "$Branch^{commit}"
if (-not $tip) { Write-Output "Branch '$Branch' not found in $Repo"; exit 2 }

$anyLanded = $false
foreach ($t in ($Targets | ForEach-Object { $_ -split ',' } | Where-Object { $_ } | Select-Object -Unique)) {
    $target = git rev-parse --verify --quiet "$t^{commit}"
    if (-not $target) { Write-Output "[$t] skipped: ref not found"; continue }

    $mb = git merge-base $target $tip
    $verdict = $null

    # 1. Merge commit or fast-forward: the branch tip is reachable from the target.
    git merge-base --is-ancestor $tip $target
    if ($LASTEXITCODE -eq 0) {
        $verdict = if ($mb -eq $tip -and (git rev-list --count "$mb..$target") -eq '0') { 'same commit' } else { 'merged (branch tip is in target history)' }
    }

    # 2. Rebase / cherry-pick: every branch commit has a patch-equivalent commit in the target.
    if (-not $verdict) {
        $cherry = @(git cherry $target $tip)
        if ($cherry.Count -gt 0 -and -not ($cherry | Where-Object { $_ -like '+*' })) {
            $verdict = "rebased/cherry-picked ($($cherry.Count) commits all found in target)"
        }
    }

    # 3. Squash merge: the branch's net change, as one commit, is patch-equivalent to a target commit.
    if (-not $verdict) {
        $squash = git commit-tree "$tip^{tree}" -p $mb -m 'landed-check squash probe'
        if ($squash -and ((git cherry $target $squash) -like '-*')) {
            $verdict = 'squash-merged (a target commit carries the whole branch diff)'
        }
    }

    # 4. Content already there: merging the branch into the target would change nothing
    #    (catches squashes that were later touched up, conflict-resolved squashes, manual copies).
    if (-not $verdict) {
        $mt = @(git merge-tree --write-tree --no-messages $target $tip)
        if ($LASTEXITCODE -eq 0 -and $mt[0] -eq (git rev-parse "$target^{tree}")) {
            $verdict = 'content already in target (merging the branch would be a no-op)'
        }
    }

    # 5. Per-file comparison, for the report when nothing above matched.
    $files = @(git diff --name-only $mb $tip)
    if (-not $verdict -and $files.Count -eq 0) { $verdict = 'no changes of its own vs target' }

    if ($verdict) {
        $anyLanded = $true
        Write-Output "[$t] LANDED: $verdict"
        continue
    }

    $differ = foreach ($f in $files) {
        $a = git rev-parse --verify --quiet "${tip}:$f"
        $b = git rev-parse --verify --quiet "${target}:$f"
        if ($a -ne $b) { $f }
    }
    $differ = @($differ)
    $same = $files.Count - $differ.Count
    $ahead = git rev-list --count "$mb..$tip"
    Write-Output "[$t] NOT LANDED: $ahead commit(s) on branch; $same of $($files.Count) changed file(s) already identical in target"
    foreach ($f in $differ) { Write-Output "    differs: $f" }
}

exit ([int](-not $anyLanded))
