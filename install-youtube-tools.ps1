$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Tools = Join-Path $Root 'tools'
New-Item -ItemType Directory -Force $Tools | Out-Null

Write-Host 'Downloading yt-dlp...' -ForegroundColor Cyan
Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile (Join-Path $Tools 'yt-dlp.exe')

Write-Host 'Downloading FFmpeg...' -ForegroundColor Cyan
$Zip = Join-Path $env:TEMP 'ffmpeg-redplane.zip'
$Extract = Join-Path $env:TEMP 'ffmpeg-redplane'
Invoke-WebRequest -Uri 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $Zip
if (Test-Path $Extract) { Remove-Item $Extract -Recurse -Force }
Expand-Archive -Path $Zip -DestinationPath $Extract -Force
$Build = Get-ChildItem $Extract -Directory | Select-Object -First 1
Copy-Item (Join-Path $Build.FullName 'bin\ffmpeg.exe') (Join-Path $Tools 'ffmpeg.exe') -Force
Copy-Item (Join-Path $Build.FullName 'bin\ffprobe.exe') (Join-Path $Tools 'ffprobe.exe') -Force

Write-Host ''
Write-Host 'Installed tools:' -ForegroundColor Green
& (Join-Path $Tools 'yt-dlp.exe') --version
& (Join-Path $Tools 'ffmpeg.exe') -version | Select-Object -First 1
Write-Host ''
Write-Host 'Done. The youtube-import branch can use tools\yt-dlp.exe and tools\ffmpeg.exe.' -ForegroundColor Green
