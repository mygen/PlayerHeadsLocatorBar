# 2.1.0

### New

- **Compass letters.** Turn on **Compass letters** when you build your pack and N, E, S and W appear on the locator bar, sliding along as you turn, so the bar doubles as a compass. Thanks to the player who asked for it.
- **Four letter styles** to pick from on the site: Classic (north in red), White, Gold and Tiles. The preview bar shows the one you've chosen.

### Notes

- Compass letters are off unless you switch them on. To add them to a pack you already have, upload it to locatorbar.mygen.co.uk, tick **Compass letters** and download it again.
- The letters show for everyone, whatever they've picked with `/phlb:heads`.
- Still needs Minecraft Bedrock **1.26.40** or newer, with no experimental toggles.

# 2.0.1

### New

- **A fresh new website.** locatorbar.mygen.co.uk has a new look, matching mygen.co.uk.
- **Everything happens in your browser now.** Heads come straight from minecraftrender.com and your pack is built right on the page, so it's quicker and there's nothing to wait on.

### Notes

- The add-on itself works exactly as before. Packs built from now on are version 2.0.1; there's no need to rebuild an existing pack.
- Can't find a player? Point them at **BedrockGo.com**: one quick join and they'll show up.

# 2.0.0

Initial public release.

### What it does

- **Player heads on the locator bar.** Every player online gets a waypoint on everyone else's locator bar showing their face, rendered from their current skin or Character Creator persona. Anyone not in the pack shows a fallback (Steve, Alex or a plain dot — your choice).
- **Heads shrink with distance.** Four size steps spread over a range you set (default 256 blocks), so a far-off crowd doesn't fill the bar with full-size faces. Can be switched off.
- **Vanilla dots switched off automatically**, so heads don't double up with them.
- **Visibility rules** — sneaking, invisible and dead players, and spectators, are hidden by default like vanilla; each can be shown instead.
- **`/phlb:heads on | dots | off`** — every player picks how *their own* bar shows other people: heads, plain dots, or nothing. No cheats needed (achievements stay on), and the choice is remembered when they rejoin.
- **Runs entirely on the host.** Only the world owner or realm needs the pack; everyone who joins sees the heads.

### The generator — locatorbar.mygen.co.uk

- Add players by gamertag, one at a time or a whole list at once.
- Upload a 64×64 skin PNG for anyone the render service can't find.
- **Import from a Player Heads pack** — drop your BedrockPlayerHeads `.mcaddon` in and we take the player list from it.
- Upload a pack you built here to add or remove players, refresh every head from current skins in one click, and re-download. Same pack as far as Minecraft is concerned, so it updates in place.
- Live preview on a real in-game HUD as you build.

### Notes

- Needs Minecraft Bedrock **1.26.40** or newer. No experimental toggles required.
- Head icons are drawn at the size of a vanilla locator dot — that's the engine's maximum. Textures are cropped tight so the face uses every pixel.
