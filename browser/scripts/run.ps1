#requires -Version 7.0
[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$Python = 'C:\Z\py\.venv\Scripts\python.exe',
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$BrowserKitArgs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $repo 'src\python\browserkit.py'
if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    throw "Python interpreter not found: $Python"
}
if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) {
    throw "BrowserKit entry point not found: $entry"
}

& $Python -I -B $entry @BrowserKitArgs
exit $LASTEXITCODE
