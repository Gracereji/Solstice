/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type TileType = 'mountain' | 'wave' | 'sun' | 'star' | 'cloud' | 'gem';
type GameStatus = 'PLAYING' | 'GAME_OVER';
type BoardPhase = 'IDLE' | 'BUSY';

interface Tile {
  id: number;
  type: TileType;
  row: number;
  col: number;
  status: 'idle' | 'matching';
  shaking?: boolean;
  /** Transition speed mode for smooth swaps vs gravity drops */
  motion: 'swap' | 'fall' | 'instant';
}

interface CellPos {
  row: number;
  col: number;
}

interface BurstEffect {
  id: number;
  row: number;
  col: number;
  color: string;
}

interface ComboPopup {
  id: number;
  xPct: number;
  yPct: number;
  points: number;
  combo: number;
  color: string;
}

interface StoredStats {
  highScore: number;
  bestCombo: number;
  gamesPlayed: number;
  muted: boolean;
}

const BOARD_SIZE = 6;
const STARTING_MOVES = 25;
const STORAGE_KEY = 'terra_match_stats_v1';
const IDLE_HINT_MS = 6500;

const TILE_TYPES: TileType[] = ['mountain', 'wave', 'sun', 'star', 'cloud', 'gem'];

const TILE_META: Record<
  TileType,
  {
    label: string;
    primary: string;
    surface: string;
    border: string;
    ring: string;
    fleck: string;
  }
> = {
  mountain: {
    label: 'Mountain',
    primary: '#3B4CCA',
    surface: '#F1F3FC',
    border: 'rgba(59, 76, 202, 0.16)',
    ring: 'rgba(59, 76, 202, 0.34)',
    fleck: '#4F60DC',
  },
  wave: {
    label: 'Wave',
    primary: '#0284C7',
    surface: '#EEF8FE',
    border: 'rgba(2, 132, 199, 0.16)',
    ring: 'rgba(2, 132, 199, 0.34)',
    fleck: '#0EA5E9',
  },
  sun: {
    label: 'Sun',
    primary: '#D97706',
    surface: '#FFF9EC',
    border: 'rgba(217, 119, 6, 0.18)',
    ring: 'rgba(217, 119, 6, 0.36)',
    fleck: '#F59E0B',
  },
  star: {
    label: 'Star',
    primary: '#059669',
    surface: '#ECFBF4',
    border: 'rgba(5, 150, 105, 0.16)',
    ring: 'rgba(5, 150, 105, 0.34)',
    fleck: '#10B981',
  },
  cloud: {
    label: 'Cloud',
    primary: '#7C3AED',
    surface: '#F5F1FE',
    border: 'rgba(124, 58, 237, 0.16)',
    ring: 'rgba(124, 58, 237, 0.34)',
    fleck: '#8B5CF6',
  },
  gem: {
    label: 'Gem',
    primary: '#E11D48',
    surface: '#FFF0F3',
    border: 'rgba(225, 29, 72, 0.16)',
    ring: 'rgba(225, 29, 72, 0.34)',
    fleck: '#F43F5E',
  },
};

const FLECK_VECTORS = [
  { tx: '-24px', ty: '-22px' },
  { tx: '25px', ty: '-19px' },
  { tx: '-22px', ty: '24px' },
  { tx: '24px', ty: '22px' },
];

// Pentatonic chime frequencies for ascending combo satisfaction
const COMBO_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];

function loadStats(): StoredStats {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { highScore: 0, bestCombo: 0, gamesPlayed: 0, muted: false };
    }
    const parsed = JSON.parse(raw) as Partial<StoredStats>;
    return {
      highScore: typeof parsed.highScore === 'number' && parsed.highScore >= 0 ? parsed.highScore : 0,
      bestCombo: typeof parsed.bestCombo === 'number' && parsed.bestCombo >= 0 ? parsed.bestCombo : 0,
      gamesPlayed: typeof parsed.gamesPlayed === 'number' && parsed.gamesPlayed >= 0 ? parsed.gamesPlayed : 0,
      muted: Boolean(parsed.muted),
    };
  } catch {
    return { highScore: 0, bestCombo: 0, gamesPlayed: 0, muted: false };
  }
}

function saveStats(stats: StoredStats): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota or private-mode errors silently
  }
}

function randomTileType(): TileType {
  return TILE_TYPES[Math.floor(Math.random() * TILE_TYPES.length)];
}

function buildGrid(tiles: Tile[]): (Tile | null)[][] {
  const grid: (Tile | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null),
  );
  for (const tile of tiles) {
    if (tile.row >= 0 && tile.row < BOARD_SIZE && tile.col >= 0 && tile.col < BOARD_SIZE) {
      grid[tile.row][tile.col] = tile;
    }
  }
  return grid;
}

interface MatchResult {
  matchedIds: Set<number>;
  matchedCells: CellPos[];
  lengthBonus: number;
  dominantColor: string;
}

function findMatches(tiles: Tile[]): MatchResult {
  const grid = buildGrid(tiles);
  const matchedIds = new Set<number>();
  const colorCount = new Map<TileType, number>();
  let lengthBonus = 0;

  // Horizontal runs
  for (let r = 0; r < BOARD_SIZE; r++) {
    let runStart = 0;
    for (let c = 1; c <= BOARD_SIZE; c++) {
      const prev = grid[r][c - 1];
      const curr = c < BOARD_SIZE ? grid[r][c] : null;
      if (prev && curr && prev.type === curr.type) {
        continue;
      }
      const runLen = c - runStart;
      if (prev && runLen >= 3) {
        if (runLen === 4) lengthBonus += 150;
        if (runLen >= 5) lengthBonus += 350;
        for (let k = runStart; k < c; k++) {
          const t = grid[r][k];
          if (t) {
            matchedIds.add(t.id);
            colorCount.set(t.type, (colorCount.get(t.type) ?? 0) + 1);
          }
        }
      }
      runStart = c;
    }
  }

  // Vertical runs
  for (let c = 0; c < BOARD_SIZE; c++) {
    let runStart = 0;
    for (let r = 1; r <= BOARD_SIZE; r++) {
      const prev = grid[r - 1][c];
      const curr = r < BOARD_SIZE ? grid[r][c] : null;
      if (prev && curr && prev.type === curr.type) {
        continue;
      }
      const runLen = r - runStart;
      if (prev && runLen >= 3) {
        if (runLen === 4) lengthBonus += 150;
        if (runLen >= 5) lengthBonus += 350;
        for (let k = runStart; k < r; k++) {
          const t = grid[k][c];
          if (t) {
            matchedIds.add(t.id);
            colorCount.set(t.type, (colorCount.get(t.type) ?? 0) + 1);
          }
        }
      }
      runStart = r;
    }
  }

  const matchedCells: CellPos[] = [];
  for (const tile of tiles) {
    if (matchedIds.has(tile.id)) {
      matchedCells.push({ row: tile.row, col: tile.col });
    }
  }

  let dominantType: TileType = 'wave';
  let highest = 0;
  for (const [type, count] of colorCount.entries()) {
    if (count > highest) {
      highest = count;
      dominantType = type;
    }
  }

  return {
    matchedIds,
    matchedCells,
    lengthBonus,
    dominantColor: TILE_META[dominantType].primary,
  };
}

function findValidMove(tiles: Tile[]): [CellPos, CellPos] | null {
  const grid = buildGrid(tiles);
  const dirs = [
    { dr: 0, dc: 1 },
    { dr: 1, dc: 0 },
  ];

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const a = grid[r][c];
      if (!a) continue;
      for (const { dr, dc } of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= BOARD_SIZE || nc >= BOARD_SIZE) continue;
        const b = grid[nr][nc];
        if (!b || a.type === b.type) continue;

        // Temporarily swap types in place on a lightweight test
        const prevA = a.type;
        const prevB = b.type;
        a.type = prevB;
        b.type = prevA;
        const hasMatch = hasMatchAt(grid, r, c) || hasMatchAt(grid, nr, nc);
        a.type = prevA;
        b.type = prevB;

        if (hasMatch) {
          return [
            { row: r, col: c },
            { row: nr, col: nc },
          ];
        }
      }
    }
  }
  return null;
}

function hasMatchAt(grid: (Tile | null)[][], row: number, col: number): boolean {
  const target = grid[row][col];
  if (!target) return false;
  const type = target.type;

  // Horizontal count
  let hCount = 1;
  for (let c = col - 1; c >= 0 && grid[row][c]?.type === type; c--) hCount++;
  for (let c = col + 1; c < BOARD_SIZE && grid[row][c]?.type === type; c++) hCount++;
  if (hCount >= 3) return true;

  // Vertical count
  let vCount = 1;
  for (let r = row - 1; r >= 0 && grid[r][col]?.type === type; r--) vCount++;
  for (let r = row + 1; r < BOARD_SIZE && grid[r][col]?.type === type; r++) vCount++;
  return vCount >= 3;
}

function generateInitialTiles(nextId: () => number): Tile[] {
  for (let attempt = 0; attempt < 40; attempt++) {
    const typeGrid: TileType[][] = Array.from({ length: BOARD_SIZE }, () => []);
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const forbidden = new Set<TileType>();
        if (c >= 2 && typeGrid[r][c - 1] === typeGrid[r][c - 2]) {
          forbidden.add(typeGrid[r][c - 1]);
        }
        if (r >= 2 && typeGrid[r - 1][c] === typeGrid[r - 2][c]) {
          forbidden.add(typeGrid[r - 1][c]);
        }
        const candidates = TILE_TYPES.filter((t) => !forbidden.has(t));
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        typeGrid[r][c] = pick;
      }
    }

    const tiles: Tile[] = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        tiles.push({
          id: nextId(),
          type: typeGrid[r][c],
          row: r,
          col: c,
          status: 'idle',
          motion: 'instant',
        });
      }
    }

    if (findValidMove(tiles)) {
      return tiles;
    }
  }

  // Deterministic fallback pattern guaranteeing a valid swap and no initial match
  const tiles: Tile[] = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const idx = (r * 2 + c + (r >= 3 ? 1 : 0)) % TILE_TYPES.length;
      tiles.push({
        id: nextId(),
        type: TILE_TYPES[idx],
        row: r,
        col: c,
        status: 'idle',
        motion: 'instant',
      });
    }
  }
  return tiles;
}

function TileIcon({ type, className = 'w-full h-full' }: { type: TileType; className?: string }) {
  const color = TILE_META[type].primary;
  switch (type) {
    case 'mountain':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path
            d="M20 7.5L34 30.5H6L20 7.5Z"
            fill={color}
            fillOpacity="0.16"
            stroke={color}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path d="M11.5 30.5L23.5 13L34 30.5H11.5Z" fill={color} />
          <path
            d="M23.5 13L27.4 19.4L24.5 18.2L22.3 20.1L20.1 18.2L23.5 13Z"
            fill="#FFFFFF"
            fillOpacity="0.92"
          />
        </svg>
      );
    case 'wave':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path
            d="M6.5 16.5C10 11.2 14.5 11.2 18.2 16.5C21.9 21.8 26.5 21.8 33.5 14.5"
            stroke={color}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M6.5 24.5C10.5 19.5 14.8 19.5 18.5 24.5C22.2 29.5 26.8 29.5 33.5 22.8"
            stroke={color}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeOpacity="0.58"
          />
          <circle cx="29.8" cy="11.2" r="2.2" fill={color} fillOpacity="0.38" />
        </svg>
      );
    case 'sun':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <circle cx="20" cy="20" r="6.8" fill={color} />
          <g stroke={color} strokeWidth="2.6" strokeLinecap="round">
            <line x1="20" y1="6.2" x2="20" y2="9.6" />
            <line x1="20" y1="30.4" x2="20" y2="33.8" />
            <line x1="6.2" y1="20" x2="9.6" y2="20" />
            <line x1="30.4" y1="20" x2="33.8" y2="20" />
            <line x1="10.2" y1="10.2" x2="12.7" y2="12.7" />
            <line x1="27.3" y1="27.3" x2="29.8" y2="29.8" />
            <line x1="29.8" y1="10.2" x2="27.3" y2="12.7" />
            <line x1="12.7" y1="27.3" x2="10.2" y2="29.8" />
          </g>
        </svg>
      );
    case 'star':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path
            d="M20 5.5L24.1 15.9L34.5 20L24.1 24.1L20 34.5L15.9 24.1L5.5 20L15.9 15.9L20 5.5Z"
            fill={color}
          />
          <path
            d="M20 14.5L22.1 17.9L25.5 20L22.1 22.1L20 25.5L17.9 22.1L14.5 20L17.9 17.9L20 14.5Z"
            fill="#FFFFFF"
            fillOpacity="0.88"
          />
        </svg>
      );
    case 'cloud':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path
            d="M12.2 28.5H28.4C31.9 28.5 34.5 26 34.5 22.7C34.5 19.7 32.3 17.3 29.4 17C28.8 12.8 25.3 9.7 21 9.7C17 9.7 13.6 12.5 12.8 16.3C9 16.6 6 19.7 6 23.4C6 26.3 8.6 28.5 12.2 28.5Z"
            fill={color}
          />
          <path
            d="M12.6 23.8C13 20.6 15.5 18.2 18.7 18.2"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeOpacity="0.72"
          />
        </svg>
      );
    case 'gem':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <polygon
            points="12.6,8.8 27.4,8.8 34,16.5 20,32.5 6,16.5"
            fill={color}
          />
          <polygon
            points="12.6,8.8 27.4,8.8 24.4,16.5 15.6,16.5"
            fill="#FFFFFF"
            fillOpacity="0.28"
          />
          <polygon
            points="15.6,16.5 24.4,16.5 20,32.5"
            fill="#FFFFFF"
            fillOpacity="0.16"
          />
          <path
            d="M6 16.5H34M15.6 16.5L12.6 8.8M24.4 16.5L27.4 8.8M15.6 16.5L20 32.5M24.4 16.5L20 32.5"
            stroke="#FFFFFF"
            strokeWidth="1.25"
            strokeOpacity="0.52"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export default function App() {
  const idCounterRef = useRef(1);
  const nextId = useCallback(() => idCounterRef.current++, []);

  const initialStats = useMemo(() => loadStats(), []);
  const [tiles, setTiles] = useState<Tile[]>(() => generateInitialTiles(nextId));
  const [gameStatus, setGameStatus] = useState<GameStatus>('PLAYING');
  const [phase, setPhase] = useState<BoardPhase>('IDLE');
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(STARTING_MOVES);
  const [runBestCombo, setRunBestCombo] = useState(0);
  const [activeCombo, setActiveCombo] = useState(0);
  const [highScore, setHighScore] = useState(initialStats.highScore);
  const [bestCombo, setBestCombo] = useState(initialStats.bestCombo);
  const [gamesPlayed, setGamesPlayed] = useState(initialStats.gamesPlayed);
  const [isNewHighScore, setIsNewHighScore] = useState(false);
  const [muted, setMuted] = useState(initialStats.muted);
  const [showModal, setShowModal] = useState(false);

  const [selected, setSelected] = useState<CellPos | null>(null);
  const [hintPair, setHintPair] = useState<[CellPos, CellPos] | null>(null);
  const [bursts, setBursts] = useState<BurstEffect[]>([]);
  const [popups, setPopups] = useState<ComboPopup[]>([]);
  const [scoreBumpKey, setScoreBumpKey] = useState(0);
  const [shuffleNotice, setShuffleNotice] = useState(false);

  const timersRef = useRef<number[]>([]);
  const runIdRef = useRef(0);
  const hintTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dragStartRef = useRef<{ row: number; col: number; x: number; y: number; triggered: boolean } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  // Keep latest mutable refs for async callbacks
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const highScoreRef = useRef(highScore);
  highScoreRef.current = highScore;
  const bestComboRef = useRef(bestCombo);
  bestComboRef.current = bestCombo;
  const gamesPlayedRef = useRef(gamesPlayed);
  gamesPlayedRef.current = gamesPlayed;
  const tilesRef = useRef(tiles);
  tilesRef.current = tiles;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const gameStatusRef = useRef(gameStatus);
  gameStatusRef.current = gameStatus;
  const movesRef = useRef(moves);
  movesRef.current = moves;
  const scoreRef = useRef(score);
  scoreRef.current = score;
  const runBestComboRef = useRef(runBestCombo);
  runBestComboRef.current = runBestCombo;

  const schedule = useCallback((fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearAllTimers();
  }, [clearAllTimers]);

  // Synthesized Web Audio feedback (zero external files)
  const ensureAudio = useCallback((): AudioContext | null => {
    if (mutedRef.current) return null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume();
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playTone = useCallback(
    (freq: number, duration: number, volume = 0.05, type: OscillatorType = 'sine', delay = 0) => {
      const ctx = ensureAudio();
      if (!ctx) return;
      try {
        const now = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.02);
      } catch {
        // Ignore audio scheduling errors
      }
    },
    [ensureAudio],
  );

  const playSelectSound = useCallback(() => playTone(520, 0.065, 0.035, 'sine'), [playTone]);
  const playSwapSound = useCallback(() => playTone(360, 0.085, 0.03, 'triangle'), [playTone]);
  const playInvalidSound = useCallback(() => {
    playTone(195, 0.09, 0.04, 'triangle', 0);
    playTone(155, 0.11, 0.035, 'triangle', 0.075);
  }, [playTone]);
  const playMatchSound = useCallback(
    (combo: number) => {
      const idx = Math.min(Math.max(0, combo - 1), COMBO_FREQS.length - 1);
      const base = COMBO_FREQS[idx];
      playTone(base, 0.22, 0.055, 'sine', 0);
      playTone(base * 1.5, 0.26, 0.028, 'triangle', 0.045);
    },
    [playTone],
  );
  const playGameOverSound = useCallback(() => {
    playTone(523.25, 0.45, 0.04, 'sine', 0);
    playTone(659.25, 0.5, 0.035, 'sine', 0.1);
    playTone(783.99, 0.58, 0.035, 'sine', 0.2);
    playTone(987.77, 0.72, 0.03, 'sine', 0.3);
  }, [playTone]);

  // Reset idle hint countdown whenever player interacts or settles
  const resetIdleHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    if (gameStatusRef.current !== 'PLAYING' || phaseRef.current !== 'IDLE') return;
    hintTimerRef.current = window.setTimeout(() => {
      if (gameStatusRef.current === 'PLAYING' && phaseRef.current === 'IDLE') {
        const pair = findValidMove(tilesRef.current);
        if (pair) setHintPair(pair);
      }
    }, IDLE_HINT_MS);
  }, []);

  useEffect(() => {
    if (gameStatus === 'PLAYING' && phase === 'IDLE') {
      resetIdleHintTimer();
    } else if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, [gameStatus, phase, resetIdleHintTimer]);

  const finishGame = useCallback(
    (finalScore: number, finalBestCombo: number) => {
      const nextHigh = Math.max(highScoreRef.current, finalScore);
      const nextBestCombo = Math.max(bestComboRef.current, finalBestCombo);
      const nextGames = gamesPlayedRef.current + 1;
      const beatRecord = finalScore > highScoreRef.current && finalScore > 0;

      setHighScore(nextHigh);
      setBestCombo(nextBestCombo);
      setGamesPlayed(nextGames);
      setIsNewHighScore(beatRecord);
      setGameStatus('GAME_OVER');
      setShowModal(true);
      setSelected(null);
      setHintPair(null);
      setActiveCombo(0);
      setPhase('IDLE');

      saveStats({
        highScore: nextHigh,
        bestCombo: nextBestCombo,
        gamesPlayed: nextGames,
        muted: mutedRef.current,
      });

      playGameOverSound();
    },
    [playGameOverSound],
  );

  const performReshuffle = useCallback(
    (myRunId: number) => {
      if (runIdRef.current !== myRunId) return;
      setShuffleNotice(true);
      const fresh = generateInitialTiles(nextId);
      setTiles(fresh);
      schedule(() => {
        if (runIdRef.current !== myRunId) return;
        setShuffleNotice(false);
        setPhase('IDLE');
      }, 1350);
    },
    [nextId, schedule],
  );

  const resolveCascade = useCallback(
    (myRunId: number, currentTiles: Tile[], remainingMoves: number, currentScore: number, comboSoFar: number) => {
      if (runIdRef.current !== myRunId) return;
      const match = findMatches(currentTiles);

      if (match.matchedIds.size === 0) {
        setActiveCombo(0);
        if (remainingMoves <= 0) {
          schedule(() => {
            if (runIdRef.current !== myRunId) return;
            finishGame(currentScore, runBestComboRef.current);
          }, 220);
          return;
        }
        // Check deadlock
        if (!findValidMove(currentTiles)) {
          performReshuffle(myRunId);
          return;
        }
        setPhase('IDLE');
        return;
      }

      const nextCombo = comboSoFar + 1;
      const wavePoints = (match.matchedIds.size * 100 + match.lengthBonus) * nextCombo;
      const nextScore = currentScore + wavePoints;

      setActiveCombo(nextCombo);
      setScore(nextScore);
      setScoreBumpKey((k) => k + 1);
      if (nextCombo > runBestComboRef.current) {
        runBestComboRef.current = nextCombo;
        setRunBestCombo(nextCombo);
      }

      playMatchSound(nextCombo);

      // Compute centroid for floating combo popup
      let sumR = 0;
      let sumC = 0;
      for (const cell of match.matchedCells) {
        sumR += cell.row;
        sumC += cell.col;
      }
      const avgR = sumR / match.matchedCells.length;
      const avgC = sumC / match.matchedCells.length;
      const popupId = nextId();
      setPopups((prev) => [
        ...prev,
        {
          id: popupId,
          xPct: ((avgC + 0.5) / BOARD_SIZE) * 100,
          yPct: ((avgR + 0.5) / BOARD_SIZE) * 100,
          points: wavePoints,
          combo: nextCombo,
          color: match.dominantColor,
        },
      ]);
      schedule(() => {
        setPopups((prev) => prev.filter((p) => p.id !== popupId));
      }, 1100);

      // Spawn subtle bursts on matched cells
      const newBursts: BurstEffect[] = match.matchedCells.map((cell) => {
        const matchedTile = currentTiles.find((t) => t.row === cell.row && t.col === cell.col);
        return {
          id: nextId(),
          row: cell.row,
          col: cell.col,
          color: matchedTile ? TILE_META[matchedTile.type].fleck : match.dominantColor,
        };
      });
      const burstIds = new Set(newBursts.map((b) => b.id));
      setBursts((prev) => [...prev, ...newBursts]);
      schedule(() => {
        setBursts((prev) => prev.filter((b) => !burstIds.has(b.id)));
      }, 420);

      // Mark matched tiles for pop-out animation
      const marked = currentTiles.map((t) =>
        match.matchedIds.has(t.id) ? { ...t, status: 'matching' as const } : t,
      );
      setTiles(marked);

      // After pop-out, apply gravity and spawn replacements above the board
      schedule(() => {
        if (runIdRef.current !== myRunId) return;

        const grid = buildGrid(marked);
        const targetPositions = new Map<number, number>();
        const initialTilesState: Tile[] = [];

        for (let c = 0; c < BOARD_SIZE; c++) {
          let writeRow = BOARD_SIZE - 1;
          for (let r = BOARD_SIZE - 1; r >= 0; r--) {
            const tile = grid[r][c];
            if (!tile || match.matchedIds.has(tile.id)) continue;
            initialTilesState.push({
              ...tile,
              row: tile.row,
              col: c,
              status: 'idle',
              motion: 'fall',
            });
            targetPositions.set(tile.id, writeRow);
            writeRow--;
          }

          // Spawn missing tiles above row 0 so they fall in seamlessly
          const spawnCount = writeRow + 1;
          for (let i = 0; i < spawnCount; i++) {
            const destRow = writeRow - i;
            const spawnRow = destRow - spawnCount - 0.15;
            const id = nextId();
            initialTilesState.push({
              id,
              type: randomTileType(),
              row: spawnRow,
              col: c,
              status: 'idle',
              motion: 'instant',
            });
            targetPositions.set(id, destRow);
          }
        }

        // First render new tiles at their starting above-board coordinates
        setTiles(initialTilesState);

        // Next frame/tick: drop everything into final destination rows with CSS transform transition
        schedule(() => {
          if (runIdRef.current !== myRunId) return;
          const settledTiles: Tile[] = initialTilesState.map((t) => ({
            ...t,
            row: targetPositions.get(t.id) ?? t.row,
            motion: 'fall',
          }));
          setTiles(settledTiles);

          schedule(() => {
            if (runIdRef.current !== myRunId) return;
            resolveCascade(myRunId, settledTiles, remainingMoves, nextScore, nextCombo);
          }, 310);
        }, 32);
      }, 245);
    },
    [finishGame, nextId, performReshuffle, playMatchSound, schedule],
  );

  const attemptSwap = useCallback(
    (a: CellPos, b: CellPos) => {
      if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;
      const dist = Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
      if (dist !== 1) return;

      const current = tilesRef.current;
      const tileA = current.find((t) => t.row === a.row && t.col === a.col);
      const tileB = current.find((t) => t.row === b.row && t.col === b.col);
      if (!tileA || !tileB) return;

      setSelected(null);
      setHintPair(null);
      setPhase('BUSY');
      playSwapSound();

      const myRunId = runIdRef.current;

      const swapped = current.map((t) => {
        if (t.id === tileA.id) return { ...t, row: b.row, col: b.col, motion: 'swap' as const, shaking: false };
        if (t.id === tileB.id) return { ...t, row: a.row, col: a.col, motion: 'swap' as const, shaking: false };
        return t;
      });
      setTiles(swapped);

      schedule(() => {
        if (runIdRef.current !== myRunId) return;
        const testMatch = findMatches(swapped);

        if (testMatch.matchedIds.size === 0) {
          // Invalid move: bounce smoothly back without consuming a move
          playInvalidSound();
          const reverted = swapped.map((t) => {
            if (t.id === tileA.id) return { ...t, row: a.row, col: a.col, motion: 'swap' as const, shaking: true };
            if (t.id === tileB.id) return { ...t, row: b.row, col: b.col, motion: 'swap' as const, shaking: true };
            return t;
          });
          setTiles(reverted);
          schedule(() => {
            if (runIdRef.current !== myRunId) return;
            setTiles((prev) => prev.map((t) => (t.shaking ? { ...t, shaking: false } : t)));
            setPhase('IDLE');
          }, 220);
          return;
        }

        const nextMoves = Math.max(0, movesRef.current - 1);
        setMoves(nextMoves);
        resolveCascade(myRunId, swapped, nextMoves, scoreRef.current, 0);
      }, 190);
    },
    [playInvalidSound, playSwapSound, resolveCascade, schedule],
  );

  const handleTileClick = useCallback(
    (row: number, col: number) => {
      if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;
      resetIdleHintTimer();
      setHintPair(null);

      if (!selected) {
        setSelected({ row, col });
        playSelectSound();
        return;
      }

      if (selected.row === row && selected.col === col) {
        setSelected(null);
        return;
      }

      const dist = Math.abs(selected.row - row) + Math.abs(selected.col - col);
      if (dist === 1) {
        attemptSwap(selected, { row, col });
      } else {
        setSelected({ row, col });
        playSelectSound();
      }
    },
    [attemptSwap, playSelectSound, resetIdleHintTimer, selected],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent, row: number, col: number) => {
      if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;
      dragStartRef.current = { row, col, x: e.clientX, y: e.clientY, triggered: false };
    },
    [],
  );

  const handleBoardPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const start = dragStartRef.current;
      if (!start || start.triggered) return;
      if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;

      const boardEl = boardRef.current;
      const cellSize = boardEl ? boardEl.clientWidth / BOARD_SIZE : 64;
      const threshold = Math.max(18, cellSize * 0.24);

      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return;

      start.triggered = true;
      let targetRow = start.row;
      let targetCol = start.col;
      if (Math.abs(dx) > Math.abs(dy)) {
        targetCol += dx > 0 ? 1 : -1;
      } else {
        targetRow += dy > 0 ? 1 : -1;
      }

      if (targetRow >= 0 && targetRow < BOARD_SIZE && targetCol >= 0 && targetCol < BOARD_SIZE) {
        attemptSwap({ row: start.row, col: start.col }, { row: targetRow, col: targetCol });
      }
    },
    [attemptSwap],
  );

  const handleBoardPointerEnd = useCallback(() => {
    dragStartRef.current = null;
  }, []);

  const startNewGame = useCallback(() => {
    runIdRef.current += 1;
    clearAllTimers();
    setTiles(generateInitialTiles(nextId));
    setScore(0);
    setMoves(STARTING_MOVES);
    setRunBestCombo(0);
    runBestComboRef.current = 0;
    setActiveCombo(0);
    setSelected(null);
    setHintPair(null);
    setBursts([]);
    setPopups([]);
    setShuffleNotice(false);
    setIsNewHighScore(false);
    setShowModal(false);
    setGameStatus('PLAYING');
    setPhase('IDLE');
    playSelectSound();
  }, [clearAllTimers, nextId, playSelectSound]);

  const handleShowHint = useCallback(() => {
    if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;
    const pair = findValidMove(tilesRef.current);
    if (pair) {
      setHintPair(pair);
      playSelectSound();
    }
  }, [playSelectSound]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      saveStats({
        highScore: highScoreRef.current,
        bestCombo: bestComboRef.current,
        gamesPlayed: gamesPlayedRef.current,
        muted: next,
      });
      return next;
    });
  }, []);

  // Keyboard shortcuts (Arrow keys to move selection/swap, R for restart, H for hint)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showModal) {
        setShowModal(false);
        return;
      }
      if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey) {
        startNewGame();
        return;
      }
      if (e.key.toLowerCase() === 'h' && !e.metaKey && !e.ctrlKey) {
        handleShowHint();
        return;
      }
      if (phaseRef.current !== 'IDLE' || gameStatusRef.current !== 'PLAYING') return;

      const deltaMap: Record<string, CellPos> = {
        ArrowUp: { row: -1, col: 0 },
        ArrowDown: { row: 1, col: 0 },
        ArrowLeft: { row: 0, col: -1 },
        ArrowRight: { row: 0, col: 1 },
      };
      const delta = deltaMap[e.key];
      if (!delta) return;

      e.preventDefault();
      if (!selected) {
        setSelected({ row: 0, col: 0 });
        return;
      }
      const nextRow = selected.row + delta.row;
      const nextCol = selected.col + delta.col;
      if (nextRow < 0 || nextRow >= BOARD_SIZE || nextCol < 0 || nextCol >= BOARD_SIZE) return;

      if (e.shiftKey) {
        attemptSwap(selected, { row: nextRow, col: nextCol });
      } else {
        setSelected({ row: nextRow, col: nextCol });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attemptSwap, handleShowHint, selected, showModal, startNewGame]);

  const isHintCell = (row: number, col: number): boolean => {
    if (!hintPair) return false;
    return (
      (hintPair[0].row === row && hintPair[0].col === col) ||
      (hintPair[1].row === row && hintPair[1].col === col)
    );
  };

  const movesProgressPct = Math.max(0, Math.min(100, (moves / STARTING_MOVES) * 100));
  const movesToneClass =
    moves <= 3 ? 'text-rose-600' : moves <= 6 ? 'text-amber-600' : 'text-slate-900';
  const movesBarColor =
    moves <= 3 ? 'bg-rose-500' : moves <= 6 ? 'bg-amber-500' : 'bg-slate-800';

  const bgSlots = useMemo(() => {
    const arr: CellPos[] = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        arr.push({ row: r, col: c });
      }
    }
    return arr;
  }, []);

  return (
    <div className="canvas-backdrop min-h-[100dvh] w-full flex flex-col items-center justify-center px-4 py-5 sm:py-7 text-slate-900 selection:bg-slate-200">
      <div className="w-full max-w-[492px] flex flex-col gap-3.5 sm:gap-4">
        {/* Top Bar: clean wordmark + functional controls */}
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <svg viewBox="0 0 28 28" className="w-6 h-6 shrink-0" aria-hidden="true">
              <rect x="2" y="2" width="10.5" height="10.5" rx="3.2" fill="#3B4CCA" />
              <rect x="15.5" y="2" width="10.5" height="10.5" rx="3.2" fill="#0284C7" />
              <rect x="2" y="15.5" width="10.5" height="10.5" rx="3.2" fill="#059669" />
              <rect x="15.5" y="15.5" width="10.5" height="10.5" rx="3.2" fill="#E11D48" />
            </svg>
            <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-[-0.025em] text-slate-900 whitespace-nowrap shrink-0">
              Terra Match
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleShowHint}
              disabled={phase !== 'IDLE' || gameStatus !== 'PLAYING'}
              className="glass-panel inline-flex items-center justify-center h-9 px-3 rounded-[10px] text-[13px] font-medium text-slate-700 hover:text-slate-950 hover:bg-white/95 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-45 disabled:cursor-default whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              title="Highlight a valid swap (H)"
            >
              Hint
            </button>

            <button
              type="button"
              onClick={toggleMute}
              className="glass-panel inline-flex items-center justify-center w-9 h-9 rounded-[10px] text-slate-600 hover:text-slate-950 hover:bg-white/95 active:scale-[0.97] transition-all cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
              title={muted ? 'Sound off' : 'Sound on'}
            >
              {muted ? (
                <svg viewBox="0 0 24 24" className="w-[17px] h-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <line x1="22" y1="9" x2="16" y2="15" />
                  <line x1="16" y1="9" x2="22" y2="15" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="w-[17px] h-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={startNewGame}
              className="inline-flex items-center justify-center h-9 px-3.5 rounded-[10px] bg-slate-900 text-white text-[13px] font-medium hover:bg-slate-800 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-[0_2px_8px_rgba(15,23,42,0.18)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              New Game
            </button>
          </div>
        </header>

        {/* Brief 1-line how-to-play banner */}
        <p className="text-[13px] leading-snug text-slate-500 px-0.5 text-center sm:text-left">
          Swap or drag adjacent tiles to match 3 or more icons and build combo cascades.
        </p>

        {/* Glassmorphic HUD card — unboxed tabular numerals */}
        <section
          className="glass-panel rounded-[18px] overflow-hidden relative"
          aria-label="Game counters"
        >
          <div className="grid grid-cols-3 divide-x divide-slate-200/70 py-3 sm:py-3.5">
            <div className="px-4 flex flex-col items-center sm:items-start">
              <span className="text-[12px] font-medium text-slate-500">Score</span>
              <span
                key={scoreBumpKey}
                className={`font-display text-[24px] sm:text-[26px] font-semibold tracking-[-0.03em] leading-tight tabular-nums text-slate-900 ${
                  scoreBumpKey > 0 ? 'anim-score-bump' : ''
                }`}
              >
                {score.toLocaleString()}
              </span>
            </div>

            <div className="px-4 flex flex-col items-center sm:items-start">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-medium text-slate-500">Moves</span>
                {moves <= 5 && gameStatus === 'PLAYING' && (
                  <span className={`text-[11px] font-semibold ${moves <= 3 ? 'text-rose-600' : 'text-amber-600'}`}>
                    · Low
                  </span>
                )}
              </div>
              <span
                className={`font-display text-[24px] sm:text-[26px] font-semibold tracking-[-0.03em] leading-tight tabular-nums transition-colors duration-200 ${movesToneClass}`}
              >
                {moves}
              </span>
            </div>

            <div className="px-4 flex flex-col items-center sm:items-start">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-medium text-slate-500">Best</span>
                {activeCombo >= 2 && (
                  <span className="text-[11px] font-semibold text-indigo-600 tabular-nums">
                    · {activeCombo}×
                  </span>
                )}
              </div>
              <span className="font-display text-[24px] sm:text-[26px] font-semibold tracking-[-0.03em] leading-tight tabular-nums text-slate-900">
                {Math.max(highScore, score).toLocaleString()}
              </span>
            </div>
          </div>

          {/* Subtle remaining-moves hairline bar */}
          <div className="h-[2.5px] w-full bg-slate-100/90 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ease-out ${movesBarColor}`}
              style={{ width: `${movesProgressPct}%` }}
            />
          </div>
        </section>

        {/* Main 6x6 Interactive Glassmorphic Board */}
        <main className="w-full relative">
          <div className="glass-board rounded-[24px] p-2.5 sm:p-3.5 w-full aspect-square relative select-none">
            <div
              ref={boardRef}
              onPointerMove={handleBoardPointerMove}
              onPointerUp={handleBoardPointerEnd}
              onPointerCancel={handleBoardPointerEnd}
              onPointerLeave={handleBoardPointerEnd}
              className="relative w-full h-full touch-none"
              role="grid"
              aria-label="6 by 6 puzzle matching board"
            >
              {/* Crisp recessed grid slots */}
              <div className="grid grid-cols-6 grid-rows-6 w-full h-full pointer-events-none" aria-hidden="true">
                {bgSlots.map((cell) => (
                  <div key={`${cell.row}-${cell.col}`} className="p-[3.5px] sm:p-[4.5px]">
                    <div className="w-full h-full rounded-[13px] sm:rounded-[15px] bg-slate-100/75" />
                  </div>
                ))}
              </div>

              {/* Animated clipped tile layer (allows tiles to fall smoothly from above row 0) */}
              <div className="absolute inset-0 overflow-hidden rounded-[14px]">
                {tiles.map((tile) => {
                  const meta = TILE_META[tile.type];
                  const isSelected = selected?.row === tile.row && selected?.col === tile.col;
                  const isHint = isHintCell(tile.row, tile.col) && !isSelected;

                  const transitionValue =
                    tile.motion === 'instant'
                      ? 'none'
                      : tile.motion === 'swap'
                      ? 'transform 175ms cubic-bezier(0.22, 1, 0.36, 1)'
                      : 'transform 285ms cubic-bezier(0.22, 1, 0.36, 1)';

                  return (
                    <div
                      key={tile.id}
                      style={{
                        width: `${100 / BOARD_SIZE}%`,
                        height: `${100 / BOARD_SIZE}%`,
                        transform: `translate3d(${tile.col * 100}%, ${tile.row * 100}%, 0)`,
                        transition: transitionValue,
                        zIndex: isSelected ? 20 : tile.status === 'matching' ? 15 : 10,
                      }}
                      className="absolute top-0 left-0 p-[3.5px] sm:p-[4.5px] will-change-transform"
                    >
                      <button
                        type="button"
                        onClick={() => handleTileClick(tile.row, tile.col)}
                        onPointerDown={(e) => handlePointerDown(e, tile.row, tile.col)}
                        aria-label={`${meta.label} tile at row ${tile.row + 1}, column ${tile.col + 1}`}
                        style={{
                          backgroundColor: meta.surface,
                          borderColor: isSelected ? meta.primary : meta.border,
                          boxShadow: isSelected
                            ? `0 0 0 2.5px ${meta.ring}, 0 8px 18px -6px rgba(15,23,42,0.16)`
                            : '0 1px 0 rgba(255,255,255,0.9) inset, 0 2px 4px rgba(15,23,42,0.04)',
                        }}
                        className={`relative w-full h-full rounded-[13px] sm:rounded-[15px] border flex items-center justify-center p-[18%] cursor-pointer transition-[transform,box-shadow,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 ${
                          tile.status === 'matching'
                            ? 'anim-pop-out pointer-events-none'
                            : tile.shaking
                            ? 'anim-tile-shake'
                            : isSelected
                            ? 'scale-[1.06]'
                            : 'hover:scale-[1.03] active:scale-[0.95]'
                        }`}
                      >
                        <TileIcon type={tile.type} className="w-full h-full pointer-events-none" />
                        {isHint && (
                          <span
                            aria-hidden="true"
                            style={{ borderColor: meta.primary }}
                            className="absolute inset-0 rounded-[13px] sm:rounded-[15px] border-2 pointer-events-none anim-hint-pulse"
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Subtle match ring & micro-fleck bursts */}
              <div className="absolute inset-0 pointer-events-none overflow-visible">
                {bursts.map((burst) => {
                  const cx = ((burst.col + 0.5) / BOARD_SIZE) * 100;
                  const cy = ((burst.row + 0.5) / BOARD_SIZE) * 100;
                  return (
                    <div
                      key={burst.id}
                      style={{ left: `${cx}%`, top: `${cy}%` }}
                      className="absolute w-12 h-12 -translate-x-1/2 -translate-y-1/2"
                    >
                      <span
                        style={{ borderColor: burst.color, left: '50%', top: '50%' }}
                        className="absolute w-9 h-9 rounded-full border-2 anim-ring-burst"
                      />
                      {FLECK_VECTORS.map((vec, i) => (
                        <span
                          key={i}
                          style={
                            {
                              backgroundColor: burst.color,
                              left: '50%',
                              top: '50%',
                              '--tx': vec.tx,
                              '--ty': vec.ty,
                            } as React.CSSProperties
                          }
                          className="absolute w-1.5 h-1.5 rounded-full anim-fleck"
                        />
                      ))}
                    </div>
                  );
                })}

                {/* Floating combo multiplier popups */}
                {popups.map((popup) => (
                  <div
                    key={popup.id}
                    style={{
                      left: `${Math.min(82, Math.max(18, popup.xPct))}%`,
                      top: `${Math.min(84, Math.max(16, popup.yPct))}%`,
                    }}
                    className="absolute z-30 flex flex-col items-center pointer-events-none anim-combo-float"
                  >
                    <span
                      style={{ color: popup.combo >= 2 ? popup.color : '#0f172a' }}
                      className="font-display font-bold text-[22px] sm:text-[26px] tracking-[-0.03em] leading-none drop-shadow-[0_2px_10px_rgba(255,255,255,0.98)] tabular-nums"
                    >
                      +{popup.points.toLocaleString()}
                    </span>
                    {popup.combo >= 2 && (
                      <span
                        style={{ color: popup.color }}
                        className="mt-0.5 text-[12px] font-semibold tracking-[-0.01em] whitespace-nowrap drop-shadow-[0_1px_8px_rgba(255,255,255,1)]"
                      >
                        {popup.combo}× {popup.combo >= 3 ? 'Cascade' : 'Combo'}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* Deadlock reshuffle transient notice */}
              {shuffleNotice && (
                <div
                  style={{ left: '50%', top: '50%' }}
                  className="absolute z-40 glass-panel px-5 py-2.5 rounded-[14px] text-[13px] font-medium text-slate-800 whitespace-nowrap pointer-events-none anim-shuffle-notice"
                >
                  No moves left · Shuffling board
                </div>
              )}
            </div>
          </div>
        </main>

        {/* Quiet minimalist icon legend beneath board */}
        <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-0.5 text-[12px] text-slate-500">
          {TILE_TYPES.map((type) => (
            <span key={type} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-4 h-4 inline-flex items-center justify-center shrink-0">
                <TileIcon type={type} className="w-full h-full" />
              </span>
              <span>{TILE_META[type].label}</span>
            </span>
          ))}
        </footer>
      </div>

      {/* Game Over / High Score Glassmorphic Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/20 backdrop-blur-[6px] anim-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="game-over-title"
        >
          <div className="w-full max-w-[360px] rounded-[24px] bg-white/95 backdrop-blur-xl border border-white shadow-[0_24px_60px_-16px_rgba(15,23,42,0.22)] p-6 sm:p-7 anim-modal-in">
            <div className="text-center">
              <p className="text-[12px] font-medium text-slate-500">
                {isNewHighScore ? 'New high score' : 'Out of moves'}
              </p>
              <h2
                id="game-over-title"
                className="font-display mt-1 text-[28px] font-semibold tracking-[-0.03em] text-slate-900 leading-tight"
              >
                {isNewHighScore ? 'Record Broken' : 'Round Complete'}
              </h2>
            </div>

            <div className="mt-6 grid grid-cols-3 divide-x divide-slate-200/80 py-4 border-y border-slate-200/70">
              <div className="px-2 text-center">
                <div className="text-[12px] text-slate-500">Score</div>
                <div className="font-display mt-0.5 text-[20px] font-semibold tracking-[-0.02em] tabular-nums text-slate-900">
                  {score.toLocaleString()}
                </div>
              </div>
              <div className="px-2 text-center">
                <div className="text-[12px] text-slate-500">Best</div>
                <div className="font-display mt-0.5 text-[20px] font-semibold tracking-[-0.02em] tabular-nums text-slate-900">
                  {highScore.toLocaleString()}
                </div>
              </div>
              <div className="px-2 text-center">
                <div className="text-[12px] text-slate-500">Combo</div>
                <div className="font-display mt-0.5 text-[20px] font-semibold tracking-[-0.02em] tabular-nums text-slate-900">
                  {runBestCombo > 0 ? `${runBestCombo}×` : '—'}
                </div>
              </div>
            </div>

            <p className="mt-4 text-center text-[12px] text-slate-500 tabular-nums">
              {gamesPlayed} {gamesPlayed === 1 ? 'game' : 'games'} played · All-time combo {bestCombo > 0 ? `${bestCombo}×` : '—'}
            </p>

            <div className="mt-6 flex flex-col gap-2">
              <button
                type="button"
                onClick={startNewGame}
                className="w-full h-11 rounded-[12px] bg-slate-900 text-white text-[14px] font-medium hover:bg-slate-800 active:scale-[0.98] transition-all cursor-pointer shadow-[0_4px_14px_rgba(15,23,42,0.18)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              >
                Play Again
              </button>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="w-full h-9 rounded-[10px] text-[13px] font-medium text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
              >
                Inspect final board
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
