@echo off
chcp 65001 >nul
title Antigravity Chinese Installer

echo.
echo ==========================================
echo    Antigravity 中文汉化安装工具
echo ==========================================
echo.
node "%~dp0scripts\bootstrap_dependencies.js"
if errorlevel 1 (
    echo.
    echo [错误] 运行依赖准备失败！请检查上方错误信息。
    pause
    exit /b 1
)

echo 请选择左上角品牌显示方式：
echo [1] 显示英文 Antigravity [推荐]
echo [2] 隐藏品牌名
echo [3] 显示中文品牌名 [反重力智能编程]
echo.
set "CHOICE_VAL=1"
set /p "CHOICE_VAL=请输入选项 [1/2/3] (直接按 Enter 默认为 1): "
set "BRAND_ARG=--brand-title english"
if "%CHOICE_VAL%"=="2" set "BRAND_ARG=--brand-title hidden"
if "%CHOICE_VAL%"=="3" set "BRAND_ARG=--brand-title translated"

echo.
echo [1/2] 正在注入汉化代码...
node "%~dp0localization_engine.js" %BRAND_ARG% %*

if %errorlevel% neq 0 (
    echo.
    echo [错误] 注入失败！请检查上方错误信息。
    pause
    exit /b 1
)

echo.
echo [2/2] 汉化部署完成！
echo.
echo 提示：软件已成功汉化。
echo.
echo 窗口将在 5 秒后自动关闭...
timeout /t 5 >nul
