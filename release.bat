@'
@echo off
cd /d "%~dp0"
for /f %%i in ('node -p "require('./package.json').version"') do set VER=%%i
echo === Releasing GSTPulse v%VER% ===
call npm run sync || goto :err
git add .
git commit -m "Release GSTPulse v%VER%"
git push origin main || goto :err
git tag -f v%VER%
git push -f origin v%VER% || goto :err
echo.
echo [DONE] Tag v%VER% pushed. GitHub Actions is building GSTPulse-v%VER%.apk.
pause
exit /b 0
:err
echo.
echo [ERROR] Release stopped due to an error above.
pause
exit /b 1
'@ | Set-Content -Path release.bat -Encoding ASCII