[CmdletBinding()]
param(
    [switch]$RemoveVolumes,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")

if ($RemoveVolumes -or $Force) {
    throw "This shortcut only stops services and preserves volumes. Use a separately reviewed data-maintenance procedure."
}

$venvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
$python = if (Test-Path -LiteralPath $venvPython) { $venvPython } else {
    (Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}
Push-Location $RepoRoot
try {
    foreach ($service in @("frontend", "worker-avatar", "worker", "tts_service", "api", "libretranslate", "minio", "redis", "postgres")) {
        & $python -m tools.setup_assistant service stop $service --repository "$RepoRoot" --confirm
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
} finally {
    Pop-Location
}
exit 0
