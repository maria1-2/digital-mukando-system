# Mukando Digital System â€” Mobile (React Native / Expo)

## Setup

### Prerequisites
- Node.js 18+
- pnpm
- Expo Go app on your phone

### Installation
```bash
npm install -g expo-cli
pnpm install
```

### Start development
```bash
pnpm start
```

## Build APK For Phone Installation

Use EAS Build to generate an installable Android APK.

### One-time setup
```bash
npx --yes eas-cli@latest login
npx --yes eas-cli@latest build:configure
```

### Build installable APK (internal/preview)
```bash
pnpm build:apk
```

### Build Play Store bundle (AAB)
```bash
pnpm build:aab
```

After the APK build completes, EAS returns a download URL and QR code. Open that link on the phone and install the APK.

If Android blocks install, enable "Install unknown apps" for the browser/file manager you used to download the APK.

### Backend API URL
Set `EXPO_PUBLIC_API_URL` to your Django server, for example:
```bash
EXPO_PUBLIC_API_URL=http://192.168.1.50:8000/api
```

Use your PC's LAN IP when testing on a physical phone with Expo Go. Use `127.0.0.1` only on an emulator running on the same machine.

Make sure Django is started with `python manage.py runserver 0.0.0.0:8000`, not the default localhost binding, or the phone will not be able to reach the authentication server.

Scan the QR code with Expo Go on your phone.

If Expo Go shows `java.io.IOException: Failed to download remote update`:
- Use `pnpm start` (tunnel) or `pnpm run dev:lan` for device testing.
- Avoid `--localhost` unless running an emulator on the same computer.
- Ensure the phone has internet (tunnel) or is on the same Wi-Fi network (LAN).
- If LAN starts as `exp://127.0.0.1:8081`, force your PC LAN IP in PowerShell:
	```powershell
	$env:REACT_NATIVE_PACKAGER_HOSTNAME='192.168.26.24'
	npx expo start --lan --clear
	```

## Screens

- **Login / Register / Forgot Password** â€” Authentication
- **Home Dashboard** â€” Balance, quick actions, recent activity
- **Contribute** â€” Make monthly contribution
- **Loan Request** â€” Submit loan application
- **Repay** â€” Repay active loans
- **Statements** â€” Transaction history
- **Notifications** â€” All alerts
- **Profile** â€” Account info & logout
- **Admin Panel** â€” Manage members, approve loans, investment records


## Design

- Primary color: Deep Emerald (#0d6e4a)
- Accent: Gold (#d4af37)
- Font: Inter (400/500/600/700)
- Target: iOS & Android via Expo Go

