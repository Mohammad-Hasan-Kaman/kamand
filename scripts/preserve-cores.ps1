# Kamand installer helper (6.2.5): never downgrade a core the user
# already updated in-app. The NSIS customInit step copies the
# existing vendor folder aside before extraction; after extraction
# this script compares the preserved manifest with the bundled one
# engine by engine and restores any preserved engine whose tag is
# newer than the bundled tag, manifest entry included.
param(
  [Parameter(Mandatory = $true)][string]$OldVendor,
  [Parameter(Mandatory = $true)][string]$NewVendor
)
$ErrorActionPreference = 'Stop'

function Compare-Tag([string]$A, [string]$B) {
  $na = ($A -replace '^v', '' -replace '^release-', '') -split '[.\-]'
  $nb = ($B -replace '^v', '' -replace '^release-', '') -split '[.\-]'
  $len = [Math]::Max($na.Count, $nb.Count)
  for ($i = 0; $i -lt $len; $i++) {
    $xa = 0; $xb = 0
    if ($i -lt $na.Count) { [void][int]::TryParse($na[$i], [ref]$xa) }
    if ($i -lt $nb.Count) { [void][int]::TryParse($nb[$i], [ref]$xb) }
    if ($xa -ne $xb) { return ($xa - $xb) }
  }
  return 0
}

$oldManifestPath = Join-Path $OldVendor 'vendor-manifest.json'
$newManifestPath = Join-Path $NewVendor 'vendor-manifest.json'
if (-not (Test-Path $oldManifestPath) -or -not (Test-Path $newManifestPath)) { exit 0 }
$old = Get-Content $oldManifestPath -Raw | ConvertFrom-Json
$new = Get-Content $newManifestPath -Raw | ConvertFrom-Json
$changed = $false
foreach ($oldEngine in $old.engines) {
  $newEngine = $new.engines | Where-Object { $_.name -eq $oldEngine.name } | Select-Object -First 1
  if (-not $newEngine) { continue }
  if ((Compare-Tag $oldEngine.tag $newEngine.tag) -le 0) { continue }
  foreach ($f in $oldEngine.files) {
    $src = Join-Path $OldVendor $f.path
    $dst = Join-Path $NewVendor $f.path
    if (Test-Path $src) {
      New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
      Copy-Item $src $dst -Force
    }
  }
  $newEngine.tag = $oldEngine.tag
  $newEngine.url = $oldEngine.url
  $newEngine.asset = $oldEngine.asset
  $newEngine.files = $oldEngine.files
  $changed = $true
  Write-Output "preserved newer $($oldEngine.name) $($oldEngine.tag) over bundled"
}
if ($changed) {
  $new | ConvertTo-Json -Depth 8 | Set-Content $newManifestPath -Encoding UTF8
}
exit 0
