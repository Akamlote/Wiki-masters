@echo off
cd /d "%~dp0"
if not exist "node_modules\vite\bin\vite.js" (
    echo Installation des dependances...
    call npm install
    if errorlevel 1 (
        echo Echec de l'installation des dependances.
        pause
        exit /b 1
    )
)
echo.
echo Wiki Wonders sera toujours disponible sur http://localhost:5173/
echo Utilisez cette meme adresse a chaque lancement pour retrouver votre compte et votre collection.
echo Si le port 5173 est deja utilise, fermez l'autre serveur Wiki Wonders puis relancez ce fichier.
echo.
curl --silent --fail http://localhost:5173/api/health | findstr /I /C:"version2" >nul
if not errorlevel 1 (
    echo Un serveur Wiki Wonders utilise deja le port fixe. Ouverture de la session existante...
    start "" "http://localhost:5173/"
    exit /b 0
)
curl --silent --fail http://localhost:5173/api/health | findstr /I /C:"""ok"":true" >nul
if not errorlevel 1 (
    echo Une ancienne version de Wiki Wonders utilise deja le port 5173.
    echo Fermez sa fenetre de serveur puis relancez start.bat pour charger les dernieres fonctions.
    pause
    exit /b 1
)
call npm run dev -- --host localhost --port 5173 --strictPort --open
if errorlevel 1 (
    echo.
    echo Impossible de demarrer Wiki Wonders sur le port fixe 5173.
    echo Le port est peut-etre deja utilise ; fermez l'autre fenetre Vite du projet puis relancez start.bat.
)
pause
