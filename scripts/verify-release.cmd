@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy.ps1" -VerifyOnly %*
exit /b %ERRORLEVEL%
