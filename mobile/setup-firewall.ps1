# Run this script ONCE as Administrator to allow Expo/Metro through Windows Firewall.
# Right-click this file -> "Run with PowerShell" (as Administrator)

$ruleName = "Expo Metro Bundler"

if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) {
    Write-Host "Firewall rule '$ruleName' already exists." -ForegroundColor Yellow
} else {
    New-NetFirewallRule `
        -DisplayName $ruleName `
        -Direction Inbound `
        -Protocol TCP `
        -LocalPort 8000,8081,8082,19000,19001,19002 `
        -Action Allow `
        -Profile Any
    Write-Host "Firewall rule '$ruleName' created successfully." -ForegroundColor Green
}

Write-Host "`nDone. You can now run 'npx expo start -c' and scan the QR code with Expo Go." -ForegroundColor Cyan
pause
