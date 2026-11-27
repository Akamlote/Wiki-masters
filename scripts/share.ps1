$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$projectRoot = Split-Path -Parent $PSScriptRoot
$sharePort = 0
$serverProcess = $null
$tunnelProcess = $null
$logRoot = Join-Path $env:TEMP "wiki-wonders-share"
$null = New-Item -ItemType Directory -Force -Path $logRoot
$serverOut = Join-Path $logRoot "server-$PID.out.log"
$serverErr = Join-Path $logRoot "server-$PID.err.log"
$tunnelOut = Join-Path $logRoot "tunnel-$PID.out.log"
$tunnelErr = Join-Path $logRoot "tunnel-$PID.err.log"

function Stop-ChildProcess($child) {
    if ($null -ne $child -and -not $child.HasExited) {
        Stop-Process -Id $child.Id
        $child.WaitForExit()
    }
}

try {
    Push-Location $projectRoot
    try {
        $nodeVersionText = & node -p "process.versions.node"
        $nodeVersion = [version]$nodeVersionText
        if ($nodeVersion.Major -lt 22) {
            throw "Node.js 22 ou plus recent est requis. Version detectee : $nodeVersionText"
        }

        if (-not (Test-Path (Join-Path $projectRoot "node_modules\vite\bin\vite.js"))) {
            Write-Host "Installation des dependances du site..."
            & npm install
            if ($LASTEXITCODE -ne 0) { throw "npm install a echoue." }
        }

        Write-Host "Preparation de la version partagee..."
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "La compilation du site a echoue." }

        $cloudflared = Join-Path $env:LOCALAPPDATA "WikiWonders\cloudflared.exe"
        if (-not (Test-Path $cloudflared)) {
            $cloudflaredDirectory = Split-Path -Parent $cloudflared
            $null = New-Item -ItemType Directory -Force -Path $cloudflaredDirectory
            Write-Host "Telechargement de Cloudflare Tunnel depuis son depot officiel..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $release = Invoke-RestMethod `
                -Uri "https://api.github.com/repos/cloudflare/cloudflared/releases/latest" `
                -Headers @{ "User-Agent" = "Wiki-Wonders" }
            $releaseAsset = $release.assets | Where-Object { $_.name -eq "cloudflared-windows-amd64.exe" } | Select-Object -First 1
            if (-not $releaseAsset -or $releaseAsset.digest -notmatch "^sha256:([0-9a-f]{64})$") {
                throw "La derniere version de Cloudflare Tunnel ne fournit pas de checksum SHA-256 verifiable."
            }
            $expectedHash = $Matches[1]
            Invoke-WebRequest `
                -Uri $releaseAsset.browser_download_url `
                -OutFile $cloudflared `
                -UseBasicParsing
            $downloadHash = (Get-FileHash -Path $cloudflared -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($downloadHash -ne $expectedHash) {
                Remove-Item -LiteralPath $cloudflared -Force
                throw "Le checksum du telechargement Cloudflare ne correspond pas. Le fichier invalide a ete supprime."
            }
        }

        $version = & $cloudflared --version 2>&1
        if ($LASTEXITCODE -ne 0) { throw "Cloudflare Tunnel ne peut pas etre execute : $version" }

        $cloudflaredConfigs = @(
            (Join-Path $env:USERPROFILE ".cloudflared\config.yaml"),
            (Join-Path $env:USERPROFILE ".cloudflared\config.yml")
        )
        $existingConfig = $cloudflaredConfigs | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($existingConfig) {
            throw "Cloudflare Quick Tunnel ne fonctionne pas avec un fichier de configuration existant. Renomme temporairement '$existingConfig' puis relance."
        }

        $node = (Get-Command node -ErrorAction Stop).Source
        $serverReady = $false
        for ($startAttempt = 0; $startAttempt -lt 5 -and -not $serverReady; $startAttempt++) {
            $portProbe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
            $portProbe.Start()
            $sharePort = ([System.Net.IPEndPoint]$portProbe.LocalEndpoint).Port
            $portProbe.Stop()

            $serverOut = Join-Path $logRoot "server-$PID-$startAttempt.out.log"
            $serverErr = Join-Path $logRoot "server-$PID-$startAttempt.err.log"
            $serverProcess = Start-Process `
                -FilePath $node `
                -ArgumentList "`"$projectRoot\server.js`" --production --port=$sharePort" `
                -WorkingDirectory $projectRoot `
                -PassThru `
                -WindowStyle Hidden `
                -RedirectStandardOutput $serverOut `
                -RedirectStandardError $serverErr

            for ($attempt = 0; $attempt -lt 40; $attempt++) {
                if ($serverProcess.HasExited) {
                    $details = Get-Content $serverErr -Raw -ErrorAction SilentlyContinue
                    if ($details -match "EADDRINUSE" -and $startAttempt -lt 4) {
                        Write-Host "Le port $sharePort vient d'etre pris ; nouvel essai sur un autre port..."
                        $serverProcess = $null
                        break
                    }
                    throw "Le serveur local s'est arrete. $details"
                }
                try {
                    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$sharePort/api/health" -TimeoutSec 2
                    if ($health.ok) {
                        $serverReady = $true
                        break
                    }
                } catch {
                    Start-Sleep -Milliseconds 500
                }
            }
            if (-not $serverReady -and $null -ne $serverProcess -and -not $serverProcess.HasExited) {
                Stop-ChildProcess $serverProcess
                $serverProcess = $null
            }
        }
        if (-not $serverReady) { throw "Le serveur local ne repond pas apres plusieurs tentatives sur des ports disponibles." }

        $tunnelProcess = Start-Process `
            -FilePath $cloudflared `
            -ArgumentList @("tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:$sharePort") `
            -PassThru `
            -WindowStyle Hidden `
            -RedirectStandardOutput $tunnelOut `
            -RedirectStandardError $tunnelErr

        $shareUrl = ""
        $deadline = (Get-Date).AddSeconds(120)
        while ((Get-Date) -lt $deadline -and -not $tunnelProcess.HasExited -and -not $shareUrl) {
            foreach ($logFile in @($tunnelOut, $tunnelErr)) {
                if (Test-Path $logFile) {
                    $logText = Get-Content -LiteralPath $logFile -Raw -ErrorAction SilentlyContinue
                    if ($null -eq $logText) { $logText = "" }
                    $match = [regex]::Match([string]$logText, "https://[a-z0-9-]+\.trycloudflare\.com")
                    if ($match.Success) {
                        $shareUrl = $match.Value
                        break
                    }
                }
            }
            if (-not $shareUrl) { Start-Sleep -Milliseconds 500 }
        }
        if (-not $shareUrl) {
            $logContents = foreach ($logFile in @($tunnelOut, $tunnelErr)) {
                if (Test-Path $logFile) {
                    $text = Get-Content -LiteralPath $logFile -Raw -ErrorAction SilentlyContinue
                    if ($null -ne $text) { $text }
                }
            }
            $details = (@($logContents) -join [Environment]::NewLine)
            if (-not $details) { $details = "Aucun journal Cloudflare disponible." }
            throw "Cloudflare Tunnel n'a pas fourni de lien. Verifiez votre connexion Internet. $details"
        }

        Write-Host ""
        Write-Host "Ton site est accessible ici :"
        Write-Host $shareUrl -ForegroundColor Green
        Write-Host ""
        Write-Host "Envoie ce lien a ton ami. Garde cette fenetre ouverte et ton PC allume."
        Write-Host "Le lien temporaire changera au prochain lancement. Ctrl+C pour arreter le partage."
        Start-Process $shareUrl

        while (-not $tunnelProcess.HasExited -and -not $serverProcess.HasExited) {
            Start-Sleep -Seconds 1
        }
        if ($tunnelProcess.HasExited -and -not $serverProcess.HasExited) {
            throw "Le tunnel Cloudflare s'est arrete."
        }
    } finally {
        Pop-Location
    }
} catch {
    Write-Host ""
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    Stop-ChildProcess $tunnelProcess
    Stop-ChildProcess $serverProcess
}
