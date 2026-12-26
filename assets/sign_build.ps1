# Authenticode-sign build outputs (TPH MEDIA.exe, the setup, the MSI).
#
# Nothing here is required for a normal build: with no certificate in the
# environment the script prints a note and exits 0, so build_exe.bat and
# build_installer.bat keep working unchanged. When a certificate IS configured
# every file is signed AND verified, and a failure stops the build.
#
# Configuration (environment variables, never source code):
#   TPH_SIGN_CERT        path to a .pfx code-signing certificate
#   TPH_SIGN_PASSWORD    its password (optional if the pfx has none)
#   TPH_SIGN_THUMBPRINT  ...or the SHA1 thumbprint of a certificate already
#                        installed in the Windows certificate store
#   TPH_SIGN_TIMESTAMP   RFC 3161 timestamp server
#                        (default: http://timestamp.digicert.com)
#
# Example:
#   $env:TPH_SIGN_CERT = "C:\keys\tph-codesign.pfx"
#   $env:TPH_SIGN_PASSWORD = (Get-Content C:\keys\pfx.pass)
#   .\build_installer.bat
#
# Requires signtool.exe from the Windows SDK (Signing Tools). Microsoft's
# docs: https://learn.microsoft.com/windows/win32/seccrypto/signtool
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]] $Files
)

$ErrorActionPreference = "Stop"

function Find-SignTool {
    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $roots = @(
        "${env:ProgramFiles(x86)}\Windows Kits\10\bin",
        "$env:ProgramFiles\Windows Kits\10\bin"
    )
    foreach ($root in $roots) {
        if (-not (Test-Path $root)) { continue }
        $hit = Get-ChildItem $root -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\' } |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    return $null
}

$cert = $env:TPH_SIGN_CERT
$thumbprint = $env:TPH_SIGN_THUMBPRINT
if (-not $cert -and -not $thumbprint) {
    Write-Host "sign_build: no certificate configured (TPH_SIGN_CERT or TPH_SIGN_THUMBPRINT) - skipping signing."
    exit 0
}
if (-not $Files -or $Files.Count -eq 0) {
    Write-Host "sign_build: nothing to sign."
    exit 0
}

$signTool = Find-SignTool
if (-not $signTool) {
    Write-Error "sign_build: signtool.exe was not found. Install the Windows SDK Signing Tools, or run the build without signing."
    exit 1
}

$timestamp = if ($env:TPH_SIGN_TIMESTAMP) { $env:TPH_SIGN_TIMESTAMP } else { "http://timestamp.digicert.com" }

foreach ($file in $Files) {
    if (-not (Test-Path $file)) {
        Write-Error "sign_build: $file does not exist."
        exit 1
    }
    $signArgs = @("sign", "/fd", "SHA256", "/tr", $timestamp, "/td", "SHA256", "/v")
    if ($thumbprint) {
        $signArgs += @("/sha1", $thumbprint)
    } else {
        $signArgs += @("/f", $cert)
        if ($env:TPH_SIGN_PASSWORD) { $signArgs += @("/p", $env:TPH_SIGN_PASSWORD) }
    }
    $signArgs += $file
    & $signTool @signArgs
    if ($LASTEXITCODE -ne 0) {
        Write-Error "sign_build: signing failed for $file"
        exit $LASTEXITCODE
    }
    & $signTool verify /pa /v $file
    if ($LASTEXITCODE -ne 0) {
        Write-Error "sign_build: signature verification failed for $file"
        exit 1
    }
    Write-Host "sign_build: signed and verified $file"
}
exit 0
