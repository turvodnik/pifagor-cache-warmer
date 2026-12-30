# Pifagor Cache Warmer

English | [Русский](README.ru.md)

A Claude Code mod that shows how long the prompt cache of your conversation has left, and keeps that cache warm while you are away. It works in the Claude desktop app (the Code tab) and in the terminal. For the chats of the [Orca](https://github.com/stablyai/orca) app there is a companion plugin, [Pifagor Cache for Orca](https://github.com/turvodnik/pf-orca-cache-warmer).

```
◕ ▰▰▰▰▰▰▰▱▱▱  42 min until 13:00  cache 100%  auto: keeping warm · ping at 12:52 · 412k cached  [Turn off] ⚙
```

It is based on [Cache Keep-Warm](https://github.com/andreichiritescu/claude-code-cache-keep-warm) by AndreiC81. The original description is in [README.original.md](README.original.md).

## Why

Claude Code sends the whole conversation with every message. While the conversation is in the prompt cache, reading it costs about a tenth of the normal input price. On a subscription the cache lasts one hour after the last request. Come back later, and your next message writes the whole conversation again at twice the normal price. For a 400k conversation that is the difference between 40k and 800k tokens' worth of your limit.

The mod does two things about it:

- shows the time left, so you know when it pays to answer now;
- sends a tiny ping shortly before the cache expires, which restarts the hour.

Warming everything all the time loses money. We replayed 60 days of our own sessions: two pings for every session came out 5.9M behind, and the Auto rules below came out 5.6M ahead (in input-token equivalents). That is why Auto is the default, and the panel counts what it really saved you.

## Install

You need Claude Code 2.1.287 or later.

```sh
claude plugin marketplace add https://github.com/turvodnik/pifagor-cache-warmer
claude plugin install pifagor-cache-warmer@pifagor-cache-warmer
```

Open a new session, or type `/reload-plugins` in an open one. One install covers the desktop app and the terminal.

To update:

```sh
claude plugin marketplace update pifagor-cache-warmer
claude plugin update pifagor-cache-warmer@pifagor-cache-warmer
```

Remove the original Cache Keep-Warm first if you have it, or both will warm the same conversation.

## Where it works

| Where | Works |
| --- | --- |
| Claude desktop app, Code tab | yes: line, panel, side widget, mark in the session list |
| Terminal | yes: line and panel |
| Orca, chats and terminal | yes. An Orca chat has no room for the line, so [Pifagor Cache for Orca](https://github.com/turvodnik/pf-orca-cache-warmer) draws it and the settings |
| Subagents inside a session | their own cache is left alone, the main conversation is kept warm as usual |
| Phone, a session that runs on your computer (Remote Control) | the warming goes on, since it happens on the computer. The mod can draw a short line and the settings for phones, but whether the Claude app shows them is up to the app. We have not tested it on a phone |
| Cloud sessions, on a phone or in a browser | no: plugins installed on your computer do not travel there, and an idle cloud machine goes to sleep |

It needs a cache of 30 minutes or longer. With an API key and the default five-minute cache the mod only shows the countdown.

## Modes

A conversation is always in exactly one mode. The panel marks it with a tick.

| Mode | What it does | When it ends |
| --- | --- | --- |
| Off | does not warm | when you pick another mode |
| Auto | decides by the rules below | never, but it spends no more than the set number of pings per break |
| Timer | warms for 1 to 24 hours | at the time shown, then goes back to Auto or Off |
| No limit | warms until you press Off | a safety stop after 20 pings in a row without a message from you, about 17 hours |

The Auto rules out of the box: conversations of 200k tokens or more, on weekdays from 8 to 20, two pings per break. The cache then lasts 2 h 44 min after your last message. You can change all of it in the panel.

A ping goes out 8 minutes before the cache expires. You can pick 5, 8, 10, 15 or 20 minutes.

## Settings

The ⚙ button at the end of the line opens the panel. `/keepwarm settings` does the same. It has three tabs:

- **This session**: mode, ping time and Auto rules for the open conversation only.
- **All sessions**: the default mode, the shared rules and the savings counter. They apply wherever a session has no choice of its own. "Apply to every session now" clears those choices.
- **Look**: language, scale, colours, and which parts to show in the line, the side widget and the session list.

Open sessions pick up a shared change within 15 seconds. A choice made for a session survives `/clear`.

## Language

The mod speaks Russian and English and follows your computer: Russian if the system is in Russian, English otherwise. It checks, in this order, the `language` setting of Claude Code, the system language on macOS or Windows, and the terminal's `LANG`.

To choose it yourself, use the Look tab, or type `/keepwarm english`, `/keepwarm русский` or `/keepwarm language auto`. The Orca plugin follows the same choice.

If you installed the mod before 1.8.0, it stays Russian until you choose otherwise.

## Commands

| Type | What happens |
| --- | --- |
| `/keepwarm` | shows the mode and what is going on now |
| `/keepwarm 5h`, `/keepwarm until 18:00` | keeps warm until then |
| `/keepwarm no limit` | keeps warm until you switch it off |
| `/keepwarm auto` | Auto mode |
| `/keepwarm off` | stops warming this conversation |
| `/keepwarm shared` | gives this session the shared mode again |
| `/keepwarm all auto`, `/keepwarm all off` | changes the default mode |
| `/keepwarm apply all` | clears the separate choices of every session |
| `/keepwarm settings` | opens the panel |

Russian words work too, whichever language is on.

## What it runs, reads and sends

The mod has no server, opens no network connection of its own and collects nothing about you.

**Sends.** Only the ping, only while keep-warm is on, and never once the cache is cold. The mod asks Claude Code to repeat the session's last request with one line added (`$.model.fork`). It goes to Anthropic on your own account, like any message, and the answer is thrown away. After an app restart Claude Code cannot repeat a request until the session has answered once, so if you switched keep-warm on by hand, the first ping is a short visible message in the chat. Auto never writes in the chat.

**Runs.** One command, once per load, and only while the language is set to "Same as system": `/usr/bin/defaults read -g AppleLanguages` on macOS, or `reg query "HKCU\Control Panel\International" /v LocaleName` on Windows. Nothing is run on Linux.

**Reads.** Two Claude Code settings by name, `promptCacheTtl` and `language`. Environment variables: `FORCE_PROMPT_CACHING_5M`, `CLAUDE_CODE_PROMPT_CACHE_TTL`, `ENABLE_PROMPT_CACHING_1H`, `LC_ALL`, `LC_MESSAGES`, `LANG`, `CLAUDE_CODE_CHILD_SESSION`, `ORCA_AGENT_SESSION_ID` and `ORCA_PANE_KEY`. Token counts of each request, the size of the conversation, the plan's limit windows. It does not read your files or the text of your conversation.

**Changes.** The title of the current session, through the desktop app's own session tools, to put the cache mark in front of it. Switch the mark off on the Look tab.

**Keeps.** In Claude Code's plugin storage on your computer: your settings, the savings counter, and the time, size and mode of each session. A session untouched for a week is forgotten. In Orca the mod also keeps the state its plugin shows there.

To check it yourself, clone the repository and run `claude plugin validate .`. It lists every event the mod handles and every call it makes.

## Development

```sh
claude plugin validate .
claude plugin test .
```

How it is built and what not to break: [AGENTS.md](AGENTS.md) (in Russian).

## License

[MIT](LICENSE). The original mod is by AndreiC81. This is a community mod, not made by Anthropic.
