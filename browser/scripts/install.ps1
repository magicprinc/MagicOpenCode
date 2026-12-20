#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$Python = 'C:\Z\py\.venv\Scripts\python.exe',
    [string]$SkillsRoot = (Join-Path $HOME '.agents\skills'),
    [switch]$CheckOnly,
    [switch]$SkipDependencies,
    [switch]$SkipSkills
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$requirements = Join-Path $repo 'requirements.txt'
if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    throw "Python interpreter not found: $Python"
}
$uv = Get-Command uv -ErrorAction Stop
$installDir = if ($env:BROWSERKIT_INSTALL_DIR) { $env:BROWSERKIT_INSTALL_DIR } else { 'C:\Z\browser' }
$camoucat = Join-Path $installDir 'engines\camoucat-browser\camoucat.exe'
if (-not (Test-Path -LiteralPath $camoucat -PathType Leaf)) {
    throw "Camoucat binary not found: $camoucat. Set BROWSERKIT_INSTALL_DIR or restore engines\camoucat-browser first."
}

if (-not $CheckOnly -and -not $SkipDependencies) {
    & $uv.Source pip install --python $Python -r $requirements
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

& $uv.Source pip check --offline --python $Python
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $Python -I -B -c "import patchright, camoucat, playwright, selectolax; print('BrowserKit imports OK')"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($CheckOnly) {
    Write-Host "Environment OK (check-only); skills not modified."
    exit 0
}

if (-not $SkipSkills) {
    $source = Join-Path $repo 'skills\browser-surfaces'
    $destination = Join-Path $SkillsRoot 'browser-surfaces'
    if (-not (Test-Path -LiteralPath (Join-Path $source 'SKILL.md') -PathType Leaf)) {
        throw "Skill source not found: $source"
    }
    New-Item -ItemType Directory -Force -Path $destination | Out-Null
    Copy-Item -Path (Join-Path $source '*') -Destination $destination -Recurse -Force
    $repoPosix = $repo.Replace('\', '/')
    $installedSkill = Join-Path $destination 'SKILL.md'
    $text = [System.IO.File]::ReadAllText($installedSkill)
    $text = $text.Replace('C:/opt/node/MagicOpenCode/browser', $repoPosix)
    [System.IO.File]::WriteAllText($installedSkill, $text, [System.Text.UTF8Encoding]::new($false))
    Write-Host "Installed browser-surfaces skill to $destination"
}

Write-Host 'BrowserKit environment is ready.'
