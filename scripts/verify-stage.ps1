# Run from the Family project with Docker Desktop active. Only local CLI targets are allowed.
param([switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$stage = 'test-results/stage-18'
$dir = "$stage/supabase"
$cli = @('--yes','supabase@2.122.0')
New-Item -ItemType Directory -Force -Path "$dir/migrations" | Out-Null
$config = Get-Content -LiteralPath 'supabase/config.toml' -Raw
$config = $config.Replace('project_id = "family-space"','project_id = "family-stage18"')
if ($config -notmatch '(?m)^project_id = "family-stage18"\s*$') { throw 'Unexpected project_id' }
$config = $config.Replace('= 5432','= 5532').Replace('= 8083','= 8183').Replace('127.0.0.1:3000','127.0.0.1:3110')
[IO.File]::WriteAllText((Join-Path (Resolve-Path $dir) 'config.toml'),$config)
Copy-Item -Path supabase/migrations/*.sql -Destination "$dir/migrations"
# The CLI prints credentials on success. Do not save its output to build logs.
npx.cmd @cli start --workdir $stage -x studio,postgres-meta,edge-runtime,logflare,vector,imgproxy,supavisor --agent=no | Out-Null
if ($LASTEXITCODE) { throw 'Local stage did not start' }
npx.cmd @cli migration up --local --workdir $stage --agent=no
if ($LASTEXITCODE) { throw 'Local migration failed' }
if ($PrepareOnly) { return }
$values = npx.cmd @cli status --workdir $stage -o env --agent=no
if ($LASTEXITCODE) { throw 'Local status unavailable' }
$vars = @{ FAMILY_STAGE18 = '1' }
foreach ($line in $values) {
  if ($line -match '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|MAILPIT_URL|INBUCKET_URL)="([^"]+)"') {
    $vars[$Matches[1]] = $Matches[2]
  }
}
if ($vars.API_URL -ne 'http://127.0.0.1:55321' -or !$vars.ANON_KEY -or !$vars.SERVICE_ROLE_KEY) {
  throw 'Expected separate local API and keys'
}
$old = @{}
try {
  foreach ($key in $vars.Keys) {
    $old[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
    [Environment]::SetEnvironmentVariable($key,$vars[$key],'Process')
  }
  foreach ($step in 'local-db','restore','local-storage','local-auth') {
    node "scripts/verify-$step.mjs"
    if ($LASTEXITCODE) { throw "Failed stage step $step" }
  }
  Get-Content -Raw -LiteralPath scripts/benchmark-journal.sql | docker exec -i supabase_db_family-stage18 psql -X -qAt -U postgres -v ON_ERROR_STOP=1
  if ($LASTEXITCODE) { throw 'Journal benchmark failed' }
  node scripts/verify-responsive-browser.mjs --release
  if ($LASTEXITCODE) { throw 'Browser stage failed' }
} finally {
  foreach ($key in $old.Keys) { [Environment]::SetEnvironmentVariable($key,$old[$key],'Process') }
}
