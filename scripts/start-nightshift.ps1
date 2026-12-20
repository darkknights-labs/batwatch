$ErrorActionPreference = "Stop"

Write-Host "1/3 Checking Ollama..." -ForegroundColor Cyan
$ollamaRunning = Get-NetTCPConnection -LocalPort 11434 -ErrorAction SilentlyContinue
if (-not $ollamaRunning) {
  Start-Process "ollama" -ArgumentList "serve" -WindowStyle Hidden
  Start-Sleep -Seconds 2
}

Write-Host "2/2 Starting 6-hour RedBlue Night Shift..." -ForegroundColor Cyan
npm run start:long -- --reset
