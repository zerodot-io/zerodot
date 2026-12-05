# SPDX-License-Identifier: AGPL-3.0-only
#
# Install or update Zerodot on Windows 10/11 with Docker Desktop (WSL 2 backend).
# Docker mode only. Run it as your normal user (not as Administrator).
#
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1                  # http://localhost:PORT
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Check           # look, change nothing
#   ... install.ps1 -Domain zerodot.example.com -Proxy cloudflared                # Cloudflare Tunnel
#   ... install.ps1 -Domain zerodot.example.com -Proxy none                       # your own proxy
#   ... install.ps1 -Port 8080 -Version 0.2.25                                     # own port, fixed release
#   ... install.ps1 -AdminEmail me@example.com -DisableSignup                     # no public signup
#   ... install.ps1 -Set ZERODOT_WORKER_CONCURRENCY=10 -EnvFile my.env             # any setting
#   ... install.ps1 -Workers 3 -Sandboxes 2 -PgBouncer on                         # scale
#   ... install.ps1 -Uninstall                                                     # remove the containers
#
# Run it again to update. It keeps your .env and your secrets.
# On Linux and macOS, use scripts/install.sh.

[CmdletBinding()]
param(
  [string]$Domain = "",
  [string]$Name = "zerodot",
  [string]$Dir = "",
  [ValidateSet("", "none", "cloudflared")]
  [string]$Proxy = "",
  [switch]$Update,
  [switch]$Check,
  [switch]$Yes,
  # The port of the app on this computer (default: first free from 3000).
  [int]$Port = 0,
  # The address the port listens on (default: 127.0.0.1). 0.0.0.0: all networks.
  [string]$Bind = "",
  # A release such as 0.2.25, or latest.
  [string]$Version = "",
  # Docker image without the tag, for a mirror.
  [string]$Image = "",
  # Instance admins, comma separated. They can sign up when signup is off.
  [string]$AdminEmail = "",
  [switch]$DisableSignup,
  [switch]$EnableSignup,
  [string]$TrustedOrigins = "",
  # KEY=VALUE settings for .env.
  [string[]]$Set = @(),
  [string]$EnvFile = "",
  # Scale: worker containers, code sandbox containers, runs at once in each worker. 0: not changed.
  # A new install also reads WORKER_REPLICAS, SANDBOX_REPLICAS, ZERODOT_WORKER_CONCURRENCY.
  [int]$Workers = 0,
  [int]$Sandboxes = 0,
  [int]$Concurrency = 0,
  # PgBouncer in front of Postgres: on or off. A new install also reads ZERODOT_PGBOUNCER.
  [ValidateSet("", "on", "off")]
  [string]$PgBouncer = "",
  # Stop and remove the containers. The data and the folder stay.
  [switch]$Uninstall,
  # With -Uninstall: also remove the data volumes and the folder. A copy of .env stays in $HOME.
  [switch]$Purge
)

Set-StrictMode -Version 3.0
# Not "Stop": Windows PowerShell 5.1 then stops when a program (git, docker) writes to stderr.
# Native commands are checked with $LASTEXITCODE.
$ErrorActionPreference = "Continue"

$Repo = if ($env:ZERODOT_REPO) { $env:ZERODOT_REPO } else { "https://github.com/zerodot-io/zerodot.git" }
$Branch = "$env:ZERODOT_BRANCH"
$StateFile = ".zerodot-install"
$DirGiven = [bool]$Dir -or [bool]$env:ZERODOT_DIR
$NameGiven = $PSBoundParameters.ContainsKey("Name")
if (-not $Dir) { $Dir = if ($env:ZERODOT_DIR) { $env:ZERODOT_DIR } else { Join-Path $HOME $Name } }

# Docker Compose names a project after its folder. Two folders with the same name (a dev
# checkout and an install) share containers and volumes.
function Get-Project([string]$dir) { return ((Split-Path $dir -Leaf).ToLower() -replace '[^a-z0-9_-]', '') }
function Get-ProjectOwner([string]$dir) {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return "" }
  $p = Get-Project $dir
  $full = [IO.Path]::GetFullPath($dir).TrimEnd('\', '/')
  $wds = @(docker ps -a --filter "label=com.docker.compose.project=$p" --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>$null | Sort-Object -Unique)
  foreach ($w in $wds) {
    if ($w -and ([IO.Path]::GetFullPath($w).TrimEnd('\', '/') -ne $full)) { return $w }
  }
  return ""
}
function Test-NameTaken([string]$dir) {
  if ((Test-Path $dir) -and @(Get-ChildItem -Force $dir).Count -gt 0) { return $true }
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return $false }
  if (Get-ProjectOwner $dir) { return $true }
  $p = Get-Project $dir
  return [bool](docker volume ls -q --filter "name=^${p}_postgres-data`$" 2>$null)
}

# Settings for .env from the options. The last one for a key wins.
$Sets = New-Object System.Collections.Generic.List[string]
function Add-Setting([string]$kv) {
  $key = $kv.Split("=", 2)[0]
  if ($key -cnotmatch '^[A-Z_][A-Z0-9_]*$' -or -not $kv.Contains("=")) { Write-Host "error: '$kv' is not KEY=VALUE." -ForegroundColor Red; exit 1 }
  $managed = @("ZERODOT_SECRET_KEY", "BETTER_AUTH_SECRET", "ZERODOT_BASE_URL", "DATABASE_URL", "VALKEY_URL", "ZERODOT_DB_PASSWORD", "ZERODOT_VALKEY_PASSWORD", "ZERODOT_TUNNEL_TOKEN", "ZERODOT_BLOB_DIR", "SANDBOX_URL")
  if ($managed -contains $key) { Write-Host "error: the script manages $key. Change it in .env by hand." -ForegroundColor Red; exit 1 }
  $Sets.Add($kv)
}
if ($EnvFile) {
  if (-not (Test-Path $EnvFile)) { Write-Host "error: cannot read $EnvFile." -ForegroundColor Red; exit 1 }
  foreach ($l in (Get-Content $EnvFile)) {
    $t = $l.Trim()
    if (-not $t -or $t.StartsWith("#")) { continue }
    $t = $t -replace '^export\s+', ''
    if (-not $t.Contains("=")) { Write-Host "error: ${EnvFile}: '$t' is not KEY=VALUE." -ForegroundColor Red; exit 1 }
    $k, $v = $t.Split("=", 2)
    if ($v -match '^"(.*)"$' -or $v -match "^'(.*)'$") { $v = $Matches[1] }
    Add-Setting "$k=$v"
  }
}
if ($Image) { Add-Setting "ZERODOT_IMAGE=$Image" }
if ($AdminEmail) {
  foreach ($e in $AdminEmail.Split(",")) { if ($e.Trim() -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { Write-Host "error: '$e' is not an email address." -ForegroundColor Red; exit 1 } }
  Add-Setting "ZERODOT_ADMIN_EMAILS=$AdminEmail"
}
if ($DisableSignup) { Add-Setting "ZERODOT_SIGNUP_DISABLED=true" }
if ($EnableSignup) { Add-Setting "ZERODOT_SIGNUP_DISABLED=false" }
if ($TrustedOrigins) { Add-Setting "ZERODOT_TRUSTED_ORIGINS=$TrustedOrigins" }
foreach ($kv in $Set) { Add-Setting $kv }
# Scale settings from the options.
function Add-Scale([string]$key, [string]$v, [int]$max) {
  if ($v -notmatch '^[0-9]{1,4}$' -or [int]$v -lt 1 -or [int]$v -gt $max) { Write-Host "error: $key must be a whole number from 1 to $max." -ForegroundColor Red; exit 1 }
  Add-Setting "$key=$v"
}
$ScaleMax = [ordered]@{ WORKER_REPLICAS = 50; SANDBOX_REPLICAS = 20; ZERODOT_WORKER_CONCURRENCY = 200 }
if ($Workers) { Add-Scale "WORKER_REPLICAS" "$Workers" 50 }
if ($Sandboxes) { Add-Scale "SANDBOX_REPLICAS" "$Sandboxes" 20 }
if ($Concurrency) { Add-Scale "ZERODOT_WORKER_CONCURRENCY" "$Concurrency" 200 }
$PgbWant = $PgBouncer
function Get-SetValue([string]$key) {
  $v = ""
  foreach ($kv in $Sets) { if ($kv.StartsWith("$key=")) { $v = $kv.Substring($key.Length + 1) } }
  return $v
}
if ($Port -and ($Port -lt 1 -or $Port -gt 65535)) { Write-Host "error: -Port must be 1-65535." -ForegroundColor Red; exit 1 }
if ($Bind -and $Bind -notmatch '^[0-9]+(\.[0-9]+){3}$') { Write-Host "error: -Bind must be an IPv4 address." -ForegroundColor Red; exit 1 }
$Version = $Version -replace '^v', ''
if ($Version -and $Version -ne "latest" -and $Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$') { Write-Host "error: -Version must be latest or a release such as 0.2.25." -ForegroundColor Red; exit 1 }
if ($Version -and $Branch) { Write-Host "error: give -Version or ZERODOT_BRANCH, not both." -ForegroundColor Red; exit 1 }

$script:Fails = 0
$script:Warns = 0
function Say([string]$m) { Write-Host ""; Write-Host "==> $m" -ForegroundColor White }
function Ok([string]$m) { Write-Host "  + $m" -ForegroundColor Green }
function Note([string]$m) { Write-Host "  ! $m" -ForegroundColor Yellow; $script:Warns++ }
function Bad([string]$m) { Write-Host "  x $m" -ForegroundColor Red; $script:Fails++ }
function Die([string]$m) { Write-Host "error: $m" -ForegroundColor Red; exit 1 }
function Has([string]$cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

# Run a native command. Stop when it fails.
function Run([string]$exe, [string[]]$argv, [string]$fail) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { Die $fail }
}

function Ask([string]$prompt, [string]$default) {
  if ($Yes -or -not [Environment]::UserInteractive) { return $default }
  $r = Read-Host "$prompt [$default]"
  if ($r) { return $r } else { return $default }
}

function Confirm-Step([string]$prompt) {
  if ($Yes) { return $true }
  $r = Read-Host "$prompt [Y/n]"
  return (-not $r) -or ($r -match '^[Yy]')
}

function Ask-Number([string]$prompt, [int]$default, [int]$max) {
  $r = Ask $prompt "$default"
  if ($r -notmatch '^[0-9]{1,4}$' -or [int]$r -lt 1 -or [int]$r -gt $max) { Die "'$r' is not a whole number from 1 to $max." }
  return [int]$r
}

# A new max_connections with room, in steps of 50, when the workers need more than 90% of 200. Else 0.
function Get-RaisedMax([int]$workers, [int]$concurrency) {
  $est = $workers * ($concurrency + 10) + 20
  if ($est -le 180) { return 0 }
  return [int]([math]::Ceiling($est * 1.25 / 50) * 50)
}

# COMPOSE_FILE in .env adds docker-compose.pgbouncer.yml. Compose reads docker-compose.override.yml by
# itself only when COMPOSE_FILE is not set.
function Set-ComposeFiles([string]$want) {
  $cur = Get-Env "COMPOSE_FILE"
  if (-not $cur -and -not $want) { return }
  $sep = Get-Env "COMPOSE_PATH_SEPARATOR"
  if (-not $sep) { $sep = [string][IO.Path]::PathSeparator }
  $files = @($cur.Split($sep) | Where-Object { $_ })
  if (-not $want) { $want = if ($files -contains "docker-compose.pgbouncer.yml") { "on" } else { "off" } }
  if ($want -eq "on" -and -not (Test-Path "docker-compose.pgbouncer.yml")) {
    if ($PgbWant) { Die "This release has no docker-compose.pgbouncer.yml. Pick a newer -Version." }
    Note "This release has no docker-compose.pgbouncer.yml. PgBouncer is off now."
    $want = "off"
  }
  $own = @("docker-compose.yml", "docker-compose.override.yml", "docker-compose.pgbouncer.yml")
  $list = @("docker-compose.yml", "docker-compose.override.yml") + @($files | Where-Object { $own -notcontains $_ })
  if ($want -eq "on") { $list += "docker-compose.pgbouncer.yml" }
  if ($list.Count -eq 2) { Write-Lines ".env" @(Read-Lines ".env" | Where-Object { -not $_.StartsWith("COMPOSE_FILE=") }) }
  else { Set-Env "COMPOSE_FILE" ($list -join $sep) }
}

function Get-VersionOk([string]$have, [string]$need) {
  try { return [version]($have -replace '[^0-9.].*$', '') -ge [version]$need } catch { return $false }
}

function Test-PortInUse([int]$port) {
  $l = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
  return [bool]($l | Where-Object { $_.Port -eq $port })
}

function Get-FreePort([int]$start) {
  $p = $start
  while (Test-PortInUse $p) { $p++ }
  return $p
}

function New-Secret([int]$bytes, [switch]$Hex) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  if ($Hex) { return -join ($b | ForEach-Object { $_.ToString("x2") }) }
  return [Convert]::ToBase64String($b)
}

# .env: LF line endings and no BOM, as Docker Compose and the apps expect.
function Read-Lines([string]$path) {
  if (-not (Test-Path $path)) { return @() }
  $lines = @(([IO.File]::ReadAllText($path) -replace "`r", "") -split "`n")
  if ($lines.Count -gt 0 -and $lines[-1] -eq "") { $lines = @($lines | Select-Object -First ($lines.Count - 1)) }
  return $lines
}
function Write-Lines([string]$path, [string[]]$lines) {
  $text = ($lines -join "`n").TrimEnd("`n") + "`n"
  [IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}
function Get-Env([string]$key) {
  foreach ($l in (Read-Lines ".env")) { if ($l.StartsWith("$key=")) { return $l.Substring($key.Length + 1) } }
  return ""
}
function Set-Env([string]$key, [string]$value) {
  $lines = [System.Collections.Generic.List[string]](Read-Lines ".env")
  $done = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i].StartsWith("$key=")) { $lines[$i] = "$key=$value"; $done = $true; break }
  }
  if (-not $done) { $lines.Add("$key=$value") }
  Write-Lines ".env" $lines.ToArray()
}
function Set-EnvOnce([string]$key, [string]$value) { if (-not (Get-Env $key)) { Set-Env $key $value } }

function Get-State([string]$key) {
  $f = Join-Path $Dir $StateFile
  foreach ($l in (Read-Lines $f)) { if ($l.StartsWith("$key=")) { return $l.Substring($key.Length + 1) } }
  return ""
}

function Wait-Http([string]$url) {
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 5 -ErrorAction Stop
      if ($r.StatusCode -eq 200) { return $true }
    } catch {
      $ex = $_.Exception
      if ($ex.PSObject.Properties["Response"] -and $ex.Response -and ([int]$ex.Response.StatusCode -in 200, 307)) { return $true }
    }
    Start-Sleep -Seconds 3
  }
  return $false
}

# ---------------------------------------------------------------------------
# Look around. Changes nothing.
# ---------------------------------------------------------------------------
Write-Host @'

     _____                         _         _
    |__  /  ___   _ __   ___    __| |  ___  | |_
      / /  / _ \ | '__| / _ \  / _` | / _ \ | __|
     / /_ |  __/ | |   | (_) || (_| || (_) || |_
    /____| \___| |_|    \___/  \__,_| \___/  \__|
   Start with a dot.  ·  installer (Windows)
'@

Say "Checking this computer"
if ($PSVersionTable.PSVersion.Major -lt 5) { Bad "PowerShell $($PSVersionTable.PSVersion) is too old. Use 5.1 or newer." }
else { Ok "PowerShell $($PSVersionTable.PSVersion)" }
if ($env:OS -ne "Windows_NT") { Bad "This script is for Windows. On Linux and macOS, use scripts/install.sh." }
else { Ok "Windows $([Environment]::OSVersion.Version)" }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) { Note "Running as Administrator. Not needed: Docker Desktop and the files belong to your user." }

if (Has git) { Ok "git $((git --version) -replace 'git version ', '')" }
else { Bad "No git. Install it: winget install --id Git.Git -e" }

$DockerOk = $false
if (-not (Has docker)) {
  Bad "Docker is not installed. Install Docker Desktop (WSL 2 backend): winget install --id Docker.DockerDesktop -e"
} else {
  $dv = (docker version --format '{{.Server.Version}}' 2>$null)
  if ($LASTEXITCODE -ne 0 -or -not $dv) {
    Bad "Docker is installed but does not answer. Start Docker Desktop, and run again."
  } else {
    $cv = (docker compose version --short 2>$null) -replace '^v', ''
    if (-not $cv) { Bad "Docker $dv has no Compose v2. Update Docker Desktop." }
    elseif (-not (Get-VersionOk $cv "2.24.0")) { Bad "Docker Compose $cv is too old. Zerodot needs 2.24 or newer." }
    else { Ok "Docker $dv, Compose $cv"; $DockerOk = $true }
    $vmMb = [int64](docker info --format '{{.MemTotal}}' 2>$null) / 1MB
    if ($vmMb -gt 0 -and $vmMb -lt 3500) { Note "The Docker VM has $([int]$vmMb) MB RAM. Zerodot needs about 4 GB (WSL: memory= in %UserProfile%\.wslconfig)." }
  }
}

try {
  $null = Invoke-WebRequest -Uri "https://github.com" -Method Head -UseBasicParsing -TimeoutSec 8
  Ok "github.com can be reached"
} catch { Bad "github.com cannot be reached." }

$drive = (Get-Item $HOME).PSDrive
$freeGb = [int]($drive.Free / 1GB)
if ($freeGb -lt 4) { Bad "Disk: $freeGb GB free on $($drive.Name):. Need 8 GB or more." }
elseif ($freeGb -lt 8) { Note "Disk: $freeGb GB free on $($drive.Name):. Docker images and data use about 6 GB." }
else { Ok "Disk: $freeGb GB free on $($drive.Name):" }

$IsInstall = (Test-Path (Join-Path $Dir ".env")) -and (Test-Path (Join-Path $Dir "docker-compose.yml"))
if ($IsInstall) { Ok "Zerodot install found in $Dir" } else { Ok "No Zerodot install in $Dir" }

if ($Check) {
  Say "Result"
  Write-Host "  $($script:Fails) problem(s), $($script:Warns) warning(s). Nothing was changed."
  if ($script:Fails -gt 0) { exit 1 } else { exit 0 }
}
if ($script:Fails -gt 0) { Die "Fix the problems marked x above and run again." }

# One run at a time: an open file that nobody else can open.
$lockPath = Join-Path ([IO.Path]::GetTempPath()) "zerodot-install.lock"
try { $lock = [IO.File]::Open($lockPath, "OpenOrCreate", "ReadWrite", "None") }
catch { Die "Another run of install.ps1 is active. Wait for it to finish." }

if ($Uninstall) {
  if (-not $IsInstall) { Die "-Uninstall given but $Dir has no install." }
  Say "Uninstall $Dir"
  if ($Purge) {
    Write-Host "  This stops Zerodot and removes its containers, its data volumes and the folder. Cannot be undone."
    Write-Host "  All workflows, runs, credentials and files of this instance are lost. A copy of .env stays in your home folder."
  } else {
    Write-Host "  This stops Zerodot and removes its containers. The folder, .env and the data volumes stay."
  }
  if (-not $Yes) {
    $r = Read-Host "Type the name of the folder ($(Split-Path $Dir -Leaf)) to continue"
    if ($r -ne (Split-Path $Dir -Leaf)) { Write-Host "Stopped. Nothing was changed."; exit 0 }
  }
  Set-Location $Dir
  if ($Purge) {
    Run docker @("compose", "down", "--volumes", "--remove-orphans") "docker compose down failed in $Dir."
    $saved = Join-Path $HOME ("$(Split-Path $Dir -Leaf).env.removed-" + (Get-Date -Format "yyyyMMddHHmmss"))
    Copy-Item (Join-Path $Dir ".env") $saved
    Set-Location $HOME
    Remove-Item -Recurse -Force $Dir
    Say "Done. $Dir is removed."
    Write-Host "  Copy of .env: $saved"
    if ($Proxy -eq "cloudflared" -or (Get-State "PROXY") -eq "cloudflared") { Write-Host "  Remove the public hostname from your tunnel in Cloudflare." }
    exit 0
  }
  Run docker @("compose", "down", "--remove-orphans") "docker compose down failed in $Dir."
  $p = Get-Project $Dir
  Say "Done. To remove the rest (this cannot be undone):"
  Write-Host "  Run the script again with -Uninstall -Purge, or do it by hand."
  Write-Host "  First keep a copy of $Dir\.env: it holds the key of the saved credentials."
  Write-Host "  Data:    docker volume rm ${p}_postgres-data ${p}_valkey-data ${p}_blob-data ${p}_node-packages"
  Write-Host "  Folder:  Remove-Item -Recurse -Force $Dir"
  exit 0
}

# ---------------------------------------------------------------------------
# Choices
# ---------------------------------------------------------------------------
if ($IsInstall) {
  $Action = "update"
  $storedDomain = Get-State "DOMAIN"
  if ($Domain -and $storedDomain -and $Domain -ne $storedDomain) { Die "This install uses $storedDomain. For $Domain, give another -Name or -Dir." }
  $Domain = $storedDomain
  $Scheme = Get-State "SCHEME"
  if (-not $Scheme) { $Scheme = "http" }
  if (-not $Proxy) { $Proxy = Get-State "PROXY" }
  if (-not $Proxy) { $Proxy = "none" }
} else {
  if ($Update) { Die "-Update given but $Dir has no install." }
  $Action = "new"
  # No name given: skip names that Docker or a folder already uses (zerodot, zerodot-2, ...).
  if (-not $DirGiven -and -not $NameGiven -and (Test-NameTaken $Dir)) {
    $base = $Name
    for ($n = 2; $n -lt 50; $n++) {
      $Name = "$base-$n"
      $Dir = Join-Path $HOME $Name
      if (-not (Test-NameTaken $Dir)) { break }
    }
  }
  if (Test-Path $Dir) {
    if (@(Get-ChildItem -Force $Dir).Count -gt 0) { Die "$Dir exists and is not empty." }
  }
  if ((Get-SetValue "ZERODOT_SIGNUP_DISABLED") -eq "true" -and -not (Get-SetValue "ZERODOT_ADMIN_EMAILS")) {
    Die "-DisableSignup on a new install needs -AdminEmail you@example.com. Else nobody can make the first account."
  }
  if ($Domain) {
    $Domain = ($Domain.ToLower() -replace '^https?://', '' -replace '/.*$', '' -replace '\.$', '')
    if ($Domain -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z][a-z0-9-]*[a-z0-9]$') {
      Die "'$Domain' is not a domain name. Example: zerodot.example.com"
    }
    $Scheme = "https"
    if (-not $Proxy) {
      $r = Ask "Proxy: c = Cloudflare Tunnel (no open ports), n = none (your own proxy)" "c"
      $Proxy = if ($r -match '^[Nn]') { "none" } else { "cloudflared" }
    }
  } else {
    # Only this computer: http://localhost:PORT. The port is picked below.
    $Domain = "localhost"
    $Scheme = "http"
    if ($Proxy -eq "cloudflared") { Die "A Cloudflare Tunnel needs -Domain (a domain in your Cloudflare account)." }
    $Proxy = "none"
  }
  if ($Name -notmatch '^[a-z][a-z0-9-]{0,30}$') { Die "Name '$Name' is not valid. Use lower-case letters, digits and '-'." }

  # A Docker volume from an old install with the same folder name holds a database with another password.
  $project = Get-Project $Dir
  $owner = Get-ProjectOwner $Dir
  if ($owner) { Die "The Docker project '$project' already belongs to $owner. This install would share its containers and data. Pick another name: -Name $project-2 (or another -Dir)." }
  $old = docker volume ls -q --filter "name=^${project}_postgres-data`$" 2>$null
  if ($old) { Die "Docker volume ${project}_postgres-data is from an old install. Put the old .env in $Dir, or pick another -Name. To delete the old data: docker volume rm ${project}_postgres-data" }
}

$StoredVersion = if ($IsInstall) { Get-State "VERSION" } else { "" }
if (-not $Version) { $Version = $StoredVersion }
if ($Version -eq "latest") { $Version = "" }
if (-not $Bind) { $Bind = if ($IsInstall) { Get-State "BIND" } else { "" } }
if (-not $Bind) { $Bind = "127.0.0.1" }
$UpHost = if ($Bind -eq "0.0.0.0") { "127.0.0.1" } else { $Bind }
$CurPort = if ($IsInstall) { Get-State "PORT" } else { "" }
if ($Port -and "$Port" -ne $CurPort -and (Test-PortInUse $Port)) { Die "Port $Port is in use. Give another -Port." }

# For the plan: the release in the folder now, and the newest release.
$CurVersion = ""
if ($IsInstall -and (Test-Path (Join-Path $Dir "package.json"))) {
  try { $CurVersion = [string](Get-Content -Raw (Join-Path $Dir "package.json") | ConvertFrom-Json).version } catch { $CurVersion = "" }
}
$NewestVersion = ""
if (-not $Version -and -not $Branch -and (Has git)) {
  $env:GIT_TERMINAL_PROMPT = "0"
  $tags = git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=10 ls-remote --tags --refs -- $Repo "v*" 2>$null
  $NewestVersion = $tags | ForEach-Object { ($_ -split 'refs/tags/v')[-1] } |
    Where-Object { $_ -match '^[0-9]+\.[0-9]+\.[0-9]+$' } | Sort-Object { [version]$_ } | Select-Object -Last 1
  if (-not $NewestVersion) { $NewestVersion = "" }
}
# The release tag to check out. "latest" is the newest release, as the image tag latest is.
$CodeVersion = if ($Version) { $Version } else { $NewestVersion }
$To = if ($Version) { $Version } elseif ($Branch) { "branch $Branch" } elseif ($NewestVersion) { "latest ($NewestVersion)" } else { "latest (newest release unknown, follows the main branch)" }
$VersionText = if (-not $CurVersion) { $To } elseif ($To -eq $CurVersion -or $NewestVersion -eq $CurVersion) { "$To, already installed" } else { "$CurVersion to $To" }

# Scale settings from the environment, for scripted installs. Only for a new install: a variable that
# stays in the user environment must not change an install on each update. Options and -Set win.
if ($Action -eq "new") {
  foreach ($key in $ScaleMax.Keys) {
    $v = [Environment]::GetEnvironmentVariable($key)
    if ($v -and -not ($Sets | Where-Object { $_.StartsWith("$key=") })) { Add-Scale $key $v $ScaleMax[$key] }
  }
  if (-not $PgbWant -and $env:ZERODOT_PGBOUNCER) {
    if ($env:ZERODOT_PGBOUNCER -notin @("on", "off")) { Die "ZERODOT_PGBOUNCER must be on or off." }
    $PgbWant = $env:ZERODOT_PGBOUNCER
  }
}

# One question for people who want more than one worker. Not asked with -Yes, without a console, or
# when a scale setting is given. An update does not ask.
$scaleGiven = $PgbWant -or ($Sets | Where-Object { $_ -match '^(WORKER_REPLICAS|SANDBOX_REPLICAS|ZERODOT_WORKER_CONCURRENCY)=' })
if ($Action -eq "new" -and -not $scaleGiven -and -not $Yes -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
  Write-Host ""
  Write-Host "  By default: 1 worker with 20 runs at once, and 1 code sandbox. That fits most installs."
  if ((Read-Host "Configure scaling? [y/N]") -match '^[Yy]') {
    $w = Ask-Number "Worker containers" 1 50
    $c = Ask-Number "Runs at once in each worker" 20 200
    $sb = Ask-Number "Code sandbox containers" 1 20
    Add-Setting "WORKER_REPLICAS=$w"
    Add-Setting "ZERODOT_WORKER_CONCURRENCY=$c"
    Add-Setting "SANDBOX_REPLICAS=$sb"
    if ((Read-Host "Put PgBouncer in front of Postgres? Useful with many workers. [y/N]") -match '^[Yy]') { $PgbWant = "on" }
    else {
      $max = Get-RaisedMax $w $c
      if ($max) { Add-Setting "ZERODOT_DB_MAX_CONNECTIONS=$max" }
    }
  }
}

Say "Plan"
Write-Host "  Action:   $Action"
Write-Host "  Folder:   $Dir"
Write-Host "  Address:  $(if ($Domain -like 'localhost*') { 'this computer only (http://localhost)' } else { "${Scheme}://$Domain" })"
Write-Host "  Proxy:    $Proxy"
Write-Host "  Database: Postgres 17 container. Queue: Valkey 8 container."
Write-Host "  Port:     ${Bind}:$(if ($Port) { $Port } elseif ($CurPort) { $CurPort } else { 'first free from 3000' })"
Write-Host "  Version:  $VersionText"
foreach ($kv in $Sets) { Write-Host "  Setting:  $(if ($kv -match '^[^=]*(SECRET|PASSWORD|TOKEN|KEY)[^=]*=') { $kv.Split('=')[0] + '=(hidden)' } else { $kv })" }
if ($PgbWant) { Write-Host "  PgBouncer: $PgbWant" }
if (-not (Confirm-Step "Continue?")) { Write-Host "Stopped. Nothing was changed."; exit 0 }

# ---------------------------------------------------------------------------
# Code. core.autocrlf=false: the files go into Linux containers and need LF line endings.
# ---------------------------------------------------------------------------
Say "Getting the code in $Dir"
$env:GIT_TERMINAL_PROMPT = "0"
if (Test-Path (Join-Path $Dir ".git")) {
  if ($CodeVersion) {
    Run git @("-C", $Dir, "fetch", "--quiet", "--tags", "--force", "origin") "git fetch failed in $Dir."
    Run git @("-C", $Dir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "v$CodeVersion") "Cannot switch to release v$CodeVersion. No such release, or local changes."
  } else {
    $KeepHead = $false
    # ZERODOT_BRANCH, or the newest release is unknown. A detached HEAD stays, unless ZERODOT_BRANCH is set.
    git -C $Dir symbolic-ref -q HEAD *> $null
    if ($LASTEXITCODE -ne 0) {
      if (-not $Branch) {
        Write-Host "  ! Newest release unknown. The code stays at $(git -C $Dir describe --tags --always)."
        $KeepHead = $true
      } else {
        Run git @("-C", $Dir, "checkout", "--quiet", $Branch) "Cannot switch $Dir back to the branch $Branch."
      }
    }
    if (-not $KeepHead) { Run git @("-C", $Dir, "pull", "--ff-only") "git pull failed in $Dir. Local changes or another branch? See: git -C $Dir status" }
  }
} else {
  $argv = @("clone", "-c", "core.autocrlf=false", "-c", "advice.detachedHead=false")
  if ($Branch) { $argv += @("-b", $Branch) } elseif ($CodeVersion) { $argv += @("-b", "v$CodeVersion") }
  $argv += @($Repo, $Dir)
  Run git $argv "Clone failed. Check the network and ZERODOT_REPO ($Repo)."
}
Set-Location $Dir

# ---------------------------------------------------------------------------
# Settings (.env). Existing values stay.
# ---------------------------------------------------------------------------
Say "Writing .env"
$fresh = -not (Test-Path ".env")
if ($fresh) { Write-Lines ".env" (Read-Lines ".env.example") }

if (-not $Port) {
  if ($env:ZERODOT_PORT) { $Port = [int]$env:ZERODOT_PORT }
  elseif ($CurPort) { $Port = [int]$CurPort }
  else { $Port = Get-FreePort 3000 }
}
if ($Domain -eq "localhost" -or $Domain -like "localhost:*") { $Domain = "localhost:$Port" }

Set-EnvOnce "ZERODOT_SECRET_KEY" (New-Secret 32)
Set-EnvOnce "BETTER_AUTH_SECRET" (New-Secret 32)
Set-Env "ZERODOT_BASE_URL" "${Scheme}://$Domain"
Set-Env "ZERODOT_TRUST_PROXY" "true"
Set-EnvOnce "ZERODOT_BLOB_DIR" "/blobs"
Set-EnvOnce "ZERODOT_VALKEY_PASSWORD" (New-Secret 24 -Hex)
if ($fresh) { Set-EnvOnce "ZERODOT_DB_PASSWORD" (New-Secret 24 -Hex) } else { Set-EnvOnce "ZERODOT_DB_PASSWORD" "zerodot" }
# The image tag follows the release. "latest" again when the install leaves a fixed release.
if ($Version) { Set-Env "ZERODOT_VERSION" $Version } elseif ($StoredVersion) { Set-Env "ZERODOT_VERSION" "latest" }
foreach ($kv in $Sets) { $k, $v = $kv.Split("=", 2); Set-Env $k $v }
if ($Sets.Count -gt 0) { Ok "Wrote $($Sets.Count) setting(s) from the options to .env" }

if ($Proxy -eq "cloudflared") {
  $token = if ($env:ZERODOT_TUNNEL_TOKEN) { $env:ZERODOT_TUNNEL_TOKEN } else { Get-Env "ZERODOT_TUNNEL_TOKEN" }
  if (-not $token) {
    if ($Yes) { Die "Set ZERODOT_TUNNEL_TOKEN and run again." }
    Write-Host "  Make a tunnel: Cloudflare dashboard > Zero Trust > Networks > Tunnels > Create a tunnel (cloudflared)."
    Write-Host "  Copy the token from the install command (the long text after --token)."
    $sec = Read-Host "Tunnel token" -AsSecureString
    $token = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  }
  if (-not $token) { Die "A Cloudflare Tunnel token is needed." }
  Set-Env "ZERODOT_TUNNEL_TOKEN" $token
}

Write-Lines $StateFile @("MODE=docker", "NAME=$Name", "DOMAIN=$Domain", "SCHEME=$Scheme", "PROXY=$Proxy", "PG_MODE=docker", "RD_MODE=docker", "PORT=$Port", "BIND=$Bind", "VERSION=$Version")

# The proxy listens on localhost only, unless -Bind says otherwise.
$override = @(
  "# Written by scripts/install.ps1. Run the script again to change it. Edits here are lost.",
  "services:",
  "  proxy:",
  "    ports: !override",
  "      - `"${Bind}:${Port}:3000`""
)
if ($Proxy -eq "cloudflared") {
  $override += @(
    "  cloudflared:",
    "    image: cloudflare/cloudflared:latest",
    "    command: [tunnel, --no-autoupdate, run]",
    "    environment:",
    "      TUNNEL_TOKEN: `${ZERODOT_TUNNEL_TOKEN:?set ZERODOT_TUNNEL_TOKEN}",
    "    restart: unless-stopped",
    "    depends_on: [proxy]"
  )
}
Write-Lines "docker-compose.override.yml" $override
Set-ComposeFiles $PgbWant

# ---------------------------------------------------------------------------
# Start
# ---------------------------------------------------------------------------
Say "Getting the images"
docker compose pull --quiet
if ($LASTEXITCODE -ne 0) {
  Say "Pull failed. Building here (the first build takes about 10 minutes)"
  Run docker @("compose", "build") "The build failed. See the messages above."
}
Say "Starting"
Run docker @("compose", "up", "-d", "--remove-orphans") "docker compose up failed. See the messages above."

if (-not (Wait-Http "http://${UpHost}:$Port/")) {
  docker compose ps
  docker compose logs --tail 20 api
  Die "The app did not start. See: cd $Dir; docker compose logs"
}
$lock.Close()
Remove-Item $lockPath -ErrorAction SilentlyContinue

Say "Done"
Write-Host ""
Write-Host "  Open:    ${Scheme}://$Domain"
$admins = Get-Env "ZERODOT_ADMIN_EMAILS"
if ($admins) { Write-Host "  Sign up with an admin email ($admins). Those accounts are the instance admins." }
else { Write-Host "  Sign up first. The first user is the admin." }
if ((Get-Env "ZERODOT_SIGNUP_DISABLED") -eq "true") { Write-Host "  Public signup is off. Invite the others from the project settings." }
else { Write-Host "  Then turn off public signup in System > Access (or run again with -DisableSignup)." }
Write-Host ""
Write-Host "  Save this key somewhere safe. If you lose it, saved credentials cannot be opened:"
Write-Host "    ZERODOT_SECRET_KEY in $Dir\.env"
Write-Host ""
Write-Host "  Update later:  powershell -ExecutionPolicy Bypass -File $Dir\scripts\install.ps1 -Dir $Dir"
Write-Host "  Manage:        cd $Dir; docker compose logs -f"
Write-Host "  Back up:       cd $Dir; docker compose exec -T postgres pg_dump -U zerodot zerodot > zerodot.sql"
Write-Host "  Uninstall:     powershell -ExecutionPolicy Bypass -File $Dir\scripts\install.ps1 -Dir $Dir -Uninstall"
if ($Version) { Write-Host "  Release:       $Version (fixed). Follow new releases: -Version latest" }
if ($Proxy -eq "cloudflared") {
  Write-Host ""
  Write-Host "  Last step, in the Cloudflare dashboard:"
  Write-Host "    Zero Trust > Networks > Tunnels > your tunnel > Public hostname > Add"
  Write-Host "      Hostname:  $Domain"
  Write-Host "      Service:   http://proxy:3000"
}
if ($Proxy -eq "none" -and $Domain -notlike "localhost*") {
  Write-Host ""
  Write-Host "  Send all traffic for $Domain to http://${UpHost}:$Port (keep the Host header, no response buffering, HTTPS)."
}
Write-Host ""
Write-Host "  Keep it running: start Docker Desktop at login. The containers start again with Docker."
Write-Host ""
