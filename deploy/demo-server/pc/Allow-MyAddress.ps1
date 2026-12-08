# Opens the demo server's admin portal to the address this PC is on now
# (docs/deployments/demo-server.md, "Who may open the admin portal").
# Run it again whenever the portal answers "404" at home, after the
# internet box restarts, or from another place:
#
#   powershell -ExecutionPolicy Bypass -File deploy\demo-server\pc\Allow-MyAddress.ps1          # only this address
#   powershell -ExecutionPolicy Bypass -File deploy\demo-server\pc\Allow-MyAddress.ps1 -Add     # this one as well
#
# The address is the one the server sees this PC's SSH connection come from,
# so no outside "what is my IP" service is asked. It is the browser's address
# too, unless the browser goes through a VPN or proxy that SSH does not.
param(
  [switch]$Add,
  [string]$Server = "189.105.53.53",
  [int]$Port = 22,
  [string]$Key = "$env:USERPROFILE\.ssh\trustline"
)
$ErrorActionPreference = "Stop"
$ssh = @("-i", $Key, "-p", "$Port", "deploy@$Server")

$address = (& ssh @ssh 'echo "${SSH_CLIENT%% *}"' | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw "SSH to $Server failed" }
$parsed = $null
if (-not [System.Net.IPAddress]::TryParse($address, [ref]$parsed)) {
  throw "The server did not return an address: '$address'"
}
Write-Host "This PC reaches the server from $address"

$mode = if ($Add) { "--add " } else { "" }
& ssh @ssh "sudo bash /opt/platform/bin/platform-admin-allow.sh $mode$address"
if ($LASTEXITCODE -ne 0) { throw "The server refused the change; nothing was changed" }
