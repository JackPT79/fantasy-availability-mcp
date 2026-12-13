# Fantasy Football MCP: NFL, NBA, NHL & MLB Injury Report + Start/Sit API

**Is my player playing? One call: injury status, next game, and a START / MONITOR / PIVOT / SIT call.**
Built for AI agents (Claude, Cursor, any MCP client) and fantasy tools that need a live NFL injury report API plus NBA, NHL and MLB availability, without scraping.

- **Any player, not just injured ones.** Healthy players resolve too (ESPN athlete search + league injury report), so a lineup check never comes back empty.
- **Start/sit decision layer.** `ACTIVE` -> `START`, `QUESTIONABLE` / `DAY_TO_DAY` -> `MONITOR`, `DOUBTFUL` -> `PIVOT`, `OUT` / `IR` / `PUP` / `SUSPENDED` or no game (bye, offseason) -> `SIT`.
- **Next game included:** opponent, home/away, start time, game status.
- **Fast:** Standby server, in-memory 60-second cache, a 9-player lineup resolved in about 2 seconds on a cold cache in local testing.
- **Honest failures:** an unknown player or an upstream error returns `status: "UNKNOWN"` with an `error` and is **not billed**.

Data source: ESPN's public injury report, scoreboard and player search. Injury reports are only as fresh as ESPN's; always check pre-game inactives before lock.

## Pricing

**$0.001 per player lookup** (event `player-lookup`), charged only when the player resolves. `UNKNOWN` results, errors and `get_team_injuries` are free. 1,000 lineup checks cost $1.

## Single-tenant Standby

This Actor runs as an Apify Standby server on your own Apify account: your token, your usage, no shared multi-user state and nothing stored. Standby URL:

```
https://nickatnite79--fantasy-availability-mcp.apify.actor
```

Every request needs `Authorization: Bearer <your Apify token>`.

## MCP setup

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
| `check_player_availability` | One player: status, injury note, expected return, next game, START/MONITOR/PIVOT/SIT. Args: `player`, `league` (`nfl` `nba` `nhl` `mlb` `auto`), `team` | $0.001 if resolved |
| `check_lineup_availability` | Same for up to 25 players: `players: [{ player, league?, team? }]` | $0.001 per resolved player |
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
  "confidence": "high",
  "checkedAt": "2026-12-13T00:39:50.102Z",
  "sourceUrl": "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries",
  "error": null
}
```

`confidence`: `high` exact name match with injury and schedule data, `medium` partial or ambiguous name (the `reason` lists the other matches), `low` the schedule fetch failed or the player was only found on an injury report.

`nextGame` looks 8 days ahead. No game in that window (bye week, offseason) means `SIT`.

## Normal runs (batch mode)

Not using Standby? Run the Actor with `{ "lookups": [{ "player": "Patrick Mahomes", "league": "nfl" }] }` (up to 100) and read one record per lookup from the dataset. Unknown input keys are rejected.

## Limits

- Sources: ESPN public endpoints; if ESPN changes them, lookups return `UNKNOWN` (free) until the Actor is updated.
- Pro leagues only: NFL, NBA, NHL, MLB. No college.
- Not betting or financial advice. Verify before lineup lock.

Questions or a league you want added? Open an issue on the Actor page.
