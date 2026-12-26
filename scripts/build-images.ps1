param(
    [string]$Version = $(if ($env:XTHUB_VERSION) { $env:XTHUB_VERSION } else { '1.9' }),
    [string]$Platform = $(if ($env:XTHUB_IMAGE_PLATFORM) { $env:XTHUB_IMAGE_PLATFORM } else { 'linux/amd64' }),
    [string]$CacheVersion = $(if ($env:XTHUB_CACHE_VERSION) { $env:XTHUB_CACHE_VERSION } else { '1.8' }),
    [string]$Components = $(if ($env:XTHUB_BUILD_COMPONENTS) { $env:XTHUB_BUILD_COMPONENTS } else { 'server,web,scanner,inspector' }),
    [ValidateSet('auto', 'true', 'false')]
    [string]$UseCachedRuntime = $(if ($env:XTHUB_USE_CACHED_RUNTIME) { $env:XTHUB_USE_CACHED_RUNTIME } else { 'auto' })
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$componentSet = @($Components -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })

function Test-Image([string]$Name) {
    & docker image inspect $Name *> $null
    return $LASTEXITCODE -eq 0
}

function Invoke-DockerBuild([string[]]$Arguments) {
    & docker build @Arguments
    if ($LASTEXITCODE -ne 0) { throw "docker build failed with exit code $LASTEXITCODE" }
}

function Has-Component([string]$Name) { return $componentSet -contains $Name }

function Assert-UniqueFlywayMigrationVersions {
    $migrationDir = Join-Path $repoRoot 'server/skillhub-app/src/main/resources/db/migration'
    $versions = @(
        Get-ChildItem -LiteralPath $migrationDir -Filter 'V*__*.sql' -File |
            ForEach-Object {
                if ($_.Name -match '^V([^_]+)__.+\.sql$') { $Matches[1] }
            }
    )
    $duplicates = @($versions | Group-Object | Where-Object { $_.Count -gt 1 })
    if ($duplicates.Count -gt 0) {
        $details = $duplicates | ForEach-Object { "V$($_.Name) ($($_.Count) files)" }
        throw "Duplicate Flyway migration versions detected: $($details -join ', ')"
    }
}

function Get-EnvOrDefault([string]$Name, [string]$Default) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value)) { return $Default }
    return $value
}

function Build-ServerFromCache {
    $cacheImage = "xthub:$CacheVersion"
    if ($UseCachedRuntime -eq 'false' -or -not (Test-Image $cacheImage)) { return $false }
    Write-Host "Using cached Server runtime $cacheImage"
    Assert-UniqueFlywayMigrationVersions
    Push-Location (Join-Path $repoRoot 'server')
    try {
        & .\mvnw.cmd -B -ntp clean package -DskipTests
        if ($LASTEXITCODE -ne 0) { throw "Maven package failed with exit code $LASTEXITCODE" }
    } finally { Pop-Location }

    $dockerfile = Join-Path $env:TEMP "xthub-server-$Version-$([guid]::NewGuid().ToString('N')).Dockerfile"
    try {
        "FROM $cacheImage`nCOPY skillhub-app/target/skillhub-app-*.jar /app/app.jar`n" | Set-Content -LiteralPath $dockerfile -NoNewline
        Invoke-DockerBuild @('--pull=false', '--platform', $Platform, '-t', "xthub:$Version", '-f', $dockerfile, (Join-Path $repoRoot 'server'))
    } finally { Remove-Item -LiteralPath $dockerfile -Force -ErrorAction SilentlyContinue }
    return $true
}

function Build-WebFromCache {
    $cacheImage = "xthub-web:$CacheVersion"
    if ($UseCachedRuntime -eq 'false' -or -not (Test-Image $cacheImage)) { return $false }
    Write-Host "Using cached Web runtime $cacheImage"
    Push-Location (Join-Path $repoRoot 'web')
    try {
        & pnpm run build
        if ($LASTEXITCODE -ne 0) { throw "Web build failed with exit code $LASTEXITCODE" }
    } finally { Pop-Location }

    $dockerfile = Join-Path $env:TEMP "xthub-web-$Version-$([guid]::NewGuid().ToString('N')).Dockerfile"
    try {
        "FROM $cacheImage`nCOPY web/dist/ /usr/share/nginx/html/`n" | Set-Content -LiteralPath $dockerfile -NoNewline
        Invoke-DockerBuild @('--pull=false', '--platform', $Platform, '-t', "xthub-web:$Version", '-f', $dockerfile, $repoRoot)
    } finally { Remove-Item -LiteralPath $dockerfile -Force -ErrorAction SilentlyContinue }
    return $true
}

if (Has-Component 'server') {
    if (-not (Build-ServerFromCache)) {
        Invoke-DockerBuild @('--pull=false', '--platform', $Platform,
            '--build-arg', "SERVER_BUILD_BASE=$(Get-EnvOrDefault 'SERVER_BUILD_BASE' 'eclipse-temurin:21-jdk-alpine')",
            '--build-arg', "SERVER_RUNTIME_BASE=$(Get-EnvOrDefault 'SERVER_RUNTIME_BASE' 'eclipse-temurin:21-jre-noble')",
            '-t', "xthub:$Version", '-f', (Join-Path $repoRoot 'server/Dockerfile'), (Join-Path $repoRoot 'server'))
    }
}

if (Has-Component 'web') {
    if (-not (Build-WebFromCache)) {
        Invoke-DockerBuild @('--pull=false', '--platform', $Platform,
            '--build-arg', "WEB_BUN_BASE=$(Get-EnvOrDefault 'WEB_BUN_BASE' 'oven/bun:1.3.13-alpine')",
            '--build-arg', "WEB_BUILD_BASE=$(Get-EnvOrDefault 'WEB_BUILD_BASE' 'node:22-alpine')",
            '--build-arg', "WEB_RUNTIME_BASE=$(Get-EnvOrDefault 'WEB_RUNTIME_BASE' 'nginx:alpine')",
            '-t', "xthub-web:$Version", '-f', (Join-Path $repoRoot 'web/Dockerfile'), $repoRoot)
    }
}

if (Has-Component 'scanner') {
    Invoke-DockerBuild @('--pull=false', '--platform', $Platform, '-t', "xthub-scanner:$Version", (Join-Path $repoRoot 'scanner'))
}

if (Has-Component 'inspector') {
    Invoke-DockerBuild @('--pull=false', '--platform', $Platform, '-t', "xthub-inspector:$Version", (Join-Path $repoRoot 'inspector'))
}
