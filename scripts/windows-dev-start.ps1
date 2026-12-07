[CmdletBinding()]
param(
    [switch]$Build,
    [switch]$WithTts,
    [switch]$WithWorker,
    [switch]$WithAvatar
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$ComposeFile = Join-Path $RepoRoot "infra\docker-compose.yml"
$EnvFile = Join-Path $RepoRoot "infra\.env"

function Test-CommandAvailable {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

Set-Location $RepoRoot

if (-not (Test-CommandAvailable "docker")) {
    throw "Docker was not found. Install/start Docker Desktop first."
}

if (-not (Test-Path $EnvFile)) {
    Write-Warning "Missing infra\.env. Create it with: Copy-Item infra\.env.example infra\.env"
}

if ($WithAvatar) {
    $WithTts = $true
    $WithWorker = $true
}

if ($WithWorker) {
    $WithTts = $true
}

$services = New-Object System.Collections.Generic.List[string]
foreach ($service in @("postgres", "redis", "api", "frontend")) {
    $services.Add($service) | Out-Null
}
if ($WithTts) {
    $services.Add("tts_service") | Out-Null
}
if ($WithWorker) {
    $services.Add("worker") | Out-Null
}
if ($WithAvatar) {
    $services.Add("worker-avatar") | Out-Null
}

$venvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
$python = if (Test-Path -LiteralPath $venvPython) { $venvPython } else {
    (Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}
foreach ($service in $services) {
    if ($Build -and $service -in @("api", "tts_service", "worker", "worker-avatar")) {
        & $python -m tools.setup_assistant service build $service --repository "$RepoRoot" --confirm
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
}
foreach ($service in $services) {
    $argsForService = @("start", $service, "--repository", "$RepoRoot", "--confirm")
    if ($service -eq "worker-avatar") { $argsForService += "--allow-avatar-queue-risk" }
    & $python -m tools.setup_assistant service @argsForService
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host ""
Write-Host "Configured service URLs (check readiness in Setup Assistant):"
Write-Host "- Frontend:      http://localhost:3000"
Write-Host "- API:           http://localhost:8000"
Write-Host "- API readiness: http://localhost:8000/api/v1/ready/"
if ($WithTts) {
    Write-Host "- TTS:           http://localhost:8001"
}
Write-Host ""
Write-Host "Use Setup Assistant > Service Control to refresh status and view logs."
exit 0
