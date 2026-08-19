@echo off
chcp 65001 >nul
title Antigravity Restore Tool

echo.
echo ==========================================
echo    Antigravity 官方原版还原工具
echo ==========================================
echo.
node "%~dp0scripts\bootstrap_dependencies.js"
if errorlevel 1 (
    echo.
    echo [错误] 运行依赖准备失败！请检查上方错误信息。
    pause
    exit /b 1
)

echo [1/2] 正在还原官方原版英文文件...
node "%~dp0localization_engine.js" --huifu %*

if %errorlevel% neq 0 (
    echo.
    echo [错误] 还原失败！请检查上方错误信息。
    pause
    exit /b 1
)

echo.
echo [2/2] 还原完成！
echo.
echo 提示：Antigravity 已恢复为官方纯净英文状态。
echo.
echo 窗口将在 5 秒后自动关闭...
timeout /t 5 >nul
