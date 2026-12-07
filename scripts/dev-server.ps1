# Run the music server locally with the variables from ../.env (the server itself only reads the
# process environment). Extra arguments are passed to `cargo run`, e.g. `-- --release`.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root ".env"
if (-not (Test-Path $envFile)) { throw "Missing $envFile - copy .env.example to .env first." }

Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { Set-Item "env:$($Matches[1])" $Matches[2] }
}

Set-Location (Join-Path $root "music-server")
cargo run @args
