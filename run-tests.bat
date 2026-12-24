@echo off
REM Runs the backend checks and writes everything to test-output.txt.
REM Double-click this file; no arguments, no terminal needed.
REM
REM The output file is what Claude reads, so the whole loop is:
REM   double-click  ->  Claude reads test-output.txt  ->  Claude fixes  ->  repeat
REM This keeps CI as a gate rather than a debugger.

setlocal
cd /d "%~dp0backend"

set OUT=%~dp0test-output.txt

echo ============================================================ > "%OUT%"
echo  EnduranceHub local check  %DATE% %TIME%                     >> "%OUT%"
echo ============================================================ >> "%OUT%"

call venv\Scripts\activate.bat 2>nul
if errorlevel 1 (
  echo [FATAL] could not activate backend\venv >> "%OUT%"
  goto :done
)

echo. >> "%OUT%"
echo ---------- installing pinned deps ---------- >> "%OUT%"
python -m pip install -q -r requirements-dev.txt >> "%OUT%" 2>&1
echo exit=%errorlevel% >> "%OUT%"

echo. >> "%OUT%"
echo ---------- ruff ---------- >> "%OUT%"
python -m ruff check . >> "%OUT%" 2>&1
echo exit=%errorlevel% >> "%OUT%"

echo. >> "%OUT%"
echo ---------- pytest ---------- >> "%OUT%"
python -m pytest -q --tb=short >> "%OUT%" 2>&1
echo exit=%errorlevel% >> "%OUT%"

echo. >> "%OUT%"
echo ---------- alembic drift ---------- >> "%OUT%"
python -m alembic check >> "%OUT%" 2>&1
echo exit=%errorlevel% >> "%OUT%"

:done
echo. >> "%OUT%"
echo ============================================================ >> "%OUT%"
echo  done - results above                                        >> "%OUT%"
echo ============================================================ >> "%OUT%"

type "%OUT%"
echo.
echo Results written to test-output.txt
timeout /t 3 >nul
endlocal
