# Opens an off-site copy of the demo server on this PC and checks it
# (docs/deployments/demo-server.md, "Off-site copies"). Download a file from
# the bucket first (Backblaze's web page, Browse Files), then:
#
#   powershell -ExecutionPolicy Bypass -File deploy\demo-server\pc\Test-OffsiteBackup.ps1 -File <downloaded .tar.age>
#
# A backup-*.tar.age is decrypted, unpacked and checked against its
# SHA256SUMS. A secrets-*.tar.age is decrypted and its file names listed
# (not unpacked unless -Unpack is given: it holds every secret in clear).
# Needs age (winget install FiloSottile.age) and the private key.
param(
  [Parameter(Mandatory = $true)][string]$File,
  [string]$Key = "$env:USERPROFILE\.trustline\trustline-backup.key",
  [string]$Into = (Join-Path $env:TEMP ("trustline-offsite-" + [guid]::NewGuid().ToString("N").Substring(0, 8))),
  [switch]$Unpack
)
$ErrorActionPreference = "Stop"
if (-not (Get-Command age -ErrorAction SilentlyContinue)) { throw "age is not installed: winget install FiloSottile.age" }
if (-not (Test-Path $Key)) { throw "No private key at $Key (use -Key)" }
New-Item -ItemType Directory -Force -Path $Into | Out-Null
$tar = Join-Path $Into ([IO.Path]::GetFileNameWithoutExtension($File))
& age --decrypt -i $Key -o $tar $File
if ($LASTEXITCODE -ne 0) { throw "age could not decrypt $File with $Key" }

if ((Split-Path $File -Leaf) -like "secrets-*") {
  & tar -tvf $tar
  if ($Unpack) { & tar -xf $tar -C $Into; Write-Host "Unpacked in $Into. Delete it when done." }
  else { Remove-Item $tar; Write-Host "Decrypts and lists: the secrets copy is good." }
  return
}

& tar -xf $tar -C $Into
Remove-Item $tar
$folder = Get-ChildItem $Into -Directory | Select-Object -First 1
$bad = 0
foreach ($line in Get-Content (Join-Path $folder.FullName "SHA256SUMS")) {
  $hash, $name = $line -split '\s+\*?', 2
  $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $folder.FullName $name)).Hash.ToLower()
  if ($actual -eq $hash.ToLower()) { Write-Host "ok   $name" } else { Write-Host "BAD  $name"; $bad++ }
}
if ($bad) { throw "$bad file(s) do not match SHA256SUMS" }
Write-Host "All files match. Unpacked in $($folder.FullName); delete it when done."
