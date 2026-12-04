# Tesla Browser Emulator

A browser-native Tesla in-car touchscreen emulator and automotive web audit workbench hosted at **[teslabrowser.nixfred.com](https://teslabrowser.nixfred.com)** (short alias **[tb.nixfred.com](https://tb.nixfred.com)**).

Built by **Nix** ([nixfred.com](https://nixfred.com) / [@nixfred](https://x.com/nixfred)). MIT Licensed.

> **Disclaimer:** Independent developer tool by Nix. Not affiliated with, endorsed by, or sponsored by Tesla, Inc.

## Features

- **All 6 Tesla Hardware Profiles:**
  - Model 3 / Y MCU2 (Intel Atom, 15.0" `1920x1200`, Driving `1184x920` / Parked `1920x1040`)
  - Model 3 / Y MCU3 (AMD Ryzen, 15.4" `1920x1200`, Driving `1210x936` / Parked `1920x1056`)
  - Model S / X Refresh (17.0" `2200x1300`, Driving `1420x1020` / Parked `2200x1140`)
  - Model S / X Legacy Vertical (17.0" Portrait `1200x1920`, Driving `1200x840` / Parked `1200x1620`)
  - Cybertruck (18.5" Angular MCU3 `2560x1440`, Driving `1660x1140` / Parked `2560x1280`)
  - Rear Passenger Display (8.0"/9.4" `1280x800`, Driving `1280x680` / Parked `1280x740`)
- **Cloudflare Edge Reverse Proxy + Same-Origin Tesla Bridge Shim:**
  - Spoofs authentic Tesla `User-Agent` and `Sec-CH-UA` headers (2026 MCU2/MCU3, 2024 Holiday, legacy `QtCarBrowser`, or Custom UA + safe headers).
  - Works across **Chrome, Brave, and Firefox** with zero browser extensions.
  - One-click **Proxy | Direct** toggle for local dev servers.
- **Multi-Signal Car & MCU Auto-Detection (`/api/detect` + `Car ID` Tab):**
  - Automatically detects which Tesla model, MCU tier (MCU1 Tegra, MCU2 Intel Atom, MCU3 AMD Ryzen), firmware, and Driving/Parked mode you are visiting from using User-Agent, `Sec-CH-UA`, display geometry, CPU/memory hints, and WebGL GPU renderer.
  - Spoofs the complete hardware fingerprint (`screen`, `hardwareConcurrency`, `deviceMemory`, WebGL `UNMASKED_RENDERER_WEBGL`) inside the emulated viewport and provides a 1-click copyable `detectTeslaCar()` JS snippet for developers.
- **Authentic Tesla OS v12/v13 Studio Chrome:**
  - Photorealistic 3D studio renders for each Tesla profile with interactive Lock/Unlock, Open Frunk, Open Trunk/Tonneau, Charge Port, cabin climate stepper, floating 6-icon MediaSession card, and full-color Tesla dock icons.
- **Automotive Dev & UX Audits:**
  - Steering-Wheel Media Simulator (`[` Prev, `Space` Play/Pause, `]` Next, Vol -/+) wired directly to `navigator.mediaSession`.
  - 44px Touch Cursor reticle, CSS `:hover` killer (No-Hover Mode), 60px Tap-Target Overlay, Daytime Glare Wash, and MCU2 Atom 120ms lag/30fps HUD.
  - Header Inspector with parallel **Desktop Chrome vs Tesla UA Diff** check.
  - Automated 0-100 **Tesla Compatibility Scorecard** (Grades A+ through F) with Markdown and JSON export.
  - **Side-by-Side Compare Mode** (Driving vs Parked, Day vs Night, MCU2 vs MCU3) and one-click **PNG Screenshot Export** (bezel on/off + metadata badge).
- **Zero-Scroll Cockpit Layout:** Every control fits on a single `100vw x 100dvh` screen; only the inspector sub-panel scrolls in place.
- **Public Proxy Guardrails:** Strict SSRF IPv4/IPv6/Tailscale/metadata blocklists (re-validated on every redirect hop), GET/HEAD only, stripped cookies/auth, response size caps, per-IP rate limiting, tight iframe sandbox, and `X-Robots-Tag: noindex, nofollow`.

## Local Development

Requires [Bun](https://bun.sh) and [Wrangler](https://developers.cloudflare.com/workers/wrangler/).

```bash
bun install
bun run test          # Build shim + run security & proxy unit tests
bun run typecheck     # Strict TypeScript check
bun run dev           # Local Cloudflare Worker + Static Assets on http://localhost:8788
bun run deploy        # Deploy Worker + Static Assets via Wrangler
```

## License

MIT License. See [LICENSE](./LICENSE).
