@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 22 或以上版本，然后重新运行。
  pause
  exit /b 1
)
if not exist "node_modules\vite\bin\vite.js" (
  echo 依赖尚未安装。请在此目录运行 npm ci 后重试。
  pause
  exit /b 1
)
echo AIdraw 本地绘图工作台
echo 请在浏览器打开 http://127.0.0.1:5173/
echo 保持此窗口打开。按 Ctrl+C 停止服务。
echo.
node node_modules/vite/bin/vite.js --host 127.0.0.1 --strictPort
if errorlevel 1 (
  echo 启动失败。如果端口已被占用，请先关闭上一次的启动窗口。
  pause
)
