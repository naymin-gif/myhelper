# ToneHelper

Write a rough draft, pick who it's for, and get back a message in the right tone.
Works on your phone and can be added to your home screen like an app.

## How it works

| Piece | Where it lives | What it does |
| --- | --- | --- |
| The app (`tone/` folder) | GitHub Pages, next to your website | The screen you use: presets, draft box, Copy button. Presets are saved on your phone. |
| The Worker (`worker/` folder) | Cloudflare (free) | Checks your passcode, adds your secret Claude key, asks Claude, sends the answer back. |
| Claude | Anthropic | Rewrites the draft. Normal rewrites use Claude Haiku 5.5 (cheapest). **Polish harder** uses Claude Opus 5.5 (best). |

Until the Worker is set up, the app runs in **demo mode** with fake answers, so you can already try it.

## One-time setup

You need a computer with [Node.js](https://nodejs.org) installed (the LTS version).

1. **Get a Claude API key.** Sign in at [platform.claude.com](https://platform.claude.com), add credit, and create an API key under *API keys*. Keep it secret: never paste it into a chat or into the code.
2. **Make a free Cloudflare account** at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
3. **Put the Worker online.** Open a terminal in the `worker` folder of this repo and run these one at a time:

   ```bash
   npm install
   npx wrangler login                          # opens the browser to sign in to Cloudflare
   npx wrangler secret put ANTHROPIC_API_KEY   # paste your Claude key when asked
   npx wrangler secret put APP_PASSCODE        # make up a passcode for the app
   npx wrangler deploy
   ```

   The last command prints your Worker's address, like `https://tonehelper.<your-name>.workers.dev`.
4. **Connect the app.** Open `https://naymin-gif.github.io/myhelper/tone/` on your phone, tap ⚙︎ (Settings), paste the Worker address and your passcode, and tap Save.
5. **Add it to your home screen.**
   - iPhone (Safari): Share button → *Add to Home Screen*.
   - Android (Chrome): ⋮ menu → *Install app* or *Add to Home screen*.

## Costs

Hosting is free. Claude costs roughly 0.04 cents per normal rewrite and about 1.3 cents per *Polish harder*.
You can watch your spending at [platform.claude.com](https://platform.claude.com).

## Changing things

| I want to… | Edit |
| --- | --- |
| Add choices like "Landlord" or "LinkedIn" | `OPTIONS` at the top of `tone/app.js` |
| Change the starter presets | `STARTER_COMBOS` in `tone/app.js` |
| Change how Claude writes | `SYSTEM_PROMPT` in `worker/src/index.js`, then run `npx wrangler deploy` again |
| Use different Claude models | `MODELS` in `worker/src/index.js`, then deploy again |
| Change colors | the top of `tone/style.css` |

After changing files in `tone/`, bump `CACHE` in `tone/sw.js` (e.g. `tonehelper-v2`) so phones pick up the new version.

If your site's address is not `https://naymin-gif.github.io`, change `ALLOWED_ORIGIN` in `worker/wrangler.toml` and deploy again.
