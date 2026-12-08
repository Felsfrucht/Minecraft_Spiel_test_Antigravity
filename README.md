# Minecraft Web

Eine vollständig offline-fähige 3D-Voxel-Sandbox im Browser (**TypeScript + Vite + Three.js + WebGL 2.0**) mit strikter Trennung zwischen deterministischer **20-TPS-Simulation** (`src/sim/`) und Rendering (`src/render/`).

An offline-capable 3D voxel sandbox in the browser (**TypeScript + Vite + Three.js + WebGL 2.0**) with strict separation between the deterministic **20 TPS simulation** (`src/sim/`) and rendering (`src/render/`).

---

## Überblick / Overview

- **Architektur / Architecture**: Deterministische 20-TPS-Spiellogik (`50 ms`/Tick) getrennt von Three.js-WebGL-2.0-Darstellung und Web-Worker-Chunk-Generierung / Greedy-Meshing.
- **100 % Offline-Assets**: Prozedural generierter `16×16`-Pixel-Art-Textur-Atlas (`NearestFilter`, Vertex Ambient Occlusion, gerichtete Schattierung) sowie prozedurale WebAudio-Klangsynthese.
- **Sprache / Localization (`i18n`)**: Zentral verwaltet in `src/i18n/` – Deutsch (`de`) als Standard, live umschaltbar auf Englisch (`en`) ohne Neustart der Simulation.
- **Einzelspieler & Speichern / Singleplayer & Persistence**: Lokale Speicherung über IndexedDB (Metadaten, Spielerzustand, veränderte Chunks) sowie Export/Import als Welt-Datei (JSON).
- **Sichtweite / Render Distance**: Standard `6` Chunks, im Menü einstellbar von `4` bis `16` Chunks.

---

## Startanleitung / Getting Started

### Voraussetzungen / Prerequisites
- **Node.js** `>= 20.19` (empfohlen / recommended: `22+`) und **npm**

### Installation
```bash
# Standardinstallation / Standard install:
npm install

# Falls ein vorinstalliertes Playwright-Chromium-Binary wiederverwendet wird:
# When reusing a preinstalled Playwright Chromium binary:
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install
```

### Entwicklung & Produktion / Development & Production
```bash
# Entwicklungsserver starten / Start Vite dev server
npm run dev

# Produktions-Build erstellen / Build for production
npm run build

# Produktions-Build lokal bereitstellen / Preview production build (http://127.0.0.1:4173)
npm run preview
```

### Optionale URL-Parameter / Optional URL Query Flags
| Parameter | Werte / Values | Beschreibung (DE) | Description (EN) |
|---|---|---|---|
| `?rd=` | `4`–`16` (Standard `6`) | Sichtweite in Chunks festlegen | Set render distance in chunks |
| `?dpr=` | z. B. `1` | Device Pixel Ratio begrenzen | Clamp device pixel ratio |
| `?seed=` | Zahl oder Text / number or string | Start-Seed der Welt setzen | Set initial world seed |
| `?lang=` | `de` \| `en` | UI-Sprache beim Start wählen | Select initial UI language |
| `?autostart=` | `1` | Direkt eine Welt starten | Auto-start directly into a world |

Beispiel / Example: `http://127.0.0.1:4173/?rd=4&dpr=1&seed=42&lang=de&autostart=1`

---

## Steuerung / Controls

| Taste / Input | Aktion (Deutsch) | Action (English) |
|---|---|---|
| `W` `A` `S` `D` | Bewegen (Vorwärts, Links, Rückwärts, Rechts) | Move (Forward, Left, Backward, Right) |
| `Space` (`Leertaste`) | Springen / Schwimmen / Fliegen hoch (Doppeltipp im Kreativmodus: Fliegen umschalten) | Jump / Swim / Fly up (double-tap toggles Creative flight) |
| `Shift` | Schleichen (verhindert Kantensturz, erlaubt Platzieren auf interaktiven Blöcken) / Fliegen runter | Sneak (edge clamp, place onto interactive blocks) / Fly down |
| `Ctrl` (`Strg`) | Sprinten (erfordert Hunger > 6) | Sprint (requires hunger > 6) |
| `Left Click` (`Linksklick`) | Block abbauen (gedrückt halten; Kreativ sofort) / Nahkampfangriff | Mine block (hold; Creative instant) / Melee attack |
| `Right Click` (`Rechtsklick`) | Block platzieren / mit Block interagieren / Item benutzen & Schild | Place block / interact / use item & raise shield |
| `1`–`9` / `Scroll` (`Mausrad`) | Hotbar-Slot auswählen | Select hotbar slot |
| `E` | Inventar öffnen / schließen | Open / close inventory |
| `T` | Chat öffnen | Open chat |
| `/` | Befehlszeile mit `/` öffnen | Open chat console prefixed with `/` |
| `F3` | Diagnose-Overlay umschalten (FPS, TPS, XYZ, Blickrichtung, Biom, Licht, Chunks) | Toggle debug overlay (FPS, TPS, XYZ, facing, biome, light, chunks) |
| `F5` | Kamera-Perspektive wechseln (1. Person → 3. Person hinten → 3. Person vorne) | Cycle camera perspective (1st → 3rd back → 3rd front) |
| `ESC` | Pause-Menü öffnen / schließen (pausiert Simulation) & Pointer Lock lösen | Toggle pause menu (pauses simulation) & release pointer lock |

> **Hinweis / Note**: Falls Pointer Lock nicht aktiv ist (z. B. im Headless-Browser), funktioniert die Blicksteuerung zusätzlich per Mausziehen oder Pfeiltasten. / When Pointer Lock is inactive (e.g. headless browser), mouse drag and arrow keys also control camera look.

---

## Slash-Commands / Befehle

| Befehl / Command | Beschreibung (Deutsch) | Description (English) |
|---|---|---|
| `/gamemode <survival\|hardcore\|creative\|adventure\|spectator>` | Spielmodus umschalten | Switch player game mode |
| `/tp <x> <y> <z>` | Spieler teleportieren (inkl. relativer `~`-Koordinaten) | Teleport player (supports relative `~` coordinates) |
| `/give <item> [count]` | Gegenstand oder Block ins Inventar geben | Give item or block into inventory |
| `/time <set\|add\|query> <value>` | Weltzeit setzen, verschieben oder abfragen (`day`, `noon`, `sunset`, `night`, `midnight`, Ticks) | Set, add, or query world time |
| `/weather <clear\|rain\|thunder>` | Globales Wetter ändern | Change global weather |
| `/seed` | Aktuellen Welt-Seed im Chat ausgeben | Print current world seed |
| `/help` | Verfügbare Befehle auflisten | List available commands |

---

## Tests & Qualitätssicherung / Testing & Quality Gates

```bash
# Vollständiges Quality-Gate (Typecheck + Lint + Unit-Tests + Build)
# Full quality gate (typecheck + lint + unit tests + build)
npm run check

# Einzelne Prüfungen / Individual checks:
npm run typecheck    # TypeScript strikte Typprüfung (tsc --noEmit)
npm run lint         # ESLint 10 inkl. Reinheitsregeln für src/sim/
npm run test:unit    # Vitest Unit-Tests (tests/unit/**/*.test.ts)
npm run build        # Vite Produktions-Build nach dist/

# Browser-E2E-Tests (Playwright + Chromium WebGL2 SwiftShader)
# Browser E2E smoke tests:
npm run test:e2e
```

---

## Lizenz / License

Veröffentlicht unter der **MIT-Lizenz** – siehe [`LICENSE`](LICENSE) (`Copyright (c) 2026 Felsfrucht`).  
Released under the **MIT License** – see [`LICENSE`](LICENSE) (`Copyright (c) 2026 Felsfrucht`).
