# PT2VHF CW: atualizador externo. So e chamado depois do SHA-256 conferido e da autorizacao.
# Windows 10/11. Arquivo so em ASCII (o PowerShell 5.1 le na pagina de codigo do sistema).
#
# Espera a ARVORE de processos do app (o Electron tem filhos: GPU, renderer, utilitarios), encerra
# so os filhos do proprio app que nao sairem, roda o instalador NSIS em silencio, grava o resultado
# e sempre reabre o programa. Um atualizador por vez.
param(
    [int]$WaitPid,
    [string]$Package,
    [string]$Destination,
    [string]$Executable,
    [ValidateSet('Setup')][string]$Mode = 'Setup',
    [string]$Version = '',
    [switch]$Detach
)
$ErrorActionPreference = 'Stop'
$resultFile = Join-Path $env:TEMP 'PT2VHF-CW-update-result.txt'
$helperLog = Join-Path $env:TEMP 'PT2VHF-CW-update-helper.log'
$status = 'erro'
$detail = ''
function Write-Step([string]$text) {
    try { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text" | Out-File -FilePath $helperLog -Append -Encoding UTF8 } catch { }
}
if ($Detach) {
    # O app (Electron/Node) encerra junto com ele os processos que abre diretamente. Por isso ele abre
    # este script com -Detach, que so relanca o atualizador como processo independente e sai; o app
    # espera esta etapa terminar antes de fechar.
    $argLine = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`" -WaitPid $WaitPid " +
        "-Package `"$Package`" -Destination `"$Destination`" -Executable `"$Executable`" -Mode $Mode -Version `"$Version`""
    Write-Step "relancando o atualizador como processo independente"
    Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -WindowStyle Hidden
    exit 0
}
Write-Step "inicio: modo=$Mode versao=$Version pid=$WaitPid destino=$Destination exe=$Executable pacote=$Package"

# Um atualizador por vez: o segundo sai sem instalar, sem resultado e sem reabrir; o primeiro reabre o programa.
$updaterMutex = New-Object System.Threading.Mutex($false, 'PT2VHF_CW_Updater')
$owned = $false
try { $owned = $updaterMutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) {
    Write-Step "outro atualizador ja esta rodando; este sai sem instalar"
    exit 0
}

function Get-Descendants([int]$root) {
    # Instantaneo da arvore enquanto o app ainda existe (PIDs dos filhos e netos).
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId)
    $found = New-Object System.Collections.Generic.List[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    $queue.Enqueue($root)
    while ($queue.Count -gt 0) {
        $p = $queue.Dequeue()
        foreach ($c in $all) {
            # O proprio atualizador e filho do app: sem esta exclusao ele se esperaria por 90 s e
            # seria encerrado junto com os filhos do app (o OTA baixava, fechava e nada acontecia).
            if ([int]$c.ProcessId -eq $PID) { continue }
            if ($c.ParentProcessId -eq $p -and -not $found.Contains([int]$c.ProcessId)) {
                $found.Add([int]$c.ProcessId); $queue.Enqueue([int]$c.ProcessId)
            }
        }
    }
    return $found
}

function Wait-Exit([int[]]$pids, [int]$seconds) {
    for ($i = 0; $i -lt $seconds; $i++) {
        $alive = @($pids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
        if ($alive.Count -eq 0) { return @() }
        Start-Sleep -Seconds 1
    }
    return @($pids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
}

function Get-AppProcesses {
    # Copias do programa rodando a partir da pasta instalada (nunca o instalador nem outros programas).
    if (-not $Destination) { return @() }
    return @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and $_.Path.StartsWith($Destination, [System.StringComparison]::OrdinalIgnoreCase) -and
        $_.Name -notlike '*Setup*' -and $_.Name -notlike 'Uninstall*' -and $_.Id -ne $PID
    })
}

function Get-NsisExitMeaning([int]$code) {
    switch ($code) {
        1 { 'instalacao cancelada; o programa pode ainda estar aberto' }
        2 { 'instalador interrompido por erro' }
        default { 'erro desconhecido' }
    }
}

try {
    $children = @(Get-Descendants $WaitPid)
    Write-Step "processos do app a esperar: $((@($WaitPid) + $children) -join ',') (atualizador: $PID)"
    $left = Wait-Exit (@($WaitPid) + $children) 90
    Write-Step "app encerrado; restantes: $($left -join ',')"
    if ($left.Count -gt 0) {
        # Somente processos que eram filhos do app; nunca de outros programas.
        foreach ($id in $left) {
            if ($id -ne $WaitPid -and $id -ne $PID) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
        }
        $left = Wait-Exit $left 15
        if ($left -contains $WaitPid) {
            # A atualizacao ja foi aprovada e conferida: o app antigo travado ao sair e encerrado.
            Write-Step "app nao fechou em 105 s; encerrando o processo $WaitPid"
            Stop-Process -Id $WaitPid -Force -ErrorAction SilentlyContinue
            $left = Wait-Exit @($WaitPid) 15
            if ($left -contains $WaitPid) { throw 'O PT2VHF CW nao fechou a tempo. Feche-o e instale manualmente.' }
        }
    }
    if (-not (Test-Path -LiteralPath $Package -PathType Leaf)) { throw 'Instalador ausente.' }

    # Outras copias abertas (instancia antiga, segundo usuario da mesma sessao) travam os arquivos:
    # pede para fechar, espera 20 s e so entao encerra. O instalador NSIS confere de novo antes de copiar.
    $others = @(Get-AppProcesses)
    if ($others.Count -gt 0) {
        Write-Step "copias abertas: $(($others | ForEach-Object { $_.Id }) -join ',')"
        foreach ($o in $others) { try { $null = $o.CloseMainWindow() } catch { } }
        $still = Wait-Exit @($others | ForEach-Object { $_.Id }) 20
        foreach ($id in $still) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
        if ($still.Count -gt 0) { Start-Sleep -Seconds 2 }
    }

    # Instalador NSIS (electron-builder): /S = silencioso; --updated = atualizacao; --force-run = reabre o
    # programa no fim; /D= precisa ser o ultimo argumento e nao leva aspas.
    $setupArgs = @('/S', '--updated', '--force-run')
    if ($Destination) { $setupArgs += "/D=$Destination" }
    $code = -1
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        Write-Step "instalador: tentativa $attempt"
        # Espera so o processo do instalador: ele reabre o programa no fim, e esperar a arvore inteira
        # deixaria o atualizador parado ate o programa ser fechado.
        $p = Start-Process -FilePath $Package -ArgumentList ($setupArgs -join ' ') -PassThru
        $null = $p.Handle   # guarda o handle para o ExitCode ficar disponivel
        if (-not $p.WaitForExit(1800000)) { throw 'Instalador nao terminou em 30 minutos.' }
        $code = $p.ExitCode
        Write-Step "instalador: codigo $code"
        if ($code -eq 0) { break }
        Start-Sleep -Seconds 5
    }
    if ($code -ne 0) { throw "Instalador terminou com codigo $code ($(Get-NsisExitMeaning $code))." }
    $status = 'ok'
    $detail = "Atualizado para a versao $Version."
} catch {
    $detail = $_.Exception.Message
} finally {
    "$status`n$Version`n$detail" | Out-File -FilePath $resultFile -Encoding UTF8
    Write-Step "resultado: $status $detail"
    # O instalador (--force-run) reabre o programa. Se depois de 15 s nenhuma copia estiver rodando
    # na pasta, o atualizador abre o executavel (antes, se o instalador nao abrisse, nada acontecia).
    $running = $false
    if ($status -eq 'ok' -and $Destination) {
        for ($i = 0; $i -lt 15 -and -not $running; $i++) {
            Start-Sleep -Seconds 1
            $running = @(Get-AppProcesses).Count -gt 0
        }
        Write-Step "programa aberto pelo instalador: $running"
    }
    if (-not $running) {
        $launch = $Executable
        if (-not ($launch -and (Test-Path -LiteralPath $launch)) -and $Destination) {
            $newest = Get-ChildItem -LiteralPath $Destination -Filter 'PT2VHF*.exe' -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -notlike '*Setup*' } |
                Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
            if ($newest) { $launch = $newest }
        }
        if ($launch -and (Test-Path -LiteralPath $launch)) {
            Write-Step "abrindo: $launch"
            Start-Process -FilePath $launch -WorkingDirectory (Split-Path -Parent $launch)
        } else {
            Write-Step "nenhum executavel encontrado para abrir"
        }
    }
}
