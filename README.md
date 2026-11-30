# FISHING RUN

A first-person voxel fishing game on a wooden pier over a wide blue sea.

The water is full of fish. Cast the line, watch the bobber, and hold to reel.
Land **10 fish before the 5:00 timer runs out**. Most are common, some are rare
and quick, and one golden legendary koi is circling just off the pier.

**Play in the browser:** <https://slothanabot.github.io/fishing-run-b/>

[![Make Minecraft (with a twist!)](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/competitions/make-minecraft-01?ref=x15bjha9)
[![FISHING RUN rank](https://make.fun/badge/make-minecraft-01/slothanabot/fishing-run-b/rank.svg)](https://make.fun/competitions/make-minecraft-01?ref=x15bjha9)
[![FISHING RUN reward](https://make.fun/badge/make-minecraft-01/slothanabot/fishing-run-b/reward.svg)](https://make.fun/competitions/make-minecraft-01?ref=x15bjha9)

## Screenshots

![The sea full of fish, seen from the pier](screenshots/1-hero.jpg)

![A bite — the bobber dips, the splash ring opens, and the reel bar is ready](screenshots/2-play.jpg)

![The win screen: 10 of 10 fish and 1:27 left on the clock](screenshots/3-win.jpg)

## The twist

The voxel world is mostly underwater. You do not mine blocks here — you read
the water. Fish move as blocky schools under the surface; the bobber is the only
block you get to place, and the school under it decides whether the next catch
is a quick rare or the golden koi.

## Run it

```
node serve.ts
```

Then open <http://localhost:8080> in a desktop browser. The game is plain static
files under `game/`: no build step, no network requests, and the only library is
the vendored three.js build in `game/vendor/`.

To hand the entry in locally:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

That copies `game/` and `screenshots/` into `out/` and writes
`out/dossier.json`.

## Controls

| Input | Action |
| --- | --- |
| Mouse | Look around |
| Click | Cast the line |
| Click + hold | Reel in a biting fish |
| R | Restart the run |
| M | Mute or unmute sound |

## Rules

- **Goal:** catch 10 fish before the timer reaches 0:00.
- **Fail:** the timer runs out first.
- **Bite:** the bobber dips, a splash ring opens, an exclamation mark pops up
  and a chime plays. Click and hold before the bite window closes.
- **Reel:** hold to fill the reel bar. Let go and the fish pulls back.
- **Catch table:** common fish are small and forgiving; rare fish are bigger
  and their bite window is much shorter; the golden tide koi is the legendary
  catch.

## Entry

Make Minecraft (with a twist!) — competition `make-minecraft-01` on make.fun.

Referral code: **x15bjha9** — <https://make.fun/?ref=x15bjha9>

## Licence

MIT. See [LICENSE](LICENSE).
