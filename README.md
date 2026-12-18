# NFL Injury Report & Fantasy Start/Sit API: Is My Player Playing? (NBA, NHL, MLB)

[![fantasy-availability-mcp MCP server](https://glama.ai/mcp/servers/JackPT79/fantasy-availability-mcp/badges/score.svg)](https://glama.ai/mcp/servers/JackPT79/fantasy-availability-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-jackpt79-fantasy-availability-mcp-fd2773da/badge.svg)](https://www.tensorblock.co/mcp/servers/github-jackpt79-fantasy-availability-mcp-fd2773da)


**Is my player playing?** One call returns the player's live ESPN injury status, their next game, and a fantasy start/sit call: **START / MONITOR / PIVOT / SIT**, with the reason.

An NFL injury report API for AI agents (Claude, Cursor, any MCP client) and fantasy tools, covering NBA, NHL and MLB too. Look up one player, check a lineup of up to 25 players, or pull the injury report for a team or a whole league.

`MONITOR` and `PIVOT` players also get `recheckAfter`, when that league's pre-game news lands (NFL 90 min before kickoff, NBA and NHL 30 min, MLB 60 min), so an agent checks back once instead of polling all morning.

Run it free locally over stdio (`npx -y github:JackPT79/fantasy-availability-mcp`, no API key), or use the hosted Apify Standby MCP/HTTP endpoint: first 25 resolved lookups per Apify account free, then $0.01 per resolved lookup. `UNKNOWN` results and `get_team_injuries` are free.

## Try it in 60 seconds

```bash
npx -y github:JackPT79/fantasy-availability-mcp   # local MCP server over stdio, free, no API key
```

Your MCP client starts that command itself. Paste one of these configs.

**Free trial on the hosted version:** the first **25 resolved lookups per Apify account are free**, then **$0.01 per resolved lookup**. `UNKNOWN` results and `get_team_injuries` are always free. The local stdio version is always free.

### Free local stdio (npx, no API key)

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "command": "npx",
      "args": ["-y", "github:JackPT79/fantasy-availability-mcp"]
    }
  }
}
```

**Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "command": "npx",
      "args": ["-y", "github:JackPT79/fantasy-availability-mcp"]
    }
  }
}
```

### Hosted Apify Standby (your Apify token)

**Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "url": "https://nickatnite79--fantasy-availability-mcp.apify.actor/mcp",
      "headers": { "Authorization": "Bearer YOUR_APIFY_TOKEN" }
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`, via `mcp-remote`; the token is passed through `AUTH` so the space in `Bearer <token>` survives):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://nickatnite79--fantasy-availability-mcp.apify.actor/mcp", "--header", "Authorization:${AUTH}"],
      "env": { "AUTH": "Bearer YOUR_APIFY_TOKEN" }
    }
  }
}
```


## Why this one

- **Decision layer, not raw injury dumps.** Every player comes back with an explicit `START / MONITOR / PIVOT / SIT` call and a reason.
- **25-player batch lineup checks in one call** with `check_lineup_availability`, plus a single `earliestRecheckAfter` for the whole lineup.
- **Know when to check back, without polling.** `MONITOR` / `PIVOT` players get `recheckAfter` (ISO-8601 UTC) and `recheckReason`: the moment each league's pre-game news lands, so an agent checks back once at the exact pre-game inactives window instead of polling all morning. NFL 90 min before kickoff, NBA and NHL 30 min before tipoff / puck drop, MLB 60 min before first pitch. If you are already inside that window, `recheckAfter` is `null` and `recheckReason` says to recheck now before lock. `START`, `SIT`, `UNKNOWN` and games in progress or final return `null`.
- **All 4 major leagues in one tool:** NFL, NBA, NHL and MLB.
- **$0 on `UNKNOWN`:** unresolved players and errors are never charged, and `get_team_injuries` is free.
- **Two ways to connect:** hosted Apify Standby HTTP/MCP, or local stdio MCP (free, no API key).

- **Any player, not just injured ones.** Healthy players resolve too (ESPN athlete search + league injury report), so a lineup check never comes back empty.
- **Start/sit decision layer.** `ACTIVE` -> `START`, `QUESTIONABLE` / `DAY_TO_DAY` -> `MONITOR`, `DOUBTFUL` -> `PIVOT`, `OUT` / `IR` / `PUP` / `SUSPENDED` or no game (bye, offseason) -> `SIT`.
- **Next game included:** opponent, home/away, start time, game status.
- **Fast:** Standby server, in-memory 60-second cache, a 9-player lineup resolved in about 2 seconds on a cold cache in local testing.
- **Honest failures:** an unknown player or an upstream error returns `status: "UNKNOWN"` with an `error` and is **not billed**.

Data source: ESPN's public injury report, scoreboard and player search. For NFL, injury status comes from ESPN, with NFL.com's official injury report overriding IR for players designated to return who have a game status (Questionable, Doubtful or Out). Injury reports are only as fresh as these sources; always check pre-game inactives before lock.

## Pricing

**First 25 resolved lookups per Apify account are free** on the hosted version, then **$0.01 per resolved player lookup** (event `player-lookup`), charged only when the player resolves. `UNKNOWN` results, errors and `get_team_injuries` are free. 1,000 resolved lineup checks cost $10.

## Single-tenant Standby

This Actor runs as an Apify Standby server on your own Apify account: your token, your usage, no shared multi-user state and nothing stored. Standby URL:

```
https://nickatnite79--fantasy-availability-mcp.apify.actor
```

Every request needs `Authorization: Bearer <your Apify token>`.

## MCP setup

Two ways to connect: run it **locally over stdio** (free, no API key, no Apify account) or use the **hosted Apify Standby** endpoint (zero local setup, $0.01 per resolved player lookup).

### Local stdio (free, no API key)

Runs on your machine and calls ESPN's public endpoints directly. No Apify token or other key needed, and nothing is billed.

```bash
# from a clone of this repo
git clone https://github.com/JackPT79/fantasy-availability-mcp.git
cd fantasy-availability-mcp && npm install
npm run mcp            # same as: node src/stdio.js
```

Or straight from GitHub with npx:

```bash
npx -y github:JackPT79/fantasy-availability-mcp
```

**Claude Desktop** (`claude_desktop_config.json`) or **Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "command": "npx",
      "args": ["-y", "github:JackPT79/fantasy-availability-mcp"]
    }
  }
}
```

From a local clone, use `"command": "node"` with `"args": ["/absolute/path/to/fantasy-availability-mcp/src/stdio.js"]` instead.

The stdio server speaks newline-delimited JSON-RPC 2.0 on stdin/stdout and writes diagnostics only to stderr. It exposes the same three tools as the hosted server.

### Hosted Apify Standby MCP (zero local setup)

Nothing to install: point your MCP client at the Standby URL. The first **25 resolved lookups per Apify account are free**, then **$0.01 per resolved player lookup**; `UNKNOWN` results and `get_team_injuries` are free. Needs your Apify token.

**Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "url": "https://nickatnite79--fantasy-availability-mcp.apify.actor/mcp",
      "headers": { "Authorization": "Bearer YOUR_APIFY_TOKEN" }
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`, via `mcp-remote`):

```json
{
  "mcpServers": {
    "fantasy-availability": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://nickatnite79--fantasy-availability-mcp.apify.actor/mcp", "--header", "Authorization:${AUTH}"],
      "env": { "AUTH": "Bearer YOUR_APIFY_TOKEN" }
    }
  }
}
```

### MCP tools

| Tool | What it does | Billed |
| --- | --- | --- |
| `check_player_availability` | One player: status, injury note, expected return, next game, START/MONITOR/PIVOT/SIT, `recheckAfter` / `recheckReason`. Args: `player`, `league` (`nfl` `nba` `nhl` `mlb` `auto`), `team` | $0.01 if resolved |
| `check_lineup_availability` | Same for up to 25 players: `players: [{ player, league?, team? }]`. Returns `{ results, earliestRecheckAfter }` | $0.01 per resolved player |
| `get_team_injuries` | Current injury report for a team or a whole league. Args: `league`, `team?` | free |

Try asking your agent: *"Check my lineup: Patrick Mahomes, Josh Allen (BUF), Nikola Jokic, Connor McDavid. Who should I sit?"*

## HTTP API

```bash
# one player
curl -H "Authorization: Bearer $APIFY_TOKEN" \
  "https://nickatnite79--fantasy-availability-mcp.apify.actor/availability?player=Patrick%20Mahomes&league=nfl"

# batch, up to 100
curl -X POST -H "Authorization: Bearer $APIFY_TOKEN" -H "content-type: application/json" \
  -d '{"lookups":[{"player":"Paul George","league":"nba"},{"player":"Josh Allen","team":"BUF"}]}' \
  "https://nickatnite79--fantasy-availability-mcp.apify.actor/availability"

# whole-team injury snapshot
curl -H "Authorization: Bearer $APIFY_TOKEN" \
  "https://nickatnite79--fantasy-availability-mcp.apify.actor/injuries?league=nfl&team=KC"
```

`GET|POST /availability`, `GET /injuries`, `POST /mcp` (Streamable HTTP JSON-RPC 2.0). Names are case-insensitive, partial and accent-insensitive ("jokic" finds Nikola Jokić). For common names, pass `team` (abbreviation, city or nickname).

### Example response

```json
{
  "inputIndex": 0,
  "query": "Samson Ebukam",
  "playerName": "Samson Ebukam",
  "playerId": "3045527",
  "league": "nfl",
  "team": "Atlanta Falcons",
  "position": "DE",
  "status": "QUESTIONABLE",
  "injuryNote": "Hamstring (Leg) - The Falcons activated Ebukam (hamstring) from injured reserve Saturday...",
  "expectedReturn": "2026-12-13",
  "nextGame": { "opponent": "Cleveland Browns", "opponentAbbr": "CLE", "homeAway": "away", "startTime": "2026-12-13T18:00Z", "gameStatus": "scheduled" },
  "recommendation": "MONITOR",
  "reason": "Questionable. Check pre-game actives before lock.",
  "recheckAfter": "2026-12-13T16:30:00.000Z",
  "recheckReason": "NFL official inactives drop ~90 min before kickoff.",
  "confidence": "high",
  "checkedAt": "2026-12-13T00:39:50.102Z",
  "sourceUrl": "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries",
  "error": null
}
```

`confidence`: `high` exact name match with injury and schedule data, `medium` partial or ambiguous name (the `reason` lists the other matches), `low` the schedule fetch failed or the player was only found on an injury report.

Batch `POST /availability` returns `{ results, earliestRecheckAfter }`.

`nextGame` looks 8 days ahead. No game in that window (bye week, offseason) means `SIT`.

## Normal runs (batch mode)

Not using Standby? Run the Actor with `{ "lookups": [{ "player": "Patrick Mahomes", "league": "nfl" }] }` (up to 100) and read one record per lookup from the dataset. Unknown input fields are ignored with a warning, and the run still finishes.

## Input

For normal (non-Standby) runs. Click Start with the defaults to run a 3-player demo.

| Field | Type | Description |
| --- | --- | --- |
| `player` | string | One player name, e.g. `Patrick Mahomes`. Partial and accent-insensitive. |
| `league` | enum | `auto` (default), `nfl`, `nba`, `nhl`, `mlb`. |
| `team` | string | Optional team name, city, nickname or abbreviation to tell apart players who share a name, e.g. `KC` or `Chiefs`. |
| `lookups` | array | Up to 100 `{ "player", "league", "team" }` objects. Overrides the single-player fields. |
| `concurrency` | integer | Parallel lookups, 1 to 10 (default 5). |

```json
{ "lookups": [{ "player": "Patrick Mahomes", "league": "nfl" }, { "player": "Nikola Jokic", "league": "nba" }] }
```

## Output

One dataset record per lookup (see the example response below): `status`, `recommendation` (`START` / `MONITOR` / `PIVOT` / `SIT`), `reason`, `injuryNote`, `expectedReturn`, `nextGame`, `recheckAfter`, `recheckReason`, `confidence`, `checkedAt`, `sourceUrl`, `error`. Download as JSON, CSV or Excel from the Output tab or the dataset API.

## FAQ

**How much does it cost?** The first 25 resolved lookups per Apify account are free, then $0.01 per resolved lookup. `UNKNOWN` results and `get_team_injuries` are free.

**Where does the data come from?** ESPN's public injury report, scoreboard and player search. For NFL, injury status comes from ESPN, with NFL.com's official injury report overriding IR for players designated to return who have a game status. No login, no scraping of private data.

**How fresh is it?** Responses are cached for 60 seconds. Injury reports are only as fresh as ESPN's, so check pre-game inactives before lineup lock.

**Which leagues?** NFL, NBA, NHL and MLB. No college.

**Do I need Standby?** No. Normal runs take a list of players and write results to a dataset. Standby is for AI agents and real-time HTTP/MCP calls.

## Limits

- Sources: ESPN public endpoints; if ESPN changes them, lookups return `UNKNOWN` (free) until the Actor is updated.
- Pro leagues only: NFL, NBA, NHL, MLB. No college.
- Not betting or financial advice. Verify before lineup lock.

Questions or a league you want added? Open an issue on the Actor page.
