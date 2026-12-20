#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$Python = 'C:\Z\py\.venv\Scripts\python.exe',
    [string]$Pattern = 'test_*.py'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    throw "Python interpreter not found: $Python"
}

Push-Location -LiteralPath $repo
try {
    & $Python -I -B -m unittest discover -s tests -p $Pattern -v
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
