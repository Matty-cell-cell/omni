# Try OMNI on your phone (server on your own computer)

This runs the whole OMNI server on your computer and lets a phone on the same Wi-Fi use it. It's for trying OMNI out. The computer has to stay on, and it only works on that Wi-Fi. For an OMNI anyone can reach from anywhere, see [DEPLOYMENT.md](DEPLOYMENT.md).

Commands are for Windows (PowerShell). On a Mac or Linux they're the same, apart from installing the tools in step 1.

## 1. Install the tools (once)

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e
winget install --id Docker.DockerDesktop -e
```

- Windows asks you to approve each installer.
- Docker Desktop needs WSL 2. If Docker asks for it, run `wsl --install` in an administrator PowerShell and restart.
- Open Docker Desktop once and wait until it says it's running.
- Close and reopen PowerShell afterwards, so the new commands are found.

## 2. Get the code and write the settings

```powershell
git clone https://github.com/Matty-cell-cell/omni
cd omni
npm run setup:local
```

`setup:local` writes `.env` with new random passwords and your computer's Wi-Fi address, and prints the address it chose. If you have several network adapters and it picked the wrong one, check the "IPv4 Address" of your Wi-Fi adapter in `ipconfig`, then fix it like this. Only the addresses change; the passwords stay.

```powershell
npm run setup:local -- --ip 192.168.1.20
```

## 3. Start the server

```powershell
docker compose up -d --build
```

The first time takes a few minutes while it builds. Then open `http://<your address>:4000/health` in a browser on the computer. It should show `"ok":true` and `"voice":true`.

## 4. Start the app server

```powershell
npm install
npm run web -w @omni/mobile
```

- `npm install` takes a few minutes the first time.
- The second command keeps running. Leave that window open.
- It opens OMNI in the computer's browser. Voice works there too, because browsers allow the microphone on `localhost`.

If Windows Firewall asks about **Node.js** or **Docker**, choose **Allow** for **private networks**. Otherwise the phone can't connect.

## 5. Open it on your phone

On the phone, on the same Wi-Fi, open `http://<your address>:8081` in the browser and create an account.

Everything works this way except voice and video. Phone browsers only allow the microphone on https sites, and this local setup is plain http.

## 6. The installed app, with voice (Android)

The installed app needs a "development build", because voice uses native code that the Expo Go app doesn't include. Expo builds it in the cloud; you need a free Expo account.

```powershell
npm install -g eas-cli
cd apps/mobile
eas login
eas build:configure
eas build -p android --profile development
```

- For `eas build:configure`, choose Android (or All), and accept creating the project.
- When the build finishes, open the link it gives you on the phone and install the APK. Allow installing from this source when Android asks.
- Then, back in the `omni` folder on the computer, run `npm run dev:mobile` and leave it running.
- Open OMNI on the phone. It lists the computer's development server, or you can enter `http://<your address>:8081`.

**iPhone:** this needs a Mac with Xcode. Plug the iPhone in, turn on Developer Mode, and run `npx expo run:ios --device` in `apps/mobile`. A free Apple ID works, but the app has to be reinstalled every 7 days. Allow "Local Network" when the app asks.

## Everyday use

- Start: open Docker Desktop, then run `npm run web -w @omni/mobile` (or `npm run dev:mobile` for the installed app) in the `omni` folder.
- Stop the server: `docker compose stop`. Messages and uploads are kept for next time.
- Delete everything and start fresh: `docker compose down -v`, then delete `.env` and run `npm run setup:local` again.

## If something doesn't work

| Problem | Fix |
|---|---|
| The phone can't open the page | Same Wi-Fi? Firewall allowed for private networks? Right address (step 2)? Some guest and public Wi-Fi networks block devices from reaching each other. |
| The page opens but says it can't reach the server | `docker compose ps` should list `server` as healthy. `docker compose logs server` shows why if not. |
| Voice says it isn't set up | `/health` should show `"voice":true`. If it's false, `.env` is missing the `LIVEKIT_` values: run `npm run setup:local -- --ip <address>` and `docker compose up -d`. |
| Voice connects but nobody can hear anyone | `LIVEKIT_NODE_IP` in `.env` must be the computer's Wi-Fi address, and UDP ports 50000–50100 must be allowed through the firewall. |
| The address changed (new Wi-Fi, router restart) | `npm run setup:local -- --ip <new address>`, then `docker compose up -d`. |
