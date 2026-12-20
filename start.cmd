@echo off
cd /d "%~dp0"
if exist "C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1216-1161-0_26.1216.1161.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe" (
  "C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1216-1161-0_26.1216.1161.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe" server.cjs
) else (
  node server.cjs
)
if errorlevel 1 pause
