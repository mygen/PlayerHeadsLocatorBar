# Player Heads Locator Bar

**Put your friends' faces on the locator bar.**

Minecraft Bedrock's locator bar shows a coloured dot for every player in your world. This addon replaces those dots with each player's actual head — rendered from their skin or Character Creator character — so you can see *who* is over there, not just *that someone* is.

You build your own pack at **[locatorbar.mygen.co.uk](https://locatorbar.mygen.co.uk)** with the players you want in it. No coding, no file editing.

Got the [Player Heads](https://playerheads.mygen.co.uk) addon already? You can import its player list straight into this one.

---

## Building your pack

1. Go to **[locatorbar.mygen.co.uk](https://locatorbar.mygen.co.uk)**.
2. Type a player's **Xbox gamertag** and click **Add Player**. Their head appears in the list and on the preview bar. Use **Add several at once** to paste a whole list, one name per line.
3. Repeat for everyone on your world or realm.
4. Pick your options (see below) and click **Download .mcaddon**.

The name must match the player's in-game name (capitalisation doesn't matter), otherwise their head won't be matched when they join.

### Can't find a player?

Heads are rendered by [minecraftrender.com](https://minecraftrender.com) from the player's gamertag. If a player can't be found:

- Ask them to join **[BedrockGo.com](https://bedrockgo.com)** once — that makes them findable.
- Or use **Upload a skin file**: type their gamertag, drop in a 64×64 skin PNG, done.

### Options

| Option | What it does |
| --- | --- |
| **Players not in this pack** | What anyone who joins but isn't in your list looks like: Steve, Alex, or a plain dot. |
| **Shrink heads with distance** | Far-away players show as smaller heads. Set the distance at which they reach the smallest size (default 256 blocks). |
| **Show sneaking / invisible / dead players, spectators** | Vanilla hides these. Turn any of them on to always show them. |
| **Compass letters** | Shows N, E, S and W on the bar, so it doubles as a compass. Pick the letter style: Classic (north in red), White, Gold or Tiles. Off by default. |
| **Let players choose** | Adds a `/phlb:heads` command so each player can decide what their own bar shows (see below). |

---

## Installing the addon

1. Open the downloaded `.mcaddon` file. Minecraft imports it automatically.
2. Create a new world, or edit an existing one.
3. Go to **Behavior Packs** and activate **Player Heads Locator Bar**. The resource pack is linked and switches itself on.
4. Play. Heads appear on the locator bar as soon as another player is in the world.

**Realms:** add the pack to the realm's world the same way. Only the host or realm needs the pack — everyone who joins sees the heads.

Requires Minecraft Bedrock **1.26.40** or newer. No experimental toggles.

---

## In the game

- Every other player shows on your locator bar as their head. People in your pack show their real face; anyone else shows the fallback you picked.
- Heads shrink as players get further away (if you left that on).
- The vanilla dots are switched off automatically so they don't double up.
- If the pack was built with **Compass letters** on, N, E, S and W sit on the bar and slide along as you turn.

### Choosing what you see: `/phlb:heads`

If the pack was built with **Let players choose** on, anyone can type in chat:

| Command | Effect |
| --- | --- |
| `/phlb:heads on` | Show player heads (default) |
| `/phlb:heads dots` | Show plain dots instead, like vanilla |
| `/phlb:heads off` | Hide other players from your bar entirely |

It only changes *your* bar, it doesn't need cheats enabled, and it's remembered next time you join.

---

## Updating your pack

Players come and go, and skins change. To update:

1. Go back to [locatorbar.mygen.co.uk](https://locatorbar.mygen.co.uk) and drop your existing `.mcaddon` on the upload area.
2. Add or remove players. Click **Refresh all heads** to re-render everyone from their current skin, or the ↻ on a single head.
3. Download again.

The new file is the *same pack* with a higher version number, so Minecraft updates it in place — activate it in the world and the old one is replaced. No need to remove anything first.

---

## Questions

**Someone is showing as Steve.** They aren't in your pack (or their name is spelt differently). Add them and rebuild.

**Heads are tiny.** They're drawn at the size of a vanilla locator dot — that's the maximum the game allows. The textures are cropped tight so the face fills the whole icon.

**Do other players need the pack?** No. It runs on whoever is hosting (or the realm).

**Does it work on Java?** No — it's a Bedrock addon.

---

Made by [MyGen Gaming](https://mygen.co.uk). Head renders by [minecraftrender.com](https://minecraftrender.com). Licensed [CC BY-NC-SA 4.0](LICENSE).

*Developers: the generator is a static site in [`web/`](web/) that runs entirely in the browser: heads come straight from minecraftrender.com and the pack is built and zipped on the page. See [`web/js/templates.js`](web/js/templates.js) for the addon script that gets generated. To try it locally, serve `web/` with any static server (e.g. `python -m http.server` inside `web/`).*

### Deploying

Live at https://locatorbar.mygen.co.uk, deployed with myGen-Ops (app `locatorbar`, a `manager: "static"` site): `ops deploy locatorbar`. The deploy runs [`deploy/check.mjs`](deploy/check.mjs) first (every script parses, the base files are there, `web/base/LICENSE` matches `LICENSE`, `web/` is committed). Moving off the old Express service is a one-time root step: see [`deploy/server-setup.sh`](deploy/server-setup.sh).
