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
$runner = Join-Path $PSScriptRoot 'run_tests.py'
if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
    throw "Test runner not found: $runner"
}

& $Python -I -B $runner --pattern $Pattern
exit $LASTEXITCODE
