# CISOTeam v4.0 — Windows Compatibility Setup Entry Point (Secondary Platform)
# Note: Primary validation platform is Apple Silicon macOS (ARM64).
# Windows execution is provided as a compatibility entry point and has not been validated on a live Windows host.

$ErrorActionPreference = "Stop"
Write-Host "[CISOTeam] Checking Node.js and pnpm..."
node -v
pnpm -v

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
}

pnpm install
pnpm build
pnpm db:migrate
pnpm db:seed
Write-Host "[CISOTeam] Setup complete. Start with: pnpm dev"
