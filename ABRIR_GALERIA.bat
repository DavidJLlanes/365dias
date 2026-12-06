@echo off
setlocal
cd /d "%~dp0"

echo Iniciando servidor 365Fotos.es en http://127.0.0.1:8080 ...
echo Panel de subida (/admin): http://127.0.0.1:8080/admin
start "" "http://127.0.0.1:8080"

where node >nul 2>nul
if %errorlevel%==0 (
  node server.mjs
  goto :eof
)

echo Node.js no encontrado. Se inicia modo solo lectura: /admin NO funcionara.
where python >nul 2>nul
if %errorlevel%==0 (
  python -m http.server 8080 --bind 127.0.0.1
  goto :eof
)

echo No se encontro Node.js ni Python para iniciar el servidor local.
pause
