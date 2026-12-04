@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================================
echo   De tai 05 - He thong xu ly tep bat dong bo
echo ============================================================
echo.

where docker >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Docker. Hay cai dat Docker Desktop truoc.
    pause
    exit /b 1
)

docker info >nul 2>&1
if not errorlevel 1 goto docker_ready

echo [INFO] Docker Desktop chua chay. Dang khoi dong Docker Desktop...
if not exist "C:\Program Files\Docker\Docker\Docker Desktop.exe" (
    echo [LOI] Khong tim thay Docker Desktop. Hay mo Docker Desktop thu cong roi chay lai run.bat.
    pause
    exit /b 1
)

start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
set /a WAIT_COUNT=0

:wait_docker
timeout /t 3 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
set /a WAIT_COUNT+=1
if !WAIT_COUNT! GEQ 30 (
    echo [LOI] Qua thoi gian cho Docker Desktop khoi dong.
    pause
    exit /b 1
)
echo [INFO] Dang cho Docker daemon san sang... (!WAIT_COUNT!/30)
goto wait_docker

:docker_ready
echo [INFO] Docker da san sang. Dang build va khoi chay cac container...
docker compose up --build -d
if errorlevel 1 (
    echo [LOI] Khong the khoi chay docker compose.
    pause
    exit /b 1
)

echo [INFO] Dang cho File API san sang tai http://localhost:3000 ...
set /a API_WAIT=0

:wait_api
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto api_ready
set /a API_WAIT+=1
if !API_WAIT! GEQ 30 (
    echo [CANH BAO] API khoi dong cham, dang mo log de kiem tra...
    goto show_logs
)
timeout /t 2 /nobreak >nul
goto wait_api

:api_ready
echo.
echo [OK] He thong da chay thanh cong!
echo   - Web UI / File API  : http://localhost:3000
echo   - RabbitMQ UI        : http://localhost:15672 (guest / guest)
echo   - PostgreSQL         : localhost:5432 (postgres / postgres, db: file_processor)
echo.
echo   Nhan Ctrl+C de thoat xem log (container van chay nen; dung "docker compose down" de tat).
echo.
start "" "http://localhost:3000"

:show_logs
docker compose logs -f api worker
endlocal
