import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import LZString from "lz-string";

const STORAGE_KEY = "pickleq-open-play-v1";
const THEME_STORAGE_KEY = "pickleq-theme-preference-v1";
const ROSTER_PAGE_SIZE = 11;
const QUEUE_PAGE_SIZE = 4;

function readThemePreference() {
  try {
    const preference = localStorage.getItem(THEME_STORAGE_KEY);
    return {
      preference: preference === "light" || preference === "dark" ? preference : "system",
      error: "",
    };
  } catch (error) {
    console.error("Could not load the PaddleStacking theme preference.", error);
    return {
      preference: "system",
      error: "Theme preference could not be loaded. Using your system setting.",
    };
  }
}

function createInitialState() {
  return {
    players: [],
    waiting: [],
    organizerName: "",
    finished: false,
    rankingMetric: "pointPercentage",
    courts: [
      { id: "court-1", name: "Court 1", playerIds: [], scoreOne: "", scoreTwo: "", rotateOnReturn: false },
      { id: "court-2", name: "Court 2", playerIds: [], scoreOne: "", scoreTwo: "", rotateOnReturn: false },
      { id: "court-3", name: "Court 3", playerIds: [], scoreOne: "", scoreTwo: "", rotateOnReturn: false },
    ],
  };
}

function readSavedState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return { state: createInitialState(), error: "" };

    const parsed = JSON.parse(saved);
    if (
      !parsed ||
      !Array.isArray(parsed.players) ||
      !Array.isArray(parsed.waiting) ||
      !Array.isArray(parsed.courts)
    ) {
      throw new Error("Saved session data has an unexpected format.");
    }

    return {
      state: {
        ...parsed,
        organizerName: typeof parsed.organizerName === "string" ? parsed.organizerName : "",
        finished: parsed.finished === true,
        rankingMetric: parsed.rankingMetric === "winPercentage"
          ? "winPercentage"
          : "pointPercentage",
      },
      error: "",
    };
  } catch (error) {
    console.error("Could not load the saved PaddleStacking session.", error);
    return {
      state: createInitialState(),
      error: "Saved session data could not be loaded. A fresh session is ready.",
    };
  }
}

function createPlayerViewSnapshot(session) {
  const sharedPlayers = session.finished
    ? session.players
    : session.players.filter((player) => player.checkedIn);
  const sharedPlayerIds = new Set(sharedPlayers.map((player) => player.id));
  const playerIndexById = new Map(sharedPlayers.map((player, index) => [player.id, index]));
  return {
    organizerName: session.organizerName?.trim() || "Organizer not specified",
    generatedAt: Date.now(),
    sessionFinished: session.finished === true,
    rankingMetric: session.rankingMetric === "winPercentage" ? "winPercentage" : "pointPercentage",
    players: sharedPlayers.map((player) => ({
      name: player.name,
      skill: player.skill,
      wins: player.wins,
      losses: player.losses,
      pointsFor: player.pointsFor,
      pointsAgainst: player.pointsAgainst,
      isPlaying: session.courts.some((court) => court.playerIds.includes(player.id)),
    })),
    courts: session.courts
      .filter(
        (court) =>
          court.playerIds.length === 4 &&
          court.playerIds.every((id) => sharedPlayerIds.has(id)),
      )
      .map((court) => ({
        name: court.name,
        teams: [
          court.playerIds.slice(0, 2).map((id) => sharedPlayers[playerIndexById.get(id)].name),
          court.playerIds.slice(2, 4).map((id) => sharedPlayers[playerIndexById.get(id)].name),
        ],
        scoreOne: court.scoreOne ?? "",
        scoreTwo: court.scoreTwo ?? "",
      })),
  };
}

function createPlayerViewUrl(session) {
  const snapshot = createPlayerViewSnapshot(session);
  const sharedPlayerIndexById = new Map(
    session.players
      .filter((player) => session.finished || player.checkedIn)
      .map((player, index) => [player.id, index]),
  );
  const compactSnapshot = {
    v: 2,
    o: snapshot.organizerName,
    t: snapshot.generatedAt,
    f: snapshot.sessionFinished,
    m: snapshot.rankingMetric,
    p: snapshot.players.map((player) => [
      player.name,
      player.skill,
      player.wins,
      player.losses,
      player.pointsFor,
      player.pointsAgainst,
      player.isPlaying ? 1 : 0,
    ]),
    c: session.courts
      .filter(
        (court) =>
          court.playerIds.length === 4 &&
          court.playerIds.every((id) => sharedPlayerIndexById.has(id)),
      )
      .map((court) => [
        court.name,
        court.playerIds.map((id) => sharedPlayerIndexById.get(id)),
        court.scoreOne ?? "",
        court.scoreTwo ?? "",
      ]),
  };
  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(compactSnapshot));
  const url = new URL(window.location.href);
  url.hash = `player-view=${compressed}`;
  return url.toString();
}

function expandCompactPlayerViewSnapshot(snapshot) {
  if (snapshot?.v !== 2) return snapshot;
  if (
    typeof snapshot.o !== "string" ||
    !Number.isFinite(snapshot.t) ||
    !Array.isArray(snapshot.p) ||
    !Array.isArray(snapshot.c)
  ) {
    return null;
  }

  const players = snapshot.p.map((player) => {
    if (
      !Array.isArray(player) ||
      player.length !== 7 ||
      typeof player[0] !== "string" ||
      typeof player[1] !== "string" ||
      !player.slice(2, 6).every((value) => Number.isFinite(value)) ||
      (player[6] !== 0 && player[6] !== 1)
    ) {
      return null;
    }

    return {
      name: player[0],
      skill: player[1],
      wins: player[2],
      losses: player[3],
      pointsFor: player[4],
      pointsAgainst: player[5],
      isPlaying: player[6] === 1,
    };
  });
  if (players.some((player) => !player)) return null;

  const courts = snapshot.c.map((court) => {
    if (
      !Array.isArray(court) ||
      court.length !== 4 ||
      typeof court[0] !== "string" ||
      !Array.isArray(court[1]) ||
      court[1].length !== 4 ||
      !court[1].every((index) => Number.isInteger(index) && index >= 0 && index < players.length) ||
      typeof court[2] !== "string" ||
      typeof court[3] !== "string"
    ) {
      return null;
    }

    const names = court[1].map((index) => players[index].name);
    return {
      name: court[0],
      teams: [names.slice(0, 2), names.slice(2, 4)],
      scoreOne: court[2],
      scoreTwo: court[3],
    };
  });
  if (courts.some((court) => !court)) return null;

  return {
    organizerName: snapshot.o,
    generatedAt: snapshot.t,
    sessionFinished: snapshot.f === true,
    rankingMetric: snapshot.m === "winPercentage" ? "winPercentage" : "pointPercentage",
    players,
    courts,
  };
}

function isValidPlayerViewSnapshot(snapshot) {
  return Boolean(
    snapshot &&
      typeof snapshot.organizerName === "string" &&
      Number.isFinite(snapshot.generatedAt) &&
      (typeof snapshot.sessionFinished === "undefined" ||
        typeof snapshot.sessionFinished === "boolean") &&
      (typeof snapshot.rankingMetric === "undefined" ||
        snapshot.rankingMetric === "pointPercentage" ||
        snapshot.rankingMetric === "winPercentage") &&
      Array.isArray(snapshot.players) &&
      snapshot.players.every(
        (player) =>
          player &&
          typeof player.name === "string" &&
          typeof player.skill === "string" &&
          ["wins", "losses", "pointsFor", "pointsAgainst"].every((key) =>
            Number.isFinite(player[key]),
          ) &&
          typeof player.isPlaying === "boolean",
      ) &&
      Array.isArray(snapshot.courts) &&
      snapshot.courts.every(
        (court) =>
          court &&
          typeof court.name === "string" &&
          Array.isArray(court.teams) &&
          court.teams.length === 2 &&
          court.teams.every(
            (team) => Array.isArray(team) && team.length === 2 && team.every((name) => typeof name === "string"),
          ) &&
          typeof court.scoreOne === "string" &&
          typeof court.scoreTwo === "string",
      ),
  );
}

function readPlayerView() {
  const prefix = "#player-view=";
  if (!window.location.hash.startsWith(prefix)) return { isViewer: false };

  try {
    const compressed = decodeURIComponent(window.location.hash.slice(prefix.length));
    const json = LZString.decompressFromEncodedURIComponent(compressed);
    if (!json) throw new Error("The shared player view is empty.");
    const snapshot = expandCompactPlayerViewSnapshot(JSON.parse(json));
    if (!isValidPlayerViewSnapshot(snapshot)) {
      throw new Error("The shared player view has an unexpected format.");
    }
    return { isViewer: true, snapshot, error: "" };
  } catch (error) {
    console.error("Could not open the PaddleStacking player QR view.", error);
    return {
      isViewer: true,
      snapshot: null,
      error: "This player QR link is invalid or damaged. Ask the organizer to share the latest QR again.",
    };
  }
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `player-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function percent(value) {
  return `${Math.round(value * 100)}%`;
}

function playerStats(player) {
  const games = player.wins + player.losses;
  const points = player.pointsFor + player.pointsAgainst;
  return {
    games,
    pointPercentage: points ? player.pointsFor / points : null,
    winPercentage: games ? player.wins / games : null,
  };
}

function recordCourtStats(players, court, leftScore, rightScore) {
  const leftTeam = court.playerIds.slice(0, 2);
  const rightTeam = court.playerIds.slice(2, 4);
  const winners = leftScore > rightScore ? leftTeam : rightTeam;

  return players.map((player) => {
    if (!court.playerIds.includes(player.id)) return player;
    const leftSide = leftTeam.includes(player.id);
    const won = winners.includes(player.id);
    const teammateId = (leftSide ? leftTeam : rightTeam).find((id) => id !== player.id);
    const partnerHistory = player.partnerHistory ?? [];
    return {
      ...player,
      wins: player.wins + (won ? 1 : 0),
      losses: player.losses + (won ? 0 : 1),
      pointsFor: player.pointsFor + (leftSide ? leftScore : rightScore),
      pointsAgainst: player.pointsAgainst + (leftSide ? rightScore : leftScore),
      lastResult: won ? "win" : "loss",
      partnerHistory: teammateId && !partnerHistory.includes(teammateId)
        ? [...partnerHistory, teammateId]
        : partnerHistory,
    };
  });
}

function rankPlayers(players, metric) {
  const tieBreaker = metric === "winPercentage" ? "pointPercentage" : "winPercentage";
  return players
    .map((player) => ({ player, ...playerStats(player) }))
    .filter((entry) => entry[metric] !== null)
    .sort(
      (a, b) =>
        b[metric] - a[metric] ||
        (b[tieBreaker] ?? -1) - (a[tieBreaker] ?? -1) ||
        a.player.name.localeCompare(b.player.name),
    )
    .slice(0, 3);
}

function getCourtPlayers(waiting, playerById) {
  const waitingIds = new Set(waiting);
  const visited = new Set();
  const groups = [];
  let count = 0;

  for (const id of waiting) {
    if (visited.has(id)) continue;

    const player = playerById.get(id);
    const partner = player?.partnerId ? playerById.get(player.partnerId) : null;
    if (partner && !waitingIds.has(partner.id)) {
      visited.add(id);
      continue;
    }

    const group =
      partner && partner.partnerId === id && waitingIds.has(partner.id)
        ? [id, partner.id]
        : [id];
    group.forEach((memberId) => visited.add(memberId));

    if (count + group.length <= 4) {
      groups.push(group);
      count += group.length;
    }
    if (count === 4) break;
  }

  if (count !== 4) return [];
  return [
    ...groups.filter((group) => group.length === 2).flat(),
    ...groups.filter((group) => group.length === 1).flat(),
  ];
}

function getEligibleCourtPlayers(waiting, playerById) {
  const firstOutcome = playerById.get(waiting[0])?.lastResult ?? null;
  const sameOutcome = waiting.filter(
    (id) => (playerById.get(id)?.lastResult ?? null) === firstOutcome,
  );
  if (sameOutcome.length >= 4) {
    const selected = getCourtPlayers(sameOutcome, playerById);
    if (selected.length === 4 && selected.includes(waiting[0])) return selected;
  }

  return getCourtPlayers(waiting, playerById);
}

function shuffleCourtTeams(playerIds, playerById) {
  if (playerIds.length !== 4) return playerIds;

  const selectedIds = new Set(playerIds);
  const [first, second, third, fourth] = playerIds;
  const possibleTeams = [
    [[first, second], [third, fourth]],
    [[first, third], [second, fourth]],
    [[first, fourth], [second, third]],
  ];
  const fixedPairs = playerIds.flatMap((id) => {
    const partnerId = playerById.get(id)?.partnerId;
    return partnerId && selectedIds.has(partnerId) && id < partnerId ? [[id, partnerId]] : [];
  });
  const validTeams = possibleTeams.filter((teams) =>
    fixedPairs.every(([id, partnerId]) =>
      teams.some((team) => team.includes(id) && team.includes(partnerId)),
    ),
  );
  const candidates = validTeams.length ? validTeams : possibleTeams;
  const partnerScore = (teams) =>
    teams.reduce((score, [id, partnerId]) => {
      const history = playerById.get(id)?.partnerHistory ?? [];
      const reverseHistory = playerById.get(partnerId)?.partnerHistory ?? [];
      return score + (!history.includes(partnerId) && !reverseHistory.includes(id) ? 1 : 0);
    }, 0);
  const highestScore = Math.max(...candidates.map(partnerScore));
  const bestTeams = candidates.filter((teams) => partnerScore(teams) === highestScore);
  const selectedTeams = bestTeams[Math.floor(Math.random() * bestTeams.length)];
  const teams = selectedTeams.map((team) =>
    Math.random() < 0.5 ? team : [...team].reverse(),
  );

  return Math.random() < 0.5
    ? [...teams[0], ...teams[1]]
    : [...teams[1], ...teams[0]];
}

function queuePlayerWithPartner(waiting, playerId, partnerId) {
  const queue = waiting.filter((id) => id !== playerId);
  const partnerIndex = partnerId ? queue.indexOf(partnerId) : -1;
  if (partnerIndex >= 0) {
    queue.splice(partnerIndex + 1, 0, playerId);
    return queue;
  }
  return [...queue, playerId];
}

function App() {
  const [playerView, setPlayerView] = useState(readPlayerView);

  useEffect(() => {
    const updatePlayerView = () => setPlayerView(readPlayerView());
    window.addEventListener("hashchange", updatePlayerView);
    return () => window.removeEventListener("hashchange", updatePlayerView);
  }, []);

  useEffect(() => {
    if (!playerView.isViewer) return undefined;

    function syncSavedSession(savedValue) {
      try {
        const session = savedValue ? JSON.parse(savedValue) : createInitialState();
        if (
          !session ||
          !Array.isArray(session.players) ||
          !Array.isArray(session.courts)
        ) {
          throw new Error("The organizer's saved session has an unexpected format.");
        }
        const snapshot = createPlayerViewSnapshot(session);
        if (!isValidPlayerViewSnapshot(snapshot)) {
          throw new Error("The organizer's saved session has an unexpected format.");
        }
        setPlayerView((current) => ({ ...current, snapshot, syncError: "" }));
      } catch (error) {
        console.error("Could not sync the PaddleStacking player view.", error);
        setPlayerView((current) => ({
          ...current,
          syncError: "Live updates are unavailable. The displayed standings may be out of date.",
        }));
      }
    }

    function updateFromSavedSession(event) {
      if (event.key === STORAGE_KEY) syncSavedSession(event.newValue);
    }

    window.addEventListener("storage", updateFromSavedSession);
    try {
      const savedSession = localStorage.getItem(STORAGE_KEY);
      if (savedSession) syncSavedSession(savedSession);
    } catch (error) {
      console.error("Could not load the saved PaddleStacking player view.", error);
      setPlayerView((current) => ({
        ...current,
        syncError: "Live updates are unavailable. The displayed standings may be out of date.",
      }));
    }
    return () => window.removeEventListener("storage", updateFromSavedSession);
  }, [playerView.isViewer]);

  if (playerView.isViewer) {
    return (
      <PlayerSnapshotPage
        snapshot={playerView.snapshot}
        error={playerView.error}
        syncError={playerView.syncError}
      />
    );
  }
  return <OrganizerApp />;
}

function OrganizerApp() {
  const [initial] = useState(() => {
    const savedState = readSavedState();
    const theme = readThemePreference();
    return {
      ...savedState,
      themePreference: theme.preference,
      error: savedState.error || theme.error,
    };
  });
  const [session, setSession] = useState(initial.state);
  const [showFinishSummary, setShowFinishSummary] = useState(initial.state.finished);
  const [storageError, setStorageError] = useState(initial.error);
  const [themePreference, setThemePreference] = useState(initial.themePreference);
  const [systemTheme, setSystemTheme] = useState(() =>
    window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light",
  );
  const [activeTab, setActiveTab] = useState("Courts");
  const [playerName, setPlayerName] = useState("");
  const [playerSkill, setPlayerSkill] = useState("3.0");
  const [playersPage, setPlayersPage] = useState(1);
  const [formError, setFormError] = useState("");
  const [standingsSort, setStandingsSort] = useState("points");
  const [courtName, setCourtName] = useState("");
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);
  const resetDialogRef = useRef(null);
  const finishSummaryTimeoutRef = useRef(null);
  const activeTheme = themePreference === "system" ? systemTheme : themePreference;

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemTheme = (event) => setSystemTheme(event.matches ? "dark" : "light");
    mediaQuery.addEventListener("change", updateSystemTheme);
    return () => mediaQuery.removeEventListener("change", updateSystemTheme);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
  }, [activeTheme]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;
    if (isResetDialogOpen && !dialog.open) dialog.showModal();
    if (!isResetDialogOpen && dialog.open) dialog.close();
  }, [isResetDialogOpen]);

  useEffect(
    () => () => window.clearTimeout(finishSummaryTimeoutRef.current),
    [],
  );

  useLayoutEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      setStorageError("");
    } catch (error) {
      console.error("Could not save the PaddleStacking session.", error);
      setStorageError("Your browser could not save this session. Check its storage settings.");
    }
  }, [session]);

  const playerById = useMemo(
    () => new Map(session.players.map((player) => [player.id, player])),
    [session.players],
  );
  const activePlayers = session.players.filter((player) => player.checkedIn);
  const activeCount = activePlayers.length;
  const totalPlayerPages = Math.max(1, Math.ceil(session.players.length / ROSTER_PAGE_SIZE));
  const playerPageStart = (playersPage - 1) * ROSTER_PAGE_SIZE;
  const visiblePlayers = session.players.slice(playerPageStart, playerPageStart + ROSTER_PAGE_SIZE);
  const waitingCount = session.waiting.length;
  const playingIds = new Set(session.courts.flatMap((court) => court.playerIds));
  const availableWaiting = session.waiting.filter(
    (id) => playerById.get(id)?.checkedIn && !playingIds.has(id),
  );
  const playerViewUrl = useMemo(() => createPlayerViewUrl(session), [session]);

  function chooseTheme(preference) {
    setThemePreference(preference);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch (error) {
      console.error("Could not save the PaddleStacking theme preference.", error);
      setStorageError("Theme preference could not be saved. Check your browser storage settings.");
    }
  }

  function addPlayer(event) {
    event.preventDefault();
    const name = playerName.trim();
    if (!name) {
      setFormError("Enter a player name to check in.");
      return;
    }

    const existing = session.players.find(
      (player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (existing?.checkedIn) {
      setFormError(`${existing.name} is already checked in.`);
      return;
    }

    const playerId = existing?.id ?? makeId();
    const newPlayer = existing
      ? null
      : {
          id: playerId,
          name,
          skill: playerSkill,
          checkedIn: true,
          wins: 0,
          losses: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          partnerId: null,
          partnerHistory: [],
        };

    setSession((current) => {
      const players = current.players.map((player) => {
        if (player.id === playerId) return { ...player, checkedIn: true };
        return player;
      });
      if (newPlayer) players.push(newPlayer);

      return {
        ...current,
        players,
        waiting: queuePlayerWithPartner(current.waiting, playerId, existing?.partnerId ?? null),
      };
    });
    setPlayerName("");
    setFormError("");
  }

  function setFixedPartner(playerId, nextPartnerId) {
    const player = playerById.get(playerId);
    const partnerId = nextPartnerId || null;
    if (!player || player.partnerId === partnerId) return;
    const candidate = partnerId ? playerById.get(partnerId) : null;
    if (
      partnerId &&
      (!candidate ||
        candidate.id === playerId ||
        (!candidate.checkedIn && candidate.id !== player.partnerId) ||
        (candidate.partnerId && candidate.partnerId !== playerId))
    ) {
      setFormError("Choose a checked-in player who does not have another fixed partner.");
      return;
    }
    const previousPartnerId = player.partnerId;

    setSession((current) => ({
      ...current,
      players: current.players.map((item) =>
        item.id === playerId
          ? { ...item, partnerId }
          : item.id === previousPartnerId
            ? { ...item, partnerId: null }
            : item.id === partnerId
              ? { ...item, partnerId: playerId }
              : item,
      ),
      waiting: current.waiting.includes(playerId)
        ? queuePlayerWithPartner(current.waiting, playerId, partnerId)
        : current.waiting,
      courts: current.courts.map((court) =>
        previousPartnerId &&
        previousPartnerId !== partnerId &&
        (court.playerIds.includes(playerId) || court.playerIds.includes(previousPartnerId))
          ? { ...court, rotateOnReturn: true }
          : court,
      ),
    }));
    setFormError("");
  }

  function toggleCheckIn(playerId) {
    const assigned = session.courts.some((court) => court.playerIds.includes(playerId));
    if (assigned) {
      setFormError("A player must finish their court game before checking out.");
      return;
    }
    const player = playerById.get(playerId);
    if (!player) return;

    setSession((current) => ({
      ...current,
      players: current.players.map((item) =>
        item.id === playerId ? { ...item, checkedIn: !item.checkedIn } : item,
      ),
      waiting: player.checkedIn
        ? current.waiting.filter((id) => id !== playerId)
        : [...current.waiting, playerId],
    }));
    setFormError("");
  }

  function sendNextToCourt(courtId) {
    const selected = shuffleCourtTeams(
      getEligibleCourtPlayers(availableWaiting, playerById),
      playerById,
    );
    if (selected.length !== 4) return;
    setSession((current) => ({
      ...current,
      waiting: current.waiting.filter((id) => !selected.includes(id)),
      courts: current.courts.map((court) =>
        court.id === courtId && court.playerIds.length === 0
          ? { ...court, playerIds: selected }
          : court,
      ),
    }));
  }

  function updateCourtScore(courtId, field, value) {
    setSession((current) => ({
      ...current,
      courts: current.courts.map((court) =>
        court.id === courtId ? { ...court, [field]: value } : court,
      ),
    }));
  }

  function finishGame(courtId, scoreOne, scoreTwo) {
    if (scoreOne === "" || scoreTwo === "") {
      setFormError("Enter both team scores before recording the winner.");
      return false;
    }

    const leftScore = Number(scoreOne);
    const rightScore = Number(scoreTwo);
    if (
      !Number.isInteger(leftScore) ||
      !Number.isInteger(rightScore) ||
      leftScore < 0 ||
      rightScore < 0
    ) {
      setFormError("Enter whole-number scores for both teams.");
      return false;
    }
    if (leftScore === rightScore) {
      setFormError("Final scores cannot be tied.");
      return false;
    }
    if (Math.max(leftScore, rightScore) < 11) {
      setFormError("A team must reach at least 11 points to record a winner.");
      return false;
    }

    const court = session.courts.find((item) => item.id === courtId);
    if (!court || court.playerIds.length !== 4) return false;

    setSession((current) => {
      const returnOrder = court.rotateOnReturn
        ? [court.playerIds[0], court.playerIds[2], court.playerIds[1], court.playerIds[3]]
        : court.playerIds;
      const finishedPlayerIds = returnOrder.filter((id) =>
        current.players.some((player) => player.id === id && player.checkedIn),
      );
      const queue = [...current.waiting, ...finishedPlayerIds];
      const players = recordCourtStats(current.players, court, leftScore, rightScore);
      const playerById = new Map(players.map((player) => [player.id, player]));
      const nextPlayers = shuffleCourtTeams(getEligibleCourtPlayers(queue, playerById), playerById);
      const nextPlayerIds = new Set(nextPlayers);

      return {
        ...current,
        players,
        waiting: nextPlayers.length ? queue.filter((id) => !nextPlayerIds.has(id)) : queue,
        courts: current.courts.map((item) =>
          item.id === courtId
            ? { ...item, playerIds: nextPlayers, scoreOne: "", scoreTwo: "", rotateOnReturn: false }
            : item,
        ),
      };
    });
    setFormError("");
    return true;
  }

  function finishSession() {
    if (session.finished) return;

    const activeCourts = session.courts.filter((court) => court.playerIds.length === 4);
    const invalidCourt = activeCourts.find((court) => {
      if (court.scoreOne === "" && court.scoreTwo === "") return false;
      if (court.scoreOne === "" || court.scoreTwo === "") return true;
      const scoreOne = Number(court.scoreOne);
      const scoreTwo = Number(court.scoreTwo);
      return (
        !Number.isInteger(scoreOne) ||
        !Number.isInteger(scoreTwo) ||
        scoreOne < 0 ||
        scoreTwo < 0 ||
        scoreOne === scoreTwo
      );
    });

    if (invalidCourt) {
      setFormError(
        `Enter different whole-number scores for ${invalidCourt.name}, or clear both scores. Time-out scores can be below 11.`,
      );
      return;
    }

    setFormError("");
    setActiveTab("Courts");
    setShowFinishSummary(false);
    window.clearTimeout(finishSummaryTimeoutRef.current);
    setSession((current) => {
      let players = current.players;
      const finalCourts = current.courts.filter(
        (court) =>
          court.playerIds.length === 4 &&
          (court.scoreOne !== "" || court.scoreTwo !== ""),
      );
      for (const court of finalCourts) {
        players = recordCourtStats(
          players,
          court,
          Number(court.scoreOne),
          Number(court.scoreTwo),
        );
      }

      return {
        ...current,
        players,
        waiting: [],
        finished: true,
        courts: current.courts.map((court) => ({
          ...court,
          playerIds: [],
          scoreOne: "",
          scoreTwo: "",
          rotateOnReturn: false,
        })),
      };
    });
    finishSummaryTimeoutRef.current = window.setTimeout(
      () => setShowFinishSummary(true),
      400,
    );
  }

  function resetSession() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      console.error("Could not clear the saved PaddleStacking session.", error);
      setStorageError("Saved data could not be cleared. Check your browser storage settings.");
      setIsResetDialogOpen(false);
      return;
    }

    setIsResetDialogOpen(false);
    setSession(createInitialState());
    setShowFinishSummary(false);
    window.clearTimeout(finishSummaryTimeoutRef.current);
    setActiveTab("Courts");
    setPlayerName("");
    setPlayersPage(1);
    setCourtName("");
    setFormError("");
    setStandingsSort("points");
  }

  function addCourt(event) {
    event.preventDefault();
    const name = courtName.trim();
    if (!name) return;
    if (session.courts.some((court) => court.name.toLowerCase() === name.toLowerCase())) {
      setFormError("A court with that name already exists.");
      return;
    }
    setSession((current) => ({
      ...current,
      courts: [...current.courts, { id: makeId(), name, playerIds: [], scoreOne: "", scoreTwo: "", rotateOnReturn: false }],
    }));
    setCourtName("");
    setFormError("");
  }

  function removeCourt(courtId) {
    const court = session.courts.find((item) => item.id === courtId);
    if (!court || court.playerIds.length) return;
    setSession((current) => ({
      ...current,
      courts: current.courts.filter((item) => item.id !== courtId),
    }));
  }

  const standings = [...session.players].sort((a, b) => {
    const aStats = playerStats(a);
    const bStats = playerStats(b);
    const primary =
      standingsSort === "points"
        ? (bStats.pointPercentage ?? -1) - (aStats.pointPercentage ?? -1)
        : (bStats.winPercentage ?? -1) - (aStats.winPercentage ?? -1);
    if (primary) return primary;
    const secondary =
      standingsSort === "points"
        ? (bStats.winPercentage ?? -1) - (aStats.winPercentage ?? -1)
        : (bStats.pointPercentage ?? -1) - (aStats.pointPercentage ?? -1);
    return secondary || a.name.localeCompare(b.name);
  });

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => event.preventDefault()}>
          <img className="brand-mark" src="/favicon.svg" alt="" aria-hidden="true" />
          <span className="brand-copy">
            <span className="brand-name">Paddle<span className="brand-accent">Stacking</span></span>
            <span className="brand-subtitle">Free app for players</span>
          </span>
        </a>
        <div className="venue-label">OPEN PLAY</div>
        <nav className="main-nav" aria-label="Main navigation">
          {[
            { name: "Courts", icon: "▦" },
            { name: "Players", icon: "♧" },
            { name: "Standings", icon: "↗" },
          ].map((item) => (
            <button
              className={`nav-item ${activeTab === item.name ? "selected" : ""}`}
              key={item.name}
              disabled={session.finished && item.name === "Players"}
              onClick={() => setActiveTab(item.name)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{item.name}</span>
              {item.name === "Players" && <span className="nav-count">{activeCount}</span>}
            </button>
          ))}
        </nav>
        <div className="theme-control">
          <div className="theme-control-heading">
            <strong>Appearance</strong>
            <span>{themePreference === "system" ? "System" : `${activeTheme} mode`}</span>
          </div>
          <button
            className={`theme-toggle ${activeTheme === "dark" ? "theme-toggle-dark" : ""}`}
            type="button"
            role="switch"
            aria-checked={activeTheme === "dark"}
            aria-label={`Switch to ${activeTheme === "dark" ? "light" : "dark"} mode`}
            onClick={() => chooseTheme(activeTheme === "dark" ? "light" : "dark")}
          >
            <span className="theme-icon" aria-hidden="true">{activeTheme === "dark" ? "☾" : "☀"}</span>
            <span>{activeTheme === "dark" ? "Dark mode" : "Light mode"}</span>
            <span className="theme-switch-track" aria-hidden="true"><span /></span>
          </button>
          {themePreference !== "system" && (
            <button className="system-theme-button" type="button" onClick={() => chooseTheme("system")}>
              Use system preference
            </button>
          )}
        </div>
        <div className="sidebar-footer">
          <span className="online-dot" />
          <div>
            <strong>Local session</strong>
              <span>Auto-saved on this device</span>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Open play <span>/</span> Today</div>
          <div className="topbar-right">
            <button
              className="mobile-theme-toggle"
              type="button"
              aria-label={`Switch to ${activeTheme === "dark" ? "light" : "dark"} mode`}
              onClick={() => chooseTheme(activeTheme === "dark" ? "light" : "dark")}
            >
              <span aria-hidden="true">{activeTheme === "dark" ? "☾" : "☀"}</span>
            </button>
            <span className={`live-pill ${session.finished ? "session-complete" : ""}`}>
              <span /> {session.finished ? "SESSION COMPLETE" : "SESSION LIVE"}
            </span>
            <span className="today-date">{new Intl.DateTimeFormat("en", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }).format(new Date())}</span>
          </div>
        </header>

        <div className="page-wrap">
          <section className="page-heading">
            <div>
              <p className="eyebrow">YOUR COURT, YOUR QUEUE</p>
              <h1>
                {activeTab === "Courts"
                  ? session.finished && showFinishSummary ? "Session results" : "Court overview"
                  : activeTab}
              </h1>
              <p className="page-description">
                {activeTab === "Courts"
                  ? session.finished
                    ? "Final player rankings for this session."
                    : "At time-out, enter current scores and finish the session to see the overall top three."
                  : activeTab === "Players"
                    ? "Check players in and manage who's waiting to play."
                    : "Track results and see how everyone is playing."}
              </p>
            </div>
            <div className="heading-actions">
              <div className="heading-stats">
                <div><span className="stat-dot green" /><strong>{activeCount}</strong><span>checked in</span></div>
                <div><span className="stat-dot orange" /><strong>{waitingCount}</strong><span>on standby</span></div>
              </div>
              {!session.finished && (
                <button
                  className="finish-session-button"
                  type="button"
                  disabled={!session.players.length}
                  onClick={finishSession}
                >
                  Finish session
                </button>
              )}
              <button className="reset-button" type="button" onClick={() => setIsResetDialogOpen(true)}>Reset session</button>
            </div>
          </section>

          <dialog
            ref={resetDialogRef}
            className="reset-dialog"
            aria-labelledby="reset-dialog-title"
            aria-describedby="reset-dialog-description"
            onCancel={(event) => {
              event.preventDefault();
              setIsResetDialogOpen(false);
            }}
          >
            <div className="reset-dialog-icon" aria-hidden="true">!</div>
            <h2 id="reset-dialog-title">Reset this session?</h2>
            <p id="reset-dialog-description">
              All players, scores, standings, the queue, and court assignments will be cleared.
              This action cannot be undone.
            </p>
            <div className="reset-dialog-actions">
              <button className="button button-light" type="button" onClick={() => setIsResetDialogOpen(false)}>
                Cancel
              </button>
              <button className="button reset-dialog-confirm" type="button" onClick={resetSession}>
                Reset session
              </button>
            </div>
          </dialog>

          {storageError && <div className="notice" role="status">{storageError}</div>}
          {formError && (
            <div className="notice error-notice" role="alert">
              <span>{formError}</span>
              <button onClick={() => setFormError("")} aria-label="Dismiss message">×</button>
            </div>
          )}

          {activeTab === "Courts" && (
            session.finished && showFinishSummary ? (
              <SessionResults
                players={session.players}
                organizerName={session.organizerName}
                rankingMetric={session.rankingMetric}
                onRankingMetricChange={(rankingMetric) =>
                  setSession((current) => ({ ...current, rankingMetric }))
                }
              />
            ) : (
            <div className={`dashboard-layout ${session.finished ? "session-finishing" : ""}`}>
              <section className="content-column">
                <div className="section-heading">
                  <div className="courts-title-group">
                    <div>
                      <h2>Courts <span className="subtle-count">{session.courts.length}</span></h2>
                      <p>At time-out, enter current non-tied scores. Blank games are not counted.</p>
                    </div>
                    {session.organizerName?.trim() && (
                      <div className="court-organizer-badge">
                        <span>ORGANIZED BY</span>
                        <strong>{session.organizerName.trim()}</strong>
                      </div>
                    )}
                  </div>
                  <form className="add-court-form" onSubmit={addCourt}>
                    <input
                      aria-label="New court name"
                      value={courtName}
                      onChange={(event) => setCourtName(event.target.value)}
                      placeholder="Court name"
                      maxLength={24}
                    />
                    <button className="button button-light" type="submit">+ Add court</button>
                  </form>
                </div>
                {session.courts.length ? (
                  <div className="court-grid">
                    {session.courts.map((court, index) => (
                      <CourtCard
                        key={court.id}
                        court={court}
                        index={index}
                        players={court.playerIds.map((id) => playerById.get(id)).filter(Boolean)}
                        scoreOne={court.scoreOne ?? ""}
                        scoreTwo={court.scoreTwo ?? ""}
                        canStart={getEligibleCourtPlayers(availableWaiting, playerById).length === 4}
                        onStart={() => sendNextToCourt(court.id)}
                        onFinish={(left, right) => finishGame(court.id, left, right)}
                        onScoreChange={(field, value) => updateCourtScore(court.id, field, value)}
                        onRemove={() => removeCourt(court.id)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="empty-card">
                    <span className="empty-icon">▦</span>
                    <h3>No courts yet</h3>
                    <p>Add a court to start organizing games.</p>
                  </div>
                )}
              </section>
              <div className="sidebar-column">
                <StandbyPanel
                  players={availableWaiting.map((id) => playerById.get(id)).filter(Boolean)}
                  courts={session.courts}
                  onViewPlayers={() => setActiveTab("Players")}
                />
                <TopPlayersPanel players={session.players} />
              </div>
            </div>
            )
          )}

          {activeTab === "Players" && (
            <div className="players-layout">
              <div className="checkin-column">
                <section className="panel checkin-panel">
                  <div className="panel-heading">
                    <div>
                      <p className="eyebrow">WELCOME TO THE COURT</p>
                      <h2>Player check-in</h2>
                      <p>Add a player to today's standby queue.</p>
                    </div>
                    <span className="checkin-icon">＋</span>
                  </div>
                  <form className="checkin-form" onSubmit={addPlayer}>
                    <label>
                      Player name
                      <input
                        value={playerName}
                        onChange={(event) => setPlayerName(event.target.value)}
                        placeholder="e.g. Alex Morgan"
                        maxLength={40}
                      />
                    </label>
                    <label>
                      Skill level <span className="optional-label">optional</span>
                      <select value={playerSkill} onChange={(event) => setPlayerSkill(event.target.value)}>
                        <option value="2.0">2.0 · Beginner</option>
                        <option value="2.5">2.5 · Beginner+</option>
                        <option value="3.0">3.0 · Intermediate</option>
                        <option value="3.5">3.5 · Intermediate+</option>
                        <option value="4.0">4.0 · Advanced</option>
                        <option value="4.5">4.5 · Advanced+</option>
                        <option value="5.0">5.0 · Expert</option>
                      </select>
                    </label>
                    <button className="button button-primary" type="submit">Check in player <span>→</span></button>
                  </form>
                </section>
                <section className="panel organizer-panel">
                  <div className="organizer-heading">
                    <div>
                      <p className="eyebrow">GAME DETAILS</p>
                      <h2>Organizer</h2>
                      <p>This name appears in the Courts section.</p>
                    </div>
                    <span className="organizer-icon" aria-hidden="true">♙</span>
                  </div>
                  <label className="organizer-field">
                    Organizer name
                    <input
                      aria-label="Game organizer name"
                      value={session.organizerName ?? ""}
                      onChange={(event) =>
                        setSession((current) => ({ ...current, organizerName: event.target.value }))
                      }
                      placeholder="e.g. Alex Morgan"
                      maxLength={50}
                    />
                  </label>
                </section>
                <PlayerPreviewPanel shareUrl={playerViewUrl} />
              </div>
              <section className="panel roster-panel">
                <div className="section-heading roster-heading">
                  <div>
                    <h2>Today's players <span className="subtle-count">{activeCount}</span></h2>
                    <p>Checked-in players are added to the end of standby.</p>
                  </div>
                </div>
                {session.players.length ? (
                  <div className="roster-list">
                    {visiblePlayers.map((player) => {
                      const onCourt = playingIds.has(player.id);
                      const partner = player.partnerId ? playerById.get(player.partnerId) : null;
                      const partnerOptions = session.players.filter(
                        (candidate) =>
                          candidate.id !== player.id &&
                          (candidate.checkedIn || candidate.id === player.partnerId) &&
                          (!candidate.partnerId || candidate.partnerId === player.id),
                      );
                      return (
                        <div className="roster-row" key={player.id}>
                          <PlayerAvatar name={player.name} />
                          <div className="roster-name">
                            <strong>{player.name}</strong>
                            <span>
                              {player.skill} skill · {playerStats(player).games} games
                              {player.partnerId && ` · Fixed: ${partner?.name ?? "partner"}`}
                            </span>
                          </div>
                          <span className={`status-tag ${player.checkedIn ? (onCourt ? "playing" : "waiting") : "checked-out"}`}>
                            {onCourt ? "Playing" : player.checkedIn ? "Standby" : "Checked out"}
                          </span>
                          <div className="roster-actions">
                            <select
                              className="partner-select"
                              aria-label={`Fixed partner for ${player.name}`}
                              value={player.partnerId ?? ""}
                              disabled={!player.checkedIn && !player.partnerId}
                              onChange={(event) => setFixedPartner(player.id, event.target.value)}
                            >
                              <option value="">No fixed partner</option>
                              {partnerOptions.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.name}
                                </option>
                              ))}
                            </select>
                            <button
                              className="text-button"
                              onClick={() => toggleCheckIn(player.id)}
                              disabled={onCourt}
                            >
                              {player.checkedIn ? "Check out" : "Check in"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty-card roster-empty">
                    <span className="empty-icon">♧</span>
                    <h3>No players checked in</h3>
                    <p>Add your first player above to get the queue going.</p>
                  </div>
                )}
                {totalPlayerPages > 1 && (
                  <nav className="roster-pagination" aria-label="Today's players pages">
                    <span>
                      Showing {playerPageStart + 1}–{Math.min(playerPageStart + ROSTER_PAGE_SIZE, session.players.length)} of {session.players.length}
                    </span>
                    <div className="roster-pagination-controls">
                      <button
                        type="button"
                        onClick={() => setPlayersPage((page) => Math.max(1, page - 1))}
                        disabled={playersPage === 1}
                        aria-label="Previous player page"
                      >
                        Previous
                      </button>
                      <span>Page {playersPage} of {totalPlayerPages}</span>
                      <button
                        type="button"
                        onClick={() => setPlayersPage((page) => Math.min(totalPlayerPages, page + 1))}
                        disabled={playersPage === totalPlayerPages}
                        aria-label="Next player page"
                      >
                        Next
                      </button>
                    </div>
                  </nav>
                )}
              </section>
            </div>
          )}

          {activeTab === "Standings" && (
            <section className="panel standings-panel">
              <div className="section-heading standings-heading">
                <div>
                  <h2>Player standings</h2>
                  <p>Point % = points scored ÷ total points played. Win % = games won ÷ games played.</p>
                </div>
                <div className="sort-control" aria-label="Sort standings">
                  <span>Sort by</span>
                  <button
                    className={standingsSort === "points" ? "active" : ""}
                    onClick={() => setStandingsSort("points")}
                  >Points %</button>
                  <button
                    className={standingsSort === "wins" ? "active" : ""}
                    onClick={() => setStandingsSort("wins")}
                  >Win %</button>
                </div>
              </div>
              {standings.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>RANK</th><th>PLAYER</th><th>STATUS</th><th>GAMES</th>
                        <th>W–L</th><th>POINTS</th><th>POINT %</th><th>WIN %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {standings.map((player, index) => {
                        const stats = playerStats(player);
                        return (
                          <tr key={player.id}>
                            <td><span className={`rank ${index === 0 && stats.games ? "rank-first" : ""}`}>{String(index + 1).padStart(2, "0")}</span></td>
                            <td>
                              <div className="table-player"><PlayerAvatar name={player.name} small /><strong>{player.name}</strong></div>
                            </td>
                            <td><span className={`status-tag ${player.checkedIn ? (playingIds.has(player.id) ? "playing" : "waiting") : "checked-out"}`}>{playingIds.has(player.id) ? "Playing" : player.checkedIn ? "Checked in" : "Checked out"}</span></td>
                            <td>{stats.games}</td>
                            <td>{player.wins}–{player.losses}</td>
                            <td>{player.pointsFor}–{player.pointsAgainst}</td>
                            <td><strong className="metric-value">{stats.pointPercentage === null ? "—" : percent(stats.pointPercentage)}</strong></td>
                            <td><strong className="metric-value">{stats.winPercentage === null ? "—" : percent(stats.winPercentage)}</strong></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-card standings-empty">
                  <span className="empty-icon">↗</span>
                  <h3>Standings are warming up</h3>
                  <p>Check in players and finish a game to see the leaderboard.</p>
                </div>
              )}
              <div className="standings-footnote"><span>ⓘ</span> Standings update as soon as a game score is saved. Players with no completed games show —.</div>
            </section>
          )}

          <footer className="page-footer">
            <span>Made for good games.</span>
            <span><span className="online-dot" /> Data is stored on this device only</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function PlayerPreviewPanel({ shareUrl }) {
  return (
    <section className="panel player-preview-panel">
      <div className="organizer-heading">
        <div>
          <p className="eyebrow">PLAYER ACCESS</p>
          <h2>Player Preview</h2>
          <p>Open a live view of the players and standings.</p>
        </div>
        <span className="organizer-icon" aria-hidden="true">↗</span>
      </div>
      <p className="player-preview-description">
        The preview updates automatically in other tabs using this browser.
      </p>
      <a className="button button-outline player-preview-button" href={shareUrl} target="_blank" rel="noreferrer">
        Preview player view
      </a>
    </section>
  );
}

function PlayerSnapshotPage({ snapshot, error, syncError }) {
  const [theme] = useState(() => {
    try {
      const preference = localStorage.getItem(THEME_STORAGE_KEY);
      if (preference === "light" || preference === "dark") return preference;
    } catch (storageError) {
      console.error("Could not load the viewer theme preference.", storageError);
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (error || !snapshot) {
    return (
      <main className="player-view-page">
        <section className="panel player-view-error">
          <img src="/favicon.svg" alt="" />
          <h1>Player view unavailable</h1>
          <p>{error || "This player view could not be opened."}</p>
        </section>
      </main>
    );
  }

  if (snapshot.sessionFinished) {
    return (
      <main className="player-view-page">
        <div className="player-view-content">
          <SessionResults
            players={snapshot.players}
            organizerName={snapshot.organizerName}
            rankingMetric={snapshot.rankingMetric}
            showRankingControls={false}
          />
          <PlayerStandingsPanel
            players={snapshot.players}
            isFinal
            rankingMetric={snapshot.rankingMetric}
          />
          {syncError && <p className="player-view-sync-error" role="status">{syncError}</p>}
          <p className="player-view-disclaimer">Final results for this session.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="player-view-page">
      <div className="player-view-content">
        <header className="player-view-header">
          <img src="/favicon.svg" alt="" />
          <div>
            <p className="eyebrow">PADDLESTACKING · PLAYER VIEW</p>
            <h1>Open play</h1>
            <p>Live standings and games for checked-in players.</p>
          </div>
          <div className="player-view-organizer">
            <span>ORGANIZED BY</span>
            <strong>{snapshot.organizerName}</strong>
          </div>
          <p className="player-view-timestamp">
            Updated {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(snapshot.generatedAt))}
          </p>
        </header>

        <section className="panel player-view-section">
          <div className="section-heading">
            <div>
              <h2>Who's playing <span className="subtle-count">{snapshot.courts.length * 4}</span></h2>
              <p>Current court assignments for checked-in players.</p>
            </div>
          </div>
          {snapshot.courts.length ? (
            <div className="player-view-courts">
              {snapshot.courts.map((court, index) => (
                <article className="player-view-court" key={`${court.name}-${index}`}>
                  <div className="player-view-court-heading">
                    <h3>{court.name}</h3>
                    <span>
                      {court.scoreOne || court.scoreTwo
                        ? `${court.scoreOne || "0"} – ${court.scoreTwo || "0"}`
                        : "In progress"}
                    </span>
                  </div>
                  {court.teams.map((team, teamIndex) => (
                    <div className="player-view-team" key={`${court.name}-team-${teamIndex}`}>
                      <span>TEAM {teamIndex === 0 ? "A" : "B"}</span>
                      <strong>{team.join(" · ")}</strong>
                    </div>
                  ))}
                </article>
              ))}
            </div>
          ) : (
            <p className="player-view-empty">No games are currently in progress.</p>
          )}
          <p className="player-view-live-note">Updates automatically in this browser when the organizer changes the session.</p>
        </section>

        <PlayerStandingsPanel players={snapshot.players} />

        {syncError && <p className="player-view-sync-error" role="status">{syncError}</p>}
        <p className="player-view-disclaimer">
          Read-only view. Live updates work only in tabs on this browser; other devices show the QR snapshot.
        </p>
      </div>
    </main>
  );
}

function PlayerStandingsPanel({ players, isFinal = false, rankingMetric = "pointPercentage" }) {
  const [standingsSort, setStandingsSort] = useState({
    metric: isFinal ? rankingMetric : "pointPercentage",
    direction: "desc",
  });
  const podiumPlayers = new Set(
    isFinal
      ? rankPlayers(players, rankingMetric).map((entry) => entry.player)
      : [],
  );
  const standings = [...players]
    .sort((first, second) => {
      const aStats = playerStats(first);
      const bStats = playerStats(second);
      const aValue =
        standingsSort.metric === "wins" ? first.wins :
        standingsSort.metric === "points" ? first.pointsFor :
        aStats[standingsSort.metric];
      const bValue =
        standingsSort.metric === "wins" ? second.wins :
        standingsSort.metric === "points" ? second.pointsFor :
        bStats[standingsSort.metric];

      if (aValue === null || bValue === null) {
        if (aValue !== bValue) return aValue === null ? 1 : -1;
      }

      const primary = (bValue ?? 0) - (aValue ?? 0);
      if (primary) return standingsSort.direction === "desc" ? primary : -primary;

      if (standingsSort.metric === "wins") {
        const losses = first.losses - second.losses;
        if (losses) return standingsSort.direction === "desc" ? losses : -losses;
      }

      if (standingsSort.metric === "pointPercentage" || standingsSort.metric === "winPercentage") {
        const tieBreakerMetric =
          standingsSort.metric === "pointPercentage" ? "winPercentage" : "pointPercentage";
        const tieBreaker =
          (bStats[tieBreakerMetric] ?? -1) - (aStats[tieBreakerMetric] ?? -1);
        if (tieBreaker) return tieBreaker;
      }

      return first.name.localeCompare(second.name);
    })
    .map((player, index) => ({ player, rank: index + 1 }))
    .filter(({ player }) => !podiumPlayers.has(player));

  function setSortMetric(metric) {
    setStandingsSort((current) => ({
      metric,
      direction:
        current.metric === metric && current.direction === "desc" ? "asc" : "desc",
    }));
  }

  function sortHeading(label, metric, title) {
    const active = standingsSort.metric === metric;
    const direction = active ? standingsSort.direction : "desc";
    return (
      <th aria-sort={active ? (direction === "desc" ? "descending" : "ascending") : "none"}>
        <button
          className="player-view-sort-button"
          type="button"
          aria-label={`${title}${active ? `, sorted ${direction === "desc" ? "descending" : "ascending"}` : ""}`}
          onClick={() => setSortMetric(metric)}
        >
          {label}
          {active && <span aria-hidden="true">{direction === "desc" ? " ↓" : " ↑"}</span>}
        </button>
      </th>
    );
  }

  return (
    <section className="panel player-view-section player-view-standings">
      <div className="section-heading">
        <div>
          <h2>
            {isFinal ? "Final player standings" : "Player standings"}{" "}
            <span className="subtle-count">{standings.length}</span>
          </h2>
          <p>
            {isFinal
              ? `Remaining players, ranked by ${rankingMetric === "pointPercentage" ? "Point %" : "Win %"} then ${rankingMetric === "pointPercentage" ? "Win %" : "Point %"}.`
              : "Current standings for checked-in players. Scores update automatically in this browser."}
          </p>
        </div>
      </div>
      {standings.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>RANK</th><th>PLAYER</th><th>STATUS</th><th>GAMES</th>
                {sortHeading("W–L", "wins", "Sort by wins")}
                {sortHeading("POINTS", "points", "Sort by points scored")}
                {sortHeading("POINT %", "pointPercentage", "Sort by point percentage")}
                {sortHeading("WIN %", "winPercentage", "Sort by win percentage")}
              </tr>
            </thead>
            <tbody>
              {standings.map(({ player, rank }) => {
                const stats = playerStats(player);
                return (
                  <tr key={`${player.name}-${rank}`}>
                    <td>{String(rank).padStart(2, "0")}</td>
                    <td>
                      <div className="table-player">
                        <PlayerAvatar name={player.name} small />
                        <strong>{player.name}</strong>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`status-tag ${
                          isFinal ? "finished" : player.isPlaying ? "playing" : "waiting"
                        }`}
                      >
                        {isFinal ? "Finished" : player.isPlaying ? "Playing" : "Checked in"}
                      </span>
                    </td>
                    <td>{stats.games}</td>
                    <td>{player.wins}–{player.losses}</td>
                    <td>{player.pointsFor}–{player.pointsAgainst}</td>
                    <td>{stats.pointPercentage === null ? "—" : percent(stats.pointPercentage)}</td>
                    <td>{stats.winPercentage === null ? "—" : percent(stats.winPercentage)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="player-view-empty">
          {isFinal
            ? "All ranked players are shown in the Top 3 above."
            : "No players are currently checked in."}
        </p>
      )}
    </section>
  );
}

function CourtCard({ court, index, players, scoreOne, scoreTwo, canStart, onStart, onFinish, onScoreChange, onRemove }) {
  const isPlaying = players.length === 4;

  function submitScore(event) {
    event.preventDefault();
    onFinish(scoreOne, scoreTwo);
  }

  return (
    <article className={`court-card ${isPlaying ? "court-active" : ""}`}>
      <div className="court-card-top">
        <div className="court-title-wrap">
          <span className={`court-number ${isPlaying ? "active-number" : ""}`}>{String(index + 1).padStart(2, "0")}</span>
          <div>
            <h3>{court.name}</h3>
            <span className="court-status">{isPlaying ? "GAME IN PROGRESS" : "READY FOR PLAYERS"}</span>
          </div>
        </div>
        {!isPlaying && <button className="icon-button" onClick={onRemove} title="Remove court" aria-label={`Remove ${court.name}`}>×</button>}
        {isPlaying && <span className="playing-pulse" />}
      </div>
      {isPlaying ? (
        <>
          <div className="teams">
            <div className="team">
              <span className="team-label">TEAM A</span>
              {players.slice(0, 2).map((player) => <span className="team-player" key={player.id}>{player.name}</span>)}
            </div>
            <span className="versus">VS</span>
            <div className="team team-right">
              <span className="team-label">TEAM B</span>
              {players.slice(2, 4).map((player) => <span className="team-player" key={player.id}>{player.name}</span>)}
            </div>
          </div>
          <form className="score-form" onSubmit={submitScore}>
            <label>
              <span>TEAM A SCORE</span>
              <input aria-label={`${court.name} Team A score`} type="number" min="0" step="1" value={scoreOne} onChange={(event) => onScoreChange("scoreOne", event.target.value)} placeholder="0" required />
            </label>
            <span className="score-divider">—</span>
            <label>
              <span>TEAM B SCORE</span>
              <input aria-label={`${court.name} Team B score`} type="number" min="0" step="1" value={scoreTwo} onChange={(event) => onScoreChange("scoreTwo", event.target.value)} placeholder="0" required />
            </label>
            <button className="visually-hidden-submit" type="submit" aria-label="Record final score" />
            <span className="score-hint">Enter both scores, then press Enter or Done. First team to 11 wins automatically.</span>
          </form>
        </>
      ) : (
        <div className="court-empty">
          <div className="court-illustration" aria-hidden="true">
            <span /><span /><span /><span />
          </div>
          <p>Waiting for the next game</p>
          <button className="button button-light start-button" onClick={onStart} disabled={!canStart}>
            {canStart ? "Send next 4 players" : "Need 4 players to start"}
            {canStart && <span>→</span>}
          </button>
        </div>
      )}
    </article>
  );
}

function StandbyPanel({ players, courts, onViewPlayers }) {
  const [queuePage, setQueuePage] = useState(1);
  const openCourts = courts.filter((court) => !court.playerIds.length).length;
  const totalQueuePages = Math.max(1, Math.ceil(players.length / QUEUE_PAGE_SIZE));
  const currentQueuePage = Math.min(queuePage, totalQueuePages);
  const queueStartIndex = (currentQueuePage - 1) * QUEUE_PAGE_SIZE;
  const visibleQueuePlayers = players.slice(queueStartIndex, queueStartIndex + QUEUE_PAGE_SIZE);
  const firstQueuePosition = queueStartIndex + 1;
  const lastQueuePosition = Math.min(queueStartIndex + QUEUE_PAGE_SIZE, players.length);

  useEffect(() => {
    setQueuePage((page) => Math.min(page, totalQueuePages));
  }, [totalQueuePages]);

  return (
    <aside className="standby-panel panel">
      <div className="standby-heading">
        <div>
          <div className="standby-title"><span className="standby-dot" /> Standby queue</div>
          <p>Same-result players are grouped when possible; teammates rotate unless fixed.</p>
        </div>
        <span className="queue-count">{players.length}</span>
      </div>
      <div className="queue-summary">
        <span>{players.length} waiting</span>
        <span>{openCourts} courts open</span>
      </div>
      {players.length ? (
        <>
          <div className="queue-list">
            {visibleQueuePlayers.map((player, index) => {
              const position = firstQueuePosition + index;
              return (
                <div className="queue-row" key={player.id}>
                  <span className="queue-position">{String(position).padStart(2, "0")}</span>
                  <PlayerAvatar name={player.name} small />
                  <div className="queue-player">
                    <strong>{player.name}</strong>
                    <span>Level {player.skill}</span>
                  </div>
                  {position <= QUEUE_PAGE_SIZE && <span className="up-next">UP NEXT</span>}
                </div>
              );
            })}
          </div>
          {totalQueuePages > 1 && (
            <nav className="queue-pagination roster-pagination" aria-label="Standby queue pages">
              <div className="roster-pagination-controls">
                <button
                  type="button"
                  aria-label="Previous queue page"
                  onClick={() => setQueuePage((page) => Math.max(1, page - 1))}
                  disabled={currentQueuePage === 1}
                >
                  Previous
                </button>
                <span>
                  {firstQueuePosition === lastQueuePosition
                    ? `Player ${firstQueuePosition} of ${players.length}`
                    : `Players ${firstQueuePosition}-${lastQueuePosition} of ${players.length}`}
                </span>
                <button
                  type="button"
                  aria-label="Next queue page"
                  onClick={() => setQueuePage((page) => Math.min(totalQueuePages, page + 1))}
                  disabled={currentQueuePage === totalQueuePages}
                >
                  Next
                </button>
              </div>
            </nav>
          )}
        </>
      ) : (
        <div className="queue-empty">
          <span className="queue-empty-icon">⌁</span>
          <strong>Queue is clear</strong>
          <span>Check in players to fill the next game.</span>
        </div>
      )}
      <button className="button button-outline queue-action" onClick={onViewPlayers}>
        Check in players <span>→</span>
      </button>
    </aside>
  );
}

function SessionResults({
  players,
  organizerName,
  rankingMetric = "pointPercentage",
  onRankingMetricChange,
  showRankingControls = true,
}) {
  const podium = rankPlayers(players, rankingMetric);
  const tieBreakerLabel = rankingMetric === "pointPercentage" ? "Win %" : "Point %";
  const places = ["1ST", "2ND", "3RD"];
  const confettiPieces = Array.from({ length: 12 }, (_, index) => index);
  const championBurstVectors = [
    [-48, -42], [-28, -58], [0, -64], [28, -56],
    [48, -38], [58, -10], [48, 24], [24, 42],
    [-8, 50], [-36, 38], [-56, 12], [-20, -12],
  ];
  const triangleBurstVectors = [
    [-48, -30], [-24, -48], [4, -54], [34, -42],
    [52, -14], [48, 20], [24, 44], [-8, 52],
    [-40, 38], [-54, 8], [-30, -4], [18, 14],
  ];

  return (
    <section className="panel session-results" aria-labelledby="session-results-title" aria-live="polite">
      <div className="session-results-organizer">
        <span>HOST / ORGANIZER</span>
        <strong>{organizerName?.trim() || "Organizer not specified"}</strong>
      </div>
      <div className="session-results-heading">
        <p className="eyebrow">SESSION COMPLETE</p>
        <h2 id="session-results-title">Top 3 overall</h2>
        <p className="session-results-description">
          Ranked by {rankingMetric === "pointPercentage" ? "Point %" : "Win %"}, with {tieBreakerLabel} as the tiebreaker.
        </p>
        {showRankingControls && (
          <div className="session-results-sort" role="group" aria-label="Choose the champion ranking">
            <button
              type="button"
              aria-pressed={rankingMetric === "pointPercentage"}
              onClick={() => onRankingMetricChange("pointPercentage")}
            >
              Point %
            </button>
            <button
              type="button"
              aria-pressed={rankingMetric === "winPercentage"}
              onClick={() => onRankingMetricChange("winPercentage")}
            >
              Win %
            </button>
          </div>
        )}
      </div>
      {podium.length ? (
        <ol className="session-podium">
          {podium.map((entry, index) => (
            <li className={`session-podium-place podium-place-${index + 1}`} key={entry.player.id}>
              {index === 0 && (
                <span className="podium-confetti podium-confetti-champion" aria-hidden="true">
                  <span className="podium-crown">👑</span>
                  {confettiPieces.map((particleIndex) => {
                    const vector = championBurstVectors[particleIndex];
                    return (
                      <i
                        className="podium-confetti-piece"
                        key={particleIndex}
                        style={{
                          left: "50%",
                          top: "26%",
                          "--burst-x": `${vector[0]}px`,
                          "--burst-y": `${vector[1]}px`,
                        }}
                      />
                    );
                  })}
                </span>
              )}
              {index > 0 && (
                <span
                  className={`podium-confetti ${
                    index === 1 ? "podium-confetti-rain" : "podium-confetti-triangles"
                  }`}
                  aria-hidden="true"
                >
                  {confettiPieces.map((particleIndex) => {
                    const isRain = index === 1;
                    const vector = triangleBurstVectors[particleIndex];
                    return (
                      <i
                        className="podium-confetti-piece"
                        key={particleIndex}
                        style={
                          isRain
                            ? {
                                left: `${5 + ((particleIndex * 29) % 90)}%`,
                                top: `${-10 - (particleIndex % 4) * 15}px`,
                                animationDelay: `${(particleIndex % 8) * 0.11}s`,
                              }
                            : {
                                left: "50%",
                                top: "50%",
                                animationDelay: `${(particleIndex % 6) * 0.1}s`,
                                "--burst-x": `${vector[0]}px`,
                                "--burst-y": `${vector[1]}px`,
                              }
                        }
                      />
                    );
                  })}
                </span>
              )}
              <span className="session-podium-rank">{places[index]}</span>
              <PlayerAvatar name={entry.player.name} />
              <strong className="session-podium-name">{entry.player.name}</strong>
              <div className="session-podium-stats">
                <span>POINT % <strong>{percent(entry.pointPercentage)}</strong></span>
                <span>WIN % <strong>{percent(entry.winPercentage)}</strong></span>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="session-results-empty">No completed games were recorded, so there are no final rankings.</p>
      )}
    </section>
  );
}

function TopPlayersPanel({ players }) {
  return (
    <section className="panel leaders-panel">
      <div className="leaders-heading">
        <div>
          <h2>Session leaders</h2>
          <p>Top three players by each stat.</p>
        </div>
        <span className="leaders-badge">TOP 3</span>
      </div>
      <LeaderboardGroup title="WIN %" metric="winPercentage" leaders={rankPlayers(players, "winPercentage")} />
      <LeaderboardGroup title="POINT %" metric="pointPercentage" leaders={rankPlayers(players, "pointPercentage")} />
    </section>
  );
}

function LeaderboardGroup({ title, metric, leaders }) {
  const places = ["1ST", "2ND", "3RD"];
  return (
    <div className="leaderboard-group">
      <h3>{title}</h3>
      {leaders.length ? (
        <ol className="leaderboard-list">
          {leaders.map((entry, index) => (
            <li className="leaderboard-row" key={entry.player.id}>
              <span className={`leaderboard-place place-${index + 1}`}>{places[index]}</span>
              <strong className="leaderboard-name">{entry.player.name}</strong>
              <span className="leaderboard-value">{percent(entry[metric])}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="leaderboard-empty">Complete a game to see leaders.</p>
      )}
    </div>
  );
}

function PlayerAvatar({ name, small = false }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const palette = ["avatar-green", "avatar-peach", "avatar-blue", "avatar-yellow", "avatar-lilac"];
  const color = palette[(name.charCodeAt(0) || 0) % palette.length];
  return <span className={`player-avatar ${color} ${small ? "avatar-small" : ""}`}>{initials}</span>;
}

export default App;
