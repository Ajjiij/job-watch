param([string]$OutputPath, [string]$PlaywrightDriver)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
if (-not $OutputPath) { $OutputPath = Join-Path $project '上海AI产品岗位雷达.exe' }
if (-not $PlaywrightDriver) { $PlaywrightDriver = Join-Path $project '.deps/playwright/driver' }
$PlaywrightDriver = (Resolve-Path -LiteralPath $PlaywrightDriver).Path
$OutputPath = [System.IO.Path]::GetFullPath($OutputPath)
$stateFile = Get-Item -LiteralPath (Join-Path $project 'state.json')
$state = Get-Content -LiteralPath $stateFile.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
$sourceLists = [ordered]@{}
foreach ($source in $state.lists.PSObject.Properties) {
    $matches = @($source.Value.matches | Where-Object { $_.title -and $_.url } | ForEach-Object { @{ Title = $_.title; Url = $_.url } })
    $sourceLists[$source.Name] = @{ matches = $matches; seen = @($matches | ForEach-Object { $_.Url }) }
}
$jobs = @($sourceLists.Values | ForEach-Object { $_.matches })
if (-not $jobs.Count) { throw 'Run job-watch/run.ps1 to capture a job snapshot before building.' }
$runtime = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$compiler = Join-Path $runtime 'csc.exe'
$references = @('System.Web.Extensions.dll', 'System.Xaml.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'WPF/WindowsBase.dll', 'WPF/PresentationCore.dll', 'WPF/PresentationFramework.dll')
$compilerArgs = @('/nologo', '/target:winexe', '/optimize+', '/codepage:65001', "/out:$OutputPath")
foreach ($reference in $references) { $compilerArgs += "/reference:$(Join-Path $runtime $reference)" }
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('job-watch-' + [Guid]::NewGuid())
$stage = Join-Path $tempRoot 'engine'
$snapshotPath = Join-Path $tempRoot 'snapshot.json'
$seedPath = Join-Path $tempRoot 'seed.json'
$archive = Join-Path $tempRoot 'engine.zip'
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {
    $stamp = $stateFile.LastWriteTimeUtc.ToString('o', [System.Globalization.CultureInfo]::InvariantCulture)
    $payload = @{ Timestamp = $stamp; Jobs = $jobs } | ConvertTo-Json -Depth 4 -Compress
    [System.IO.File]::WriteAllText($snapshotPath, $payload, [System.Text.UTF8Encoding]::new($false))
    $seed = @{ lists = $sourceLists; details = @{}; alerts = @() } | ConvertTo-Json -Depth 6 -Compress
    [System.IO.File]::WriteAllText($seedPath, $seed, [System.Text.UTF8Encoding]::new($false))
    Copy-Item -LiteralPath (Join-Path $PlaywrightDriver 'node.exe'), (Join-Path $project 'monitor.mjs'), (Join-Path $PSScriptRoot 'refresh.mjs') -Destination $stage
    Copy-Item -LiteralPath (Join-Path $PlaywrightDriver 'LICENSE') -Destination (Join-Path $stage 'NODE-LICENSE.txt')
    Copy-Item -LiteralPath (Join-Path $PlaywrightDriver 'package') -Destination (Join-Path $stage 'playwright') -Recurse
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $archive, [System.IO.Compression.CompressionLevel]::Fastest, $false)
    $windowPath = Join-Path $PSScriptRoot 'Window.xaml'
    $compilerArgs += @("/resource:$windowPath,Window.xaml", "/resource:$snapshotPath,Snapshot.json", "/resource:$seedPath,SeedState.json", "/resource:$archive,Engine.zip", (Join-Path $PSScriptRoot 'Program.cs'), (Join-Path $PSScriptRoot 'DesktopMonitor.cs'))
    & $compiler @compilerArgs
    if ($LASTEXITCODE -ne 0) { throw "Windows executable build failed ($LASTEXITCODE)." }
    Write-Output $OutputPath
} finally {
    $resolved = (Resolve-Path -LiteralPath $tempRoot -ErrorAction SilentlyContinue).Path
    if ($resolved -eq $tempRoot -and (Split-Path $resolved -Parent) -eq [System.IO.Path]::GetTempPath().TrimEnd('\')) {
        Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
}
