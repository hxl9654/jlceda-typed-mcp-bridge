[CmdletBinding()]
param(
    [string]$ConfigPath = (Join-Path (Split-Path -Parent $PSScriptRoot) "config.local.json")
)
$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $repoRoot "packages\mcp-server\dist\server.js"
if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) {
    throw "Server build output not found at $entry. Run 'pnpm -r build' first."
}
if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    throw "Config file not found at $ConfigPath."
}
$resolvedConfig = (Resolve-Path -LiteralPath $ConfigPath).Path
Push-Location -LiteralPath $repoRoot
try {
    node $entry --config $resolvedConfig --transport http
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
