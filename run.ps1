param([switch]$Loop, [switch]$Verify, [switch]$Show, [string]$Python)

$ErrorActionPreference = 'Stop'
$node = Get-Command node
if ($Verify) {
    & $node.Source (Join-Path $PSScriptRoot 'verify.mjs')
    exit $LASTEXITCODE
}
if (-not $Python) {
    $bundled = Join-Path (Split-Path (Split-Path $node.Source)) '../python/python.exe'
    $Python = if (Test-Path -LiteralPath $bundled) { $bundled } else { 'python' }
}
$env:JOB_WATCH_PYTHON = $Python
$deps = Join-Path $PSScriptRoot '.deps'
if (Test-Path -LiteralPath $deps) {
    $env:PYTHONPATH = if ($env:PYTHONPATH) { "$deps;$env:PYTHONPATH" } else { $deps }
}
$env:PYTHONDONTWRITEBYTECODE = '1'
$monitor = Join-Path $PSScriptRoot 'monitor.mjs'
if ($Show) {
    & $node.Source $monitor '--show'
} elseif ($Loop) {
    & $node.Source $monitor '--loop'
} else {
    & $node.Source $monitor
}
exit $LASTEXITCODE
