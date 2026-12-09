import fs from 'node:fs/promises';
import path from 'node:path';

const TOKEN = (process.env.FOOTBALL_DATA_TOKEN || '').trim();
if (!TOKEN) {
  console.error('FOOTBALL_DATA_TOKEN 環境変数が設定されていません。');
  process.exit(1);
}

const LEAGUES = ['PL', 'PD', 'CL'];
const TEAM_MAP = {
  64: 'LIV',
  57: 'ARS',
  65: 'MCI',
  61: 'CHE',
  397: 'BHA',
  58: 'AVL',
  340: 'SOU',
  86: 'RMA',
  81: 'BAR',
  78: 'ATM',
  92: 'RSO',
  108: 'INT',
  5: 'BAY',
  524: 'PSG'
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatJSTDate(utcString) {
  try {
    const d = new Date(utcString);
    const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    const month = String(jst.getUTCMonth() + 1).padStart(2, '0');
    const day = String(jst.getUTCDate()).padStart(2, '0');
    const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
    const wd = weekdays[jst.getUTCDay()];
    const hours = String(jst.getUTCHours()).padStart(2, '0');
    const mins = String(jst.getUTCMinutes()).padStart(2, '0');
    const year = jst.getUTCFullYear();
    return {
      label: `${month}/${day}(${wd}) ${hours}:${mins}`,
      sortOrder: Number(`${year}${month}${day}${hours}${mins}`)
    };
  } catch {
    return { label: '日時未定', sortOrder: 999999999999 };
  }
}

function mapTeamId(apiTeam) {
  if (apiTeam?.id && TEAM_MAP[apiTeam.id]) {
    return TEAM_MAP[apiTeam.id];
  }
  return apiTeam?.tla ? String(apiTeam.tla).slice(0, 3).toUpperCase() : 'UNK';
}

async function fetchEndpoint(endpoint) {
  const res = await fetch(`https://api.football-data.org/v4/${endpoint}`, {
    headers: { 'X-Auth-Token': TOKEN }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} (${endpoint}): ${text}`);
  }
  return res.json();
}

async function main() {
  const allMatches = [];
  const allStandings = {};

  for (let i = 0; i < LEAGUES.length; i++) {
    const leagueId = LEAGUES[i];
    const matchesJson = await fetchEndpoint(`competitions/${leagueId}/matches`);
    await sleep(1200);
    const standingsJson = await fetchEndpoint(`competitions/${leagueId}/standings`);

    const rawMatches = Array.isArray(matchesJson.matches) ? matchesJson.matches : [];
    rawMatches.slice(-25).forEach((m, idx) => {
      const homeId = mapTeamId(m.homeTeam);
      const awayId = mapTeamId(m.awayTeam);
      const dt = formatJSTDate(m.utcDate);
      const isFinished = m.status === 'FINISHED';

      const goals = Array.isArray(m.goals)
        ? m.goals.map((g) => ({
            side: g.team?.id === m.homeTeam?.id ? 'HOME' : 'AWAY',
            player: g.scorer?.name || '得点者',
            minute: g.minute ? `${g.minute}'` : '',
            assist: g.assist?.name || null
          }))
        : [];

      allMatches.push({
        id: `gh_${leagueId}_${m.id || idx}`,
        leagueId,
        matchday: m.matchday ? `第${m.matchday}節` : (m.stage || leagueId),
        dateJST: dt.label,
        sortOrder: dt.sortOrder,
        status: isFinished ? 'FINISHED' : 'SCHEDULED',
        homeId,
        awayId,
        homeScore: isFinished ? (m.score?.fullTime?.home ?? 0) : null,
        awayScore: isFinished ? (m.score?.fullTime?.away ?? 0) : null,
        venue: m.venue || 'スタジアム情報なし',
        goals,
        cards: [],
        stats: null
      });
    });

    const totalTable =
      standingsJson.standings?.find((s) => s.type === 'TOTAL')?.table ||
      standingsJson.standings?.[0]?.table ||
      [];

    allStandings[leagueId] = totalTable.map((row) => {
      const teamId = mapTeamId(row.team);
      const gdNum = row.goalDifference ?? 0;
      return {
        rank: row.position,
        teamId,
        played: row.playedGames ?? 0,
        won: row.won ?? 0,
        drawn: row.draw ?? 0,
        lost: row.lost ?? 0,
        gd: gdNum > 0 ? `+${gdNum}` : `${gdNum}`,
        points: row.points ?? 0,
        zone: row.position <= (leagueId === 'CL' ? 8 : 4) ? 'CL' : null
      };
    });

    if (i < LEAGUES.length - 1) {
      await sleep(1500);
    }
  }

  const output = {
    updatedAt: new Date().toISOString(),
    matches: allMatches,
    standings: allStandings
  };

  const outPath = path.resolve(process.cwd(), 'data.json');
  await fs.writeFile(outPath, JSON.stringify(output, null, 2), 'utf-8');
  console.log(`Updated data.json with ${allMatches.length} matches.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
