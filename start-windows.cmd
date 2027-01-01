@echo off
chcp 65001 >nul
cd /d "%~dp0"
node -e "process.exit(parseInt(process.versions.node) < 26 ? 1 : 0)" 2>nul
if errorlevel 1 goto nonode
start "絵チャNEO" /min cmd /c "node --disable-warning=ExperimentalWarning src\launcher\main.ts || pause"
exit /b

:nonode
echo Node.js 26 以上が必要です。
echo 何かキーを押すと、ダウンロードのページを開きます。入れたら、このファイルをもう一度開いてください。
pause >nul
start "" https://nodejs.org/ja/download
