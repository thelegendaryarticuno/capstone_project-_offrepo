<#
.SYNOPSIS
  Runs one test level in Docker. Jenkins and developers use the same script.
    1  ML service     pytest against the real models
    2  Backend        node:test API tests, next to a live ML container
    3  Frontend       Selenium + API tests against a throwaway copy of the whole stack
  Level 3's signed-in tests run when SPRPA_TEST_EMAIL and SPRPA_TEST_PASSWORD are set.
  Reports land in reports\ (JUnit XML, plus screenshots for level 3).
.EXAMPLE
  .\scripts\test.ps1 -Level 1
  1..3 | ForEach-Object { .\scripts\test.ps1 -Level $_ }
#>
param(
  [Parameter(Mandatory)][ValidateSet(1, 2, 3)][int]$Level,
  [string]$Tag = "local",
  [string]$EnvFile,
  [string]$SaFile
)
$ErrorActionPreference = "Continue"   # docker writes progress to stderr; exit codes are checked explicitly
$Root = (Resolve-Path "$PSScriptRoot\..").Path
if (-not $EnvFile) { $EnvFile = "$Root\application\.env" }
if (-not $SaFile) { $SaFile = "$Root\application\secrets\sprpa-87334-firebase-adminsdk-fbsvc-71f06c7a4a.json" }
$Reports = "$Root\reports"
$Net = "sprpa-test-net"
$Label = "sprpa.test=1"
$Key = "pipeline-test-key"
$Browser = "selenium/standalone-chromium:156.0-20261124"

function Run { docker @args; if ($LASTEXITCODE) { throw "docker $($args[0]) failed (exit $LASTEXITCODE)" } }
function Build($file, $image, $target, $extra) {
  $a = @("build", "-f", "$Root\deployment\$file", "-t", $image)
  if ($target) { $a += @("--target", $target) }
  if ($extra) { $a += $extra }
  Run @a $Root
}
function Clear-Stack {
  $ids = @(docker ps -aq --filter "label=$Label")
  if ($ids) { docker rm -f -v $ids | Out-Null }
  if (docker network ls -q --filter "name=^$Net$") { docker network rm $Net | Out-Null }
}
# Containers answer on the test network under the production names, so nginx config is tested unchanged.
function Start-Ml {
  Run run -d --name sprpa-test-ml --label $Label --network $Net --network-alias sprpa-ml -e "ML_INTERNAL_KEY=$Key" "sprpa-ml:$Tag" | Out-Null
}

$failed = $false
New-Item -ItemType Directory -Force $Reports | Out-Null
try {
  Clear-Stack
  Run network create $Net | Out-Null
  switch ($Level) {
    1 {
      Build Dockerfile.ml sprpa-ml:test test
      Run create --name sprpa-test-l1 --label $Label sprpa-ml:test | Out-Null
      docker start -a sprpa-test-l1; if ($LASTEXITCODE) { $failed = $true }
      docker cp sprpa-test-l1:/tmp/report.xml "$Reports\level1-ml.xml"
    }
    2 {
      Build Dockerfile.ml "sprpa-ml:$Tag" runtime
      Build Dockerfile.backend sprpa-backend:test test
      Start-Ml
      # wait for the three models to load before the backend asks for them
      $up = $false
      foreach ($i in 1..60) {
        docker exec sprpa-test-ml python -c "import json,urllib.request as u;assert all(m['connected'] for m in json.load(u.urlopen('http://localhost:8000/health'))['models'])" 2>$null
        if ($LASTEXITCODE -eq 0) { $up = $true; break }
        Start-Sleep -Seconds 3
      }
      if (-not $up) { docker logs --tail 40 sprpa-test-ml; throw "ML models did not load" }
      Run create --name sprpa-test-l2 --label $Label --network $Net -e REQUIRE_ML=1 -e "ML_URL=http://sprpa-ml:8000" -e "ML_INTERNAL_KEY=$Key" sprpa-backend:test | Out-Null
      Run cp $SaFile sprpa-test-l2:/run/secrets/firebase.json
      docker start -a sprpa-test-l2; if ($LASTEXITCODE) { $failed = $true }
      docker cp sprpa-test-l2:/tmp/report.xml "$Reports\level2-backend.xml"
    }
    3 {
      Build Dockerfile.ml "sprpa-ml:$Tag" runtime
      Build Dockerfile.backend "sprpa-backend:$Tag" runtime
      Build Dockerfile.frontend "sprpa-frontend:$Tag" "" @("--secret", "id=env,src=$EnvFile")
      Build Dockerfile.nginx "sprpa-nginx:$Tag"
      Build Dockerfile.e2e sprpa-e2e:test
      Start-Ml
      # fresh database inside the container, synthetic prices: repeatable and never touches production data
      Run create --name sprpa-test-backend --label $Label --network $Net --network-alias sprpa-backend --env-file $EnvFile -e PORT=4000 -e DB_FILE=/data/sprpa.db -e FIREBASE_SA_FILE=/run/secrets/firebase.json -e "ML_URL=http://sprpa-ml:8000" -e "ML_INTERNAL_KEY=$Key" -e MARKET_MODE=synthetic -e CORS_ORIGIN=http://sprpa-nginx "sprpa-backend:$Tag" | Out-Null
      Run cp $SaFile sprpa-test-backend:/run/secrets/firebase.json
      Run start sprpa-test-backend | Out-Null
      Run run -d --name sprpa-test-frontend --label $Label --network $Net --network-alias sprpa-frontend "sprpa-frontend:$Tag" | Out-Null
      Run run -d --name sprpa-test-nginx --label $Label --network $Net --network-alias sprpa-nginx "sprpa-nginx:$Tag" | Out-Null
      Run run -d --name sprpa-test-selenium --label $Label --network $Net --network-alias selenium --shm-size 1g $Browser | Out-Null
      # "-e NAME" without a value passes the variable through without putting it on the command line
      Run create --name sprpa-test-e2e --label $Label --network $Net -e SPRPA_URL=http://sprpa-nginx -e SPRPA_API=http://sprpa-backend:4000 -e SPRPA_ML=http://sprpa-ml:8000 -e SELENIUM_URL=http://selenium:4444 -e SPRPA_TEST_EMAIL -e SPRPA_TEST_PASSWORD sprpa-e2e:test | Out-Null
      docker start -a sprpa-test-e2e; if ($LASTEXITCODE) { $failed = $true; docker logs --tail 40 sprpa-test-backend }
      docker cp sprpa-test-e2e:/tmp/reports/report.xml "$Reports\level3-frontend.xml"
      Remove-Item -Recurse -Force "$Reports\screenshots" -ErrorAction SilentlyContinue
      docker cp sprpa-test-e2e:/tmp/reports/screenshots "$Reports\screenshots"
    }
  }
}
catch { Write-Host "ERROR: $_" -ForegroundColor Red; $failed = $true }
finally { Clear-Stack }

if ($failed) { Write-Host "Level $Level FAILED" -ForegroundColor Red; exit 1 }
Write-Host "Level $Level passed" -ForegroundColor Green
exit 0
