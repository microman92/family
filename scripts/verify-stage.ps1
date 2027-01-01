# Run from the Family project with Docker Desktop active. Only local CLI targets are allowed.
param([switch]$PrepareOnly, [switch]$Release, [switch]$SkipBrowser)
$ErrorActionPreference = 'Stop'
$number = if ($Release) { '19' } else { '18' }
$stage = "test-results/stage-$number"
$dir = "$stage/supabase"
$cli = @('--yes','supabase@2.122.0')
New-Item -ItemType Directory -Force -Path "$dir/migrations" | Out-Null
$config = Get-Content -LiteralPath 'supabase/config.toml' -Raw
$config = $config.Replace('project_id = "family-space"',('project_id = "family-stage' + $number + '"'))
if ($config -notmatch ('(?m)^project_id = "family-stage' + $number + '"\s*$')) { throw 'Unexpected project_id' }
$config = $config.Replace('= 5432','= 5532').Replace('= 8083','= 8183').Replace('127.0.0.1:3000','127.0.0.1:3110')
[IO.File]::WriteAllText((Join-Path (Resolve-Path $dir) 'config.toml'),$config)
$files = Get-ChildItem supabase/migrations/*.sql | Sort-Object Name
if ($Release) {
  $old = $files | Where-Object { $_.Name -le '20261230180632_recurring_bills.sql' }
  if ($old.Count -ne 29) { throw 'Unexpected phase 11 migration set' }
  $old | Copy-Item -Destination "$dir/migrations"
} else {
  $files | Copy-Item -Destination "$dir/migrations"
}
# The CLI prints credentials on success. Do not save its output to build logs.
npx.cmd @cli start --workdir $stage -x studio,postgres-meta,edge-runtime,logflare,vector,imgproxy,supavisor --agent=no | Out-Null
if ($LASTEXITCODE) { throw 'Local stage did not start' }
if ($Release) {
  $versions = docker exec supabase_db_family-stage19 psql -XAt -U postgres -c 'select version from supabase_migrations.schema_migrations order by version'
  if ($LASTEXITCODE) { throw 'Cannot inspect stage migration versions' }
  if ($versions.Count -lt 29 -or (Compare-Object ($old | ForEach-Object {$_.BaseName.Split('_')[0]}) ($versions | Select-Object -First 29))) { throw 'Wrong baseline' }
  if ($versions.Count -eq $old.Count) {
    # Replay the upgrade against real postings in a transaction. Do not persist fixtures.
    $seed = (Get-Content scripts/benchmark-journal.sql -Raw).Split('set constraints all immediate;')[0]
    $upgrade = ($files | Select-Object -Skip $old.Count | ForEach-Object {Get-Content $_.FullName -Raw -Encoding utf8}) -join "`n"
    if ($upgrade -match '(?im)^\s*(commit|rollback|end transaction)\s*;') { throw 'Upgrade must stay transactional' }
    $check = @"
set constraints all immediate;
create temporary table snapshot as select id,account_id,transaction_id,amount_signed from public.ledger_postings;
$upgrade
do `$`$ begin
  if (select count(*) from snapshot)<>6000 or
    (select count(*) from public.ledger_postings)<>6000 or
    exists (select * from snapshot except select id,account_id,transaction_id,amount_signed from public.ledger_postings)
  then raise exception 'Journal changed during migration'; end if;
end `$`$;
rollback;
"@
    ($seed + $check) | docker exec -i supabase_db_family-stage19 psql -X -qAt -U postgres -v ON_ERROR_STOP=1 | Out-Null
    if ($LASTEXITCODE) { throw 'Stage upgrade drill failed' }
    Write-Output 'PASS: stage upgrade on 3000 transactions, all 6000 postings unchanged'
  } else { Write-Output 'Existing stage. No fresh upgrade drill this run.' }
  $files | Copy-Item -Destination "$dir/migrations"
}
npx.cmd @cli migration up --local --workdir $stage --agent=no
if ($LASTEXITCODE) { throw 'Local migration failed' }
if ($Release) {
  $versions = docker exec supabase_db_family-stage19 psql -XAt -U postgres -c 'select version from supabase_migrations.schema_migrations order by version'
  if ($LASTEXITCODE -or (Compare-Object ($files | ForEach-Object {$_.BaseName.Split('_')[0]}) $versions)) { throw 'Migration history differs from repository' }
}
if ($PrepareOnly) { return }
$values = npx.cmd @cli status --workdir $stage -o env --agent=no
if ($LASTEXITCODE) { throw 'Local status unavailable' }
$vars = @{ "FAMILY_STAGE$number" = '1' }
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
  Get-Content -Raw -LiteralPath scripts/benchmark-journal.sql | docker exec -i "supabase_db_family-stage$number" psql -X -qAt -U postgres -v ON_ERROR_STOP=1
  if ($LASTEXITCODE) { throw 'Journal benchmark failed' }
  if ($SkipBrowser) { return }
  node scripts/verify-responsive-browser.mjs --release
  if ($LASTEXITCODE) { throw 'Browser stage failed' }
} finally {
  foreach ($key in $old.Keys) { [Environment]::SetEnvironmentVariable($key,$old[$key],'Process') }
}
