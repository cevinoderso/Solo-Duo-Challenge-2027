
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

// Umrechnung in vergleichbare Gesamt-LP
function calculateTotalLP(rank) {
  if (!rank) return null;

  const apexTiers = ["MASTER", "GRANDMASTER", "CHALLENGER"];

  if (apexTiers.includes(rank.tier)) {
    return 2800 + rank.leaguePoints;
  }

  const tierOrder = [
    "IRON", "BRONZE", "SILVER", "GOLD",
    "PLATINUM", "EMERALD", "DIAMOND"
  ];

  const divisionOrder = ["IV", "III", "II", "I"];

  const tierIndex = tierOrder.indexOf(rank.tier);
  const divisionIndex = divisionOrder.indexOf(rank.rank);

  if (tierIndex === -1 || divisionIndex === -1) {
    return null;
  }

  return tierIndex * 400 +
    divisionIndex * 100 +
    rank.leaguePoints;
}

// Letzte Snapshots aller Teilnehmer mit EINER Abfrage laden
async function loadLatestSnapshots(db) {
  const queues = ["SOLO", "FLEX"];

  const requested = PARTICIPANTS.flatMap(player =>
    queues.map(queue => ({
      playerName: player.name,
      queue
    }))
  );

  const values = requested
    .map(() => "(?, ?)")
    .join(", ");

  const bindings = requested.flatMap(item => [
    item.playerName,
    item.queue
  ]);

  const result = await db.prepare(`
    WITH requested(player_name, queue) AS (
      VALUES ${values}
    )
    SELECT
      s.player_name,
      s.queue,
      s.tier,
      s.division,
      s.league_points,
      s.total_lp,
      s.captured_at
    FROM requested r
    JOIN rank_snapshots s
      ON s.id = (
        SELECT p.id
        FROM rank_snapshots p
        WHERE p.player_name = r.player_name
          AND p.queue = r.queue
        ORDER BY p.captured_at DESC
        LIMIT 1
      )
  `).bind(...bindings).all();

  const snapshots = new Map();

  for (const entry of result.results) {
    snapshots.set(
      `${entry.player_name}_${entry.queue}`,
      entry
    );
  }

  return snapshots;
}

// Speichert nur Änderungen und tägliche Kontrollstände
async function saveRankSnapshot(
  db,
  playerName,
  queue,
  rank,
  capturedAt,
  previousSnapshots
) {
  if (!rank || !previousSnapshots) return;

  const totalLP = calculateTotalLP(rank);

  if (totalLP === null) return;

  const key = `${playerName}_${queue}`;

  const berlinDate = new Date(capturedAt).toLocaleDateString(
    "sv-SE",
    { timeZone: "Europe/Berlin" }
  );

  const previous = previousSnapshots.get(key);

  let shouldSave = !previous;

  if (previous) {
    const previousDate = new Date(previous.captured_at)
      .toLocaleDateString("sv-SE", {
        timeZone: "Europe/Berlin"
      });

    const rankChanged =
      previous.total_lp !== totalLP ||
      previous.tier !== rank.tier ||
      previous.division !== rank.rank ||
      previous.league_points !== rank.leaguePoints;

    const newDay = previousDate !== berlinDate;

    shouldSave = rankChanged || newDay;
  }

  if (!shouldSave) return;

  await db.prepare(`
    INSERT INTO rank_snapshots (
      player_name,
      queue,
      tier,
      division,
      league_points,
      total_lp,
      captured_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    playerName,
    queue,
    rank.tier,
    rank.rank || null,
    rank.leaguePoints,
    totalLP,
    capturedAt
  ).run();

  // Lokalen Vergleichswert aktualisieren
  previousSnapshots.set(key, {
    player_name: playerName,
    queue,
    tier: rank.tier,
    division: rank.rank || null,
    league_points: rank.leaguePoints,
    total_lp: totalLP,
    captured_at: capturedAt
  });
}

export async function onRequestGet({ env }) {
  if (!env.RIOT_API_KEY) {
    return Response.json(
      { error: "Riot API-Key fehlt in Cloudflare." },
      { status: 500 }
    );
  }

  const results = [];
  const capturedAt = new Date().toISOString();

  // Historische Vergleichswerte einmalig laden
  let previousSnapshots = null;

  if (env.DB) {
    try {
      previousSnapshots = await loadLatestSnapshots(env.DB);
    } catch (dbError) {
      console.error(
        "D1 Snapshot-Abfrage fehlgeschlagen:",
        dbError
      );
    }
  }

  for (const player of PARTICIPANTS) {
    try {
      const accountUrl =
        `https://${ROUTING_REGION}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(player.gameName)}/${encodeURIComponent(player.tagLine)}`;

      const account = await riotFetch(
        accountUrl,
        env.RIOT_API_KEY
      );

      const leagueUrl =
        `https://${PLATFORM}.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(account.puuid)}`;

      const leagues = await riotFetch(
        leagueUrl,
        env.RIOT_API_KEY
      );

      const solo = leagues.find(
        entry => entry.queueType === "RANKED_SOLO_5x5"
      );

      const flex = leagues.find(
        entry => entry.queueType === "RANKED_FLEX_SR"
      );

      // Datenbank-Speicherung
      if (env.DB && previousSnapshots) {
        try {
          await saveRankSnapshot(
            env.DB,
            player.name,
            "SOLO",
            solo,
            capturedAt,
            previousSnapshots
          );

          await saveRankSnapshot(
            env.DB,
            player.name,
            "FLEX",
            flex,
            capturedAt,
            previousSnapshots
          );
        } catch (dbError) {
          console.error(
            `D1 Speicherfehler bei ${player.name}:`,
            dbError
          );
        }
      }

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
