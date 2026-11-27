$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$configPath = Join-Path $projectRoot '.env.docker'

if (Test-Path -LiteralPath $configPath) {
    throw 'A private .env.docker already exists. This installer only creates a fresh installation and will not reuse or overwrite it.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker is not installed. Install Docker Desktop, start it, then run this installer again.'
}
docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop, then run this installer again.' }
docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose v2 is required.' }

Push-Location $projectRoot
try {
    docker run --rm -it --mount "type=bind,source=$projectRoot,target=/workspace" -w /workspace node:24-bookworm-slim node scripts/setup-production.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Initial setup was cancelled or failed.' }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $acl = Get-Acl -LiteralPath $configPath
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($entry in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($entry) }
    $userAccess = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'Allow')
    [void]$acl.AddAccessRule($userAccess)
    Set-Acl -LiteralPath $configPath -AclObject $acl

    docker compose -f docker-compose.fresh.yml --env-file .env.docker --profile bootstrap run --rm --build assets-tls-init
    if ($LASTEXITCODE -ne 0) { throw 'Local HTTPS certificate setup failed.' }

    docker compose -f docker-compose.fresh.yml --env-file .env.docker up -d --build --wait --wait-timeout 300
    if ($LASTEXITCODE -ne 0) { throw 'Docker could not start the application. Check: docker compose -f docker-compose.fresh.yml --env-file .env.docker logs' }

    Write-Host 'Fresh installation is ready. Open the Local URL shown above; administrator credentials are stored in .env.docker.'
    Write-Host 'The local HTTPS certificate is self-signed, so your browser will show a certificate warning.'
} finally {
    Pop-Location
}
