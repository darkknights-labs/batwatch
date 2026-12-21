$ErrorActionPreference = "Stop"

Write-Host "Starting 6-hour RedBlue Night Shift..." -ForegroundColor Cyan
npm run start:long -- --reset
