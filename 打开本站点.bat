@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 午餐会导航站点 本地服务

where python >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Python，请先安装 Python 3，或在本目录运行任意静态文件服务器。
  pause
  exit /b 1
)

echo 站点目录：%cd%
echo 本地地址：http://127.0.0.1:8137/
echo 关闭此窗口即停止服务。
echo.

start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 1; Start-Process 'http://127.0.0.1:8137/'"
python -m http.server 8137 --bind 127.0.0.1