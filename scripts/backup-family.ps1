# Run in PowerShell 7 on the operator's Windows account, from the Family repository.
# No SQL files on disk. A separate Auth and Storage recovery plan is still required.
[CmdletBinding()]
param([switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Windows DPAPI is required' }
if ((Get-Content -Raw -LiteralPath 'supabase/.temp/project-ref').Trim() -ne 'lhxtbagnjdpcutheague') { throw 'Unexpected linked project' }
$folder = Join-Path $env:LOCALAPPDATA 'FamilySpace/Backups'
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
function Test-FamilyCopy([byte[]] $archive) {
  $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($archive, $null, $scope)
  try {
    $text = [Text.Encoding]::UTF8.GetString($plain)
    foreach ($table in 'public.families','public.family_members','public.ledger_postings','private.notifications') {
      if (!$text.Replace('"','').Contains("COPY $table ")) { throw "Missing table $table" }
    }
    if (!$text.Contains('PostgreSQL database dump complete')) { throw 'Incomplete logical backup' }
  } finally { [Array]::Clear($plain,0,$plain.Length) }
}
if ($VerifyOnly) {
  $latest = Get-ChildItem -LiteralPath $folder -Filter 'family-*.dpapi' -File | Sort-Object Name -Descending | Select-Object -First 1
  if (!$latest) {throw 'Missing backup'}
  Test-FamilyCopy ([IO.File]::ReadAllBytes($latest.FullName))
  Write-Output "Verified $($latest.Name)"
  return
}
$rows = & npx.cmd --yes supabase@2.122.0 db dump --linked --data-only --use-copy --schema public,private --agent=no 2>$null
if ($LASTEXITCODE -or !$rows) { throw 'Dump failed. Check Docker, Supabase CLI session and project access.' }
$payload = [Text.Encoding]::UTF8.GetBytes(($rows -join "`n") + "`n")
$rows = $null
try {
  $encrypted = [System.Security.Cryptography.ProtectedData]::Protect($payload,$null,$scope)
} finally { [Array]::Clear($payload,0,$payload.Length) }
Test-FamilyCopy $encrypted
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$path = Join-Path $folder ("family-" + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff') + '.dpapi')
$stream = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
try { $stream.Write($encrypted,0,$encrypted.Length) } finally { $stream.Dispose() }
Test-FamilyCopy ([IO.File]::ReadAllBytes($path))
Write-Output "Verified encrypted public/private data snapshot $path"
