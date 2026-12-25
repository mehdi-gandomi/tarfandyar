# ترفند‌یار — اجرای یک‌کلیکه روی ویندوز
# پیش‌نیاز: Node.js نسخهٔ 18 یا بالاتر (پیشنهاد: 20 یا 22) از https://nodejs.org
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host 'Node.js پیدا نشد. از https://nodejs.org نسخهٔ LTS را نصب کن و دوباره اجرا کن.' -ForegroundColor Red
  Read-Host 'برای بستن Enter بزن'
  exit 1
}
$version = (& node --version).TrimStart('v')
$major = [int]($version.Split('.')[0])
Write-Host "Node.js $version پیدا شد."
if ($major -lt 18) {
  Write-Host 'نسخهٔ Node قدیمی است؛ حداقل 18 لازم است (پیشنهاد: 20 یا 22).' -ForegroundColor Red
  Read-Host 'برای بستن Enter بزن'
  exit 1
}

if (-not (Test-Path '.env') -and (Test-Path '.env.example')) {
  Copy-Item '.env.example' '.env'
  Write-Host 'فایل .env از روی نمونه ساخته شد. برای تحلیل LLM، کلید AvalAI را داخلش بگذار (نه در چت).'
}

# انتخاب پورت آزاد از 4173 به بعد
$port = 4173
while ($true) {
  $inUse = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if (-not $inUse) { break }
  $port++
}
$env:PORT = "$port"
$url = "http://localhost:$port"
Write-Host "ترفند‌یار روی $url بالا می‌آید… (برای توقف: Ctrl+C)"
Start-Job -ScriptBlock { param($u) Start-Sleep -Seconds 2; Start-Process $u } -ArgumentList $url | Out-Null
& node server.js
