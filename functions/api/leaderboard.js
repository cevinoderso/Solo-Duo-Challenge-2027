
const PARTICIPANTS = [
  { name: "Cevin", gameName: "Cevin", tagLine: "Cevin" },
  { name: "Fate", gameName: "Eros", tagLine: "AH89" },
  { name: "Joo", gameName: "MT1 Joooo", tagLine: "MT1" },
  { name: "Tobi", gameName: "Chef Ainsley", tagLine: "EUW" },
  { name: "Anna", gameName: "mimikyu", tagLine: "eep" },
  { name: "Sevel", gameName: "Sevel", tagLine: "EUW" },
  { name: "Kelemor", gameName: "Kelemor", tagLine: "EUW" },
  { name: "Rakso", gameName: "Blackpink Ahri", tagLine: "Ahri" },
  { name: "John", gameName: "Chefkoch", tagLine: "2004" }
];

const ROUTING_REGION = "europe";
const PLATFORM = "euw1";

async function riotFetch(url, apiKey) {
  const response = await fetch(url, {
    headers: {
      "X-Riot-Token": apiKey
    }
  });

  if (!response.ok) {
    throw new Error(`Riot API Fehler: ${response.status}`);
  }

  return response.json();
}

export async function onRequestGet({ env }) {
  if (!env.RIOT_API_KEY) {
    return Response.json(
      { error: "Riot API-Key fehlt in Cloudflare." },
      { status: 500 }
    );
  }

  const results = [];

  for (const player of PARTICIPANTS) {
    try {
      const accountUrl =
        `https://${ROUTING_REGION}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(player.gameName)}/${encodeURIComponent(player.tagLine)}`;

      const account = await riotFetch(accountUrl, env.RIOT_API_KEY);

      const leagueUrl =
        `https://${PLATFORM}.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(account.puuid)}`;

      const leagues = await riotFetch(leagueUrl, env.RIOT_API_KEY);

      const solo = leagues.find(entry => entry.queueType === "RANKED_SOLO_5x5");
      const flex = leagues.find(entry => entry.queueType === "RANKED_FLEX_SR");

      results.push({
        name: player.name,
        riotId: `${player.gameName}#${player.tagLine}`,
        solo: solo || null,
        flex: flex || null,
        error: null
      });
    } catch (error) {
      results.push({
        name: player.name,
        riotId: `${player.gameName}#${player.tagLine}`,
        solo: null,
        flex: null,
        error: error.message
      });
    }
  }

  return Response.json({
    updatedAt: new Date().toISOString(),
    participants: results
  }, {
    headers: {
      "Cache-Control": "public, max-age=60"
    }
  });
}
