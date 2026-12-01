"use strict";

{
const E = createEngine();
const { Board } = E;
const $ = id => document.getElementById(id);

const LEVELS = [
  { name: "Beginner", depth: 1, noise: 140, ms: 500 },
  { name: "Easy", depth: 2, noise: 60, ms: 1000 },
  { name: "Medium", depth: 4, noise: 0, ms: 700 },
  { name: "Hard", depth: 64, noise: 0, ms: 1200 },
  { name: "Expert", depth: 64, noise: 0, ms: 4000 },
];
const PAUSE = 450; // the computer takes at least this long, so moves can be followed

// ---------------------------------------------------------------------------
// Pieces, drawn on a 100 x 100 grid
// ---------------------------------------------------------------------------

const FOOT = "M24 90 L24 84 Q24 78 31 76 L69 76 Q76 78 76 84 L76 90 Z";
const SHAPES = {
  p: `<path d="M41 45 Q42 62 31 76 L69 76 Q58 62 59 45 Z"/><path d="M36 47 Q36 42 41 42 L59 42 Q64 42 64 47 Q64 50 59 50 L41 50 Q36 50 36 47 Z"/><circle cx="50" cy="30" r="14"/><path d="${FOOT}"/>`,
  r: `<path d="M36 42 L33 76 L67 76 L64 42 Z"/><path d="M27 17 L39 17 L39 25 L45 25 L45 17 L55 17 L55 25 L61 25 L61 17 L73 17 L73 37 Q73 42 66 43 L34 43 Q27 42 27 37 Z"/><path d="${FOOT}"/>`,
  n: `<path d="M34 76 C33 60 51 55 49 44 C43 49 37 50 33 56 C29 61 19 57 21 49 C24 41 31 36 34 27 C35 22 39 18 42 17 L43 7 L53 16 C73 20 80 44 71 76 Z"/><path class="line" d="M57 24 C67 34 69 54 64 70"/><circle class="eye" cx="41" cy="31" r="3"/><path d="${FOOT}"/>`,
  b: `<path d="M42 56 Q43 66 31 76 L69 76 Q57 66 58 56 Z"/><path d="M50 15 C65 26 72 41 61 52 L39 52 C28 41 35 26 50 15 Z"/><path d="M35 54 Q35 50 40 50 L60 50 Q65 50 65 54 Q65 58 60 58 L40 58 Q35 58 35 54 Z"/><path class="line" d="M55 27 L46 39"/><circle cx="50" cy="12" r="5.5"/><path d="${FOOT}"/>`,
  q: `<path d="M22 32 L36 48 L38 24 L50 44 L62 24 L64 48 L78 32 L68 62 Q66 69 70 76 L30 76 Q34 69 32 62 Z"/><path class="line" d="M33 63 Q50 57 67 63"/><circle cx="20" cy="28" r="5.5"/><circle cx="37" cy="18" r="5.5"/><circle cx="63" cy="18" r="5.5"/><circle cx="80" cy="28" r="5.5"/><path d="${FOOT}"/>`,
  k: `<path d="M46 6 L54 6 L54 13 L61 13 L61 20 L54 20 L54 32 L46 32 L46 20 L39 20 L39 13 L46 13 Z"/><path d="M50 40 C56 27 80 28 78 46 C77 57 67 62 68 76 L32 76 C33 62 23 57 22 46 C20 28 44 27 50 40 Z"/><path class="line" d="M33 66 Q50 60 67 66 M50 40 L50 61"/><path d="${FOOT}"/>`,
};
function pieceSvg(piece) {
  const white = piece > 0;
  const fill = white ? "#fdf6e6" : "#2b272a", edge = white ? "#2c2320" : "#0d0b0c", line = white ? "#2c2320" : "#cfc3ae";
  const body = SHAPES[E.LETTERS[Math.abs(piece)]]
    .replaceAll('class="line"', `fill="none" stroke="${line}" stroke-width="2.6"`)
    .replaceAll('class="eye"', `fill="${line}" stroke="none"`);
  // A thin light rim keeps black pieces clear of the dark squares.
  const rim = white ? "" : `<g fill="none" stroke="#e9dcc2" stroke-opacity=".55" stroke-width="6">${SHAPES[E.LETTERS[Math.abs(piece)]].replace(/<(path|circle) class="(line|eye)"[^>]*>/g, "")}</g>`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${rim}<g fill="${fill}" stroke="${edge}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
}
const PIECE_NAMES = ["", "pawn", "knight", "bishop", "rook", "queen", "king"];
const colourName = side => side > 0 ? "White" : "Black";

// ---------------------------------------------------------------------------
// Background engine
// ---------------------------------------------------------------------------

class Engine {
  constructor() { this.id = 0; this.start(); }

  start() {
    this.busy = false;
    this.worker = null;
    const source = `${createEngine}
      const E = createEngine();
      onmessage = ({ data }) => {
        const pos = new E.Board(data.fen);
        for (const m of data.moves) pos.make(pos.fromUci(m));
        postMessage({ id: data.id, result: E.think(pos, data.options) });
      };`;
    try {
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
    } catch { /* ask() then thinks on the page itself */ }
  }

  // Resolves with the result, or never if cancelled.
  ask(fen, moves, options) {
    this.cancel();
    const id = ++this.id;
    this.busy = true;
    return new Promise(resolve => {
      const done = result => {
        if (id !== this.id) return;
        this.busy = false;
        resolve(result);
      };
      if (this.worker) {
        this.worker.onmessage = ({ data }) => { if (data.id === id) done(data.result); };
        this.worker.postMessage({ id, fen, moves, options });
      } else setTimeout(() => {
        if (id !== this.id) return;
        const pos = new Board(fen);
        for (const m of moves) pos.make(pos.fromUci(m));
        done(E.think(pos, options));
      }, 30);
    });
  }

  cancel() {
    this.id++;
    if (!this.busy) return;
    if (this.worker) this.worker.terminate();
    this.start();
  }
}
const opponent = new Engine(), analyst = new Engine();

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

const options = { targets: true, eval: false, sound: true, turn: false, board: "lacquer" };
let game;      // everything that is saved; see newGame
let live;      // Board at the latest move
let keys;      // position keys so far, for threefold repetition
let shown;     // Board being displayed
let view = 0;  // how many moves are displayed
let flipped = false;
let selected = -1;
let hinted = [];
let promoting = null;
let ticking = 0; // when the clocks were last brought up to date
let message = "";

function store(key, value) {
  try { localStorage.setItem("chess." + key, JSON.stringify(value)); } catch { /* private window */ }
}
function recall(key) {
  try { return JSON.parse(localStorage.getItem("chess." + key)); } catch { return null; }
}

function newGame({ mode = "computer", level = 2, human = 1, time = "", fen = E.START } = {}) {
  const [minutes, increment] = time ? time.split("+").map(Number) : [0, 0];
  const base = minutes * 60000;
  game = {
    mode, level, human, time, fen: new Board(fen).fen(), base, increment: increment * 1000,
    clocks: [base, base], // White, Black, in milliseconds
    moves: [],            // { uci, san, clocks } with the clocks after the move
    result: null,         // { score, text }
    date: new Date().toISOString().slice(0, 10).replaceAll("-", "."),
  };
  flipped = mode === "computer" && human < 0;
  begin();
}

function begin() {
  opponent.cancel();
  analyst.cancel();
  closePromotion();
  rebuild();
  view = game.moves.length;
  clearSelection();
  hinted = [];
  message = "";
  ticking = performance.now();
  if (!game.result) game.result = verdict();
  refresh(true);
  computerTurn();
}

function rebuild() {
  live = new Board(game.fen);
  keys = [live.key()];
  for (const move of game.moves) {
    const m = live.fromUci(move.uci);
    if (!m) throw new Error("The saved game is not valid.");
    move.san = live.san(m);
    live.make(m);
    keys.push(live.key());
  }
}

// How the game has ended on the board, or null if it goes on.
function verdict() {
  if (!live.legal().length) {
    if (live.inCheck()) return { score: live.turn > 0 ? "0-1" : "1-0", text: `Checkmate. ${colourName(-live.turn)} wins.` };
    return { score: "1/2-1/2", text: "Draw by stalemate." };
  }
  if (live.insufficient()) return { score: "1/2-1/2", text: "Draw. Not enough pieces left to checkmate." };
  if (live.half >= 100) return { score: "1/2-1/2", text: "Draw. 50 moves without a capture or pawn move." };
  if (keys.filter(k => k === keys[keys.length - 1]).length >= 3)
    return { score: "1/2-1/2", text: "Draw. The same position came up three times." };
  return null;
}

function finish(score, text) {
  if (game.result) return;
  runClock();
  if (game.result) return;
  game.result = { score, text };
  opponent.cancel();
  closePromotion();
  clearSelection();
  sound("end");
  refresh();
}

const computerToMove = () => game.mode === "computer" && live.turn !== game.human && !game.result;
const canMove = () => !game.result && !computerToMove() && view === game.moves.length;

function playMove(m, dragged = false) {
  runClock();
  if (game.result) return;
  const side = live.turn, following = view === game.moves.length;
  const capture = m & E.CAPTURE, uci = live.uci(m), san = live.san(m);
  if (game.base && game.moves.length) game.clocks[side > 0 ? 0 : 1] += game.increment;
  live.make(m);
  keys.push(live.key());
  game.moves.push({ uci, san, clocks: game.clocks.slice() });
  if (following) view = game.moves.length;
  ticking = performance.now();
  clearSelection();
  hinted = [];
  message = "";
  game.result = verdict();
  sound(game.result ? "end" : live.inCheck() ? "check" : capture ? "capture" : "move");
  if (game.mode === "two" && options.turn && !game.result) flipped = live.turn < 0;
  refresh(dragged);
  computerTurn();
}

function computerTurn() {
  if (!computerToMove()) return;
  const started = performance.now(), level = LEVELS[game.level], current = game, ply = game.moves.length;
  const reply = uci => setTimeout(() => {
    if (game !== current || game.moves.length !== ply || !computerToMove()) return;
    playMove(live.fromUci(uci));
  }, Math.max(0, PAUSE - (performance.now() - started)));

  const book = bookMove();
  if (book) return reply(book);
  let ms = level.ms;
  if (game.base) ms = Math.max(50, Math.min(ms, game.clocks[game.human > 0 ? 1 : 0] / 30 + game.increment / 2));
  opponent.ask(game.fen, game.moves.map(x => x.uci), { ms, depth: level.depth, noise: level.noise }).then(result => reply(result.move));
}

function bookMove() {
  if (game.fen !== E.START) return null;
  const played = game.moves.map(x => x.san);
  const choices = OPENINGS.map(([, line]) => line.split(" "))
    .filter(line => line.length > played.length && played.every((san, i) => san === line[i]))
    .map(line => line[played.length]);
  if (!choices.length) return null;
  return live.uci(live.fromSan(choices[Math.random() * choices.length | 0]));
}

function openingName() {
  if (game.fen !== E.START) return "";
  const played = game.moves.slice(0, view).map(x => x.san);
  let best = "", length = 0;
  for (const [title, text] of OPENINGS) {
    const line = text.split(" ");
    // A line counts once it has been played far enough that no other line of
    // the same length shares it; the short "family" entries cover the rest.
    let n = 0;
    while (n < line.length && n < played.length && line[n] === played[n]) n++;
    const unique = n > 0 && OPENINGS.every(([t, other]) => t === title || !sharesStart(other.split(" "), line, n));
    if ((n === line.length || unique) && n > length) { best = title; length = n; }
  }
  return best;
}
function sharesStart(a, b, n) {
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

function undo() {
  if (!game.moves.length) return;
  const computer = game.mode === "computer";
  opponent.cancel();
  closePromotion();
  let count = 1;
  if (computer) {
    // Back to the player's own last decision.
    count = live.turn === game.human ? 2 : 1;
    if (game.moves.length < count) return computerTurn();
  }
  game.moves.length -= count;
  const last = game.moves[game.moves.length - 1];
  game.clocks = last ? last.clocks.slice() : [game.base, game.base];
  game.result = null;
  if (!computer && options.turn) flipped = game.moves.length % 2 === 1 ? !firstIsBlack() : firstIsBlack();
  begin();
}
const firstIsBlack = () => game.fen.split(" ")[1] === "b";

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

// Takes the time since the last call off the clock of the side to move. The
// clocks start after the first move.
function runClock() {
  const now = performance.now(), spent = now - ticking;
  ticking = now;
  if (!game.base || game.result || !game.moves.length) return;
  const i = live.turn > 0 ? 0 : 1;
  game.clocks[i] = Math.max(0, game.clocks[i] - spent);
  if (game.clocks[i] > 0) return;
  game.result = live.canMate(-live.turn)
    ? { score: live.turn > 0 ? "0-1" : "1-0", text: `${colourName(live.turn)} ran out of time. ${colourName(-live.turn)} wins.` }
    : { score: "1/2-1/2", text: `Draw. ${colourName(live.turn)} ran out of time, but ${colourName(-live.turn)} cannot checkmate.` };
  opponent.cancel();
  closePromotion();
  clearSelection();
  sound("end");
  refresh();
}

function clockText(ms) {
  if (ms < 20000) return (Math.floor(ms / 100) / 10).toFixed(1);
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function drawClocks() {
  for (const [id, side] of [["bottom", flipped ? -1 : 1], ["top", flipped ? 1 : -1]]) {
    const el = $(id).querySelector(".clock"), ms = game.clocks[side > 0 ? 0 : 1];
    el.textContent = game.base ? clockText(ms) : "";
    const on = !game.result && live.turn === side;
    el.classList.toggle("on", on);
    el.classList.toggle("low", on && ms < 20000);
  }
}
setInterval(() => {
  if (!game.base || game.result) return;
  runClock();
  drawClocks();
}, 100);

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const board = $("board");
const squares = []; // 64 buttons, in screen order
let focusSpot = 60; // the button that Tab reaches
for (let i = 0; i < 64; i++) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "sq" + ((i >> 3) + i & 1 ? " dark" : "");
  el.innerHTML = '<span class="dot"></span>';
  board.append(el);
  squares.push(el);
}
let pieces = []; // { el, piece, sq }

// Screen spot 0..63 to a 0x88 square, and back.
const toSquare = spot => { const i = flipped ? 63 - spot : spot; return (i >> 3) * 16 + (i & 7); };
const toSpot = sq => { const i = (sq >> 4) * 8 + (sq & 7); return flipped ? 63 - i : i; };

function place(item) {
  const spot = toSpot(item.sq);
  item.el.style.transform = `translate(${(spot & 7) * 100}%, ${(spot >> 3) * 100}%)`;
}

function drawPieces(still) {
  board.classList.toggle("still", still);
  const wanted = [];
  for (let s = 0; s < 128; s++) if (!(s & 0x88) && shown.b[s]) wanted.push({ sq: s, piece: shown.b[s] });
  // Keep pieces that stand still, slide the ones that moved, replace the rest.
  const spare = pieces.slice(), next = [];
  const take = test => { const i = spare.findIndex(test); return i < 0 ? null : spare.splice(i, 1)[0]; };
  const unplaced = wanted.filter(w => {
    const same = take(p => p.sq === w.sq && p.piece === w.piece);
    if (same) next.push(same);
    return !same;
  });
  for (const w of unplaced) {
    let item = take(p => p.piece === w.piece);
    if (!item) {
      item = { el: document.createElement("div"), piece: w.piece };
      item.el.className = "piece";
      item.el.innerHTML = pieceSvg(w.piece);
      board.append(item.el);
    }
    item.sq = w.sq;
    next.push(item);
  }
  for (const item of spare) item.el.remove();
  pieces = next;
  pieces.forEach(place);
  if (still) { board.offsetWidth; requestAnimationFrame(() => board.classList.remove("still")); }
}

function drawSquares() {
  const played = view ? game.moves[view - 1].uci : "";
  const last = played ? [E.square(played.slice(0, 2)), E.square(played.slice(2, 4))] : [];
  const checked = shown.inCheck() ? shown.kings[shown.turn > 0 ? 0 : 1] : -1;
  const targets = selected >= 0 ? movesFrom(selected) : [];
  const able = canMove();
  squares.forEach((el, spot) => {
    const sq = toSquare(spot), piece = shown.b[sq];
    const target = targets.find(m => E.to(m) === sq);
    const set = (name, on) => el.classList.toggle(name, !!on);
    set("last", last.includes(sq));
    set("check", sq === checked);
    set("sel", sq === selected);
    set("hint", hinted.includes(sq));
    set("can", able && piece * shown.turn > 0);
    set("target", target && options.targets);
    set("takes", target && target & E.CAPTURE);
    el.tabIndex = spot === focusSpot ? 0 : -1;
    if (spot % 8 === 0) el.dataset.rank = 8 - (sq >> 4);
    if (spot >= 56) el.dataset.file = "abcdefgh"[sq & 7];
    let label = E.name(sq);
    if (piece) label += `, ${colourName(piece)} ${PIECE_NAMES[Math.abs(piece)]}`;
    if (sq === selected) label += ", selected";
    if (target && options.targets) label += target & E.CAPTURE ? ", can be captured" : ", legal move";
    el.setAttribute("aria-label", label);
  });
}

function drawPlayers() {
  const counts = new Array(13).fill(0);
  let material = 0;
  for (let s = 0; s < 128; s++) if (!(s & 0x88) && shown.b[s]) {
    counts[shown.b[s] + 6]++;
    material += [0, 1, 3, 3, 5, 9, 0][Math.abs(shown.b[s])] * Math.sign(shown.b[s]);
  }
  for (const [id, side] of [["bottom", flipped ? -1 : 1], ["top", flipped ? 1 : -1]]) {
    const el = $(id);
    el.querySelector(".chip").classList.toggle("white", side > 0);
    el.querySelector(".who").textContent = game.mode === "two" ? colourName(side)
      : side === game.human ? "You" : `Computer (${LEVELS[game.level].name})`;
    let html = "";
    if (game.fen === E.START) [5, 4, 3, 2, 1].forEach(kind => {
      const lost = [0, 8, 2, 2, 2, 1][kind] - counts[-side * kind + 6];
      for (let i = 0; i < lost; i++) html += pieceSvg(-side * kind);
    });
    const ahead = material * side;
    el.querySelector(".taken").innerHTML = html + (ahead > 0 ? `<b>+${ahead}</b>` : "");
  }
}

function drawMoves() {
  const list = $("moves"), black = firstIsBlack();
  const number = Number(game.fen.split(" ")[5]);
  list.textContent = "";
  let row;
  const cell = (tag, text) => { const el = document.createElement(tag); el.textContent = text; row.append(el); return el; };
  game.moves.forEach((move, i) => {
    const slot = i + (black ? 1 : 0);
    if (slot % 2 === 0 || !row) {
      row = document.createElement("li");
      list.append(row);
      cell("span", `${number + (slot >> 1)}.`);
      if (slot % 2) cell("span", "…");
    }
    const button = cell("button", move.san);
    button.type = "button";
    if (i + 1 === view) { button.className = "now"; button.setAttribute("aria-current", "step"); }
    button.onclick = () => show(i + 1);
  });
  const now = list.querySelector(".now"), scroll = $("scroll");
  if (!now) scroll.scrollTop = view ? scroll.scrollHeight : 0;
  else {
    const a = now.getBoundingClientRect(), b = scroll.getBoundingClientRect();
    if (a.top < b.top) scroll.scrollTop -= b.top - a.top + 4;
    if (a.bottom > b.bottom) scroll.scrollTop += a.bottom - b.bottom + 4;
  }
}

function drawStatus() {
  let text, detail = message || openingName();
  if (game.result) text = game.result.text;
  else if (game.mode === "computer") {
    text = computerToMove() ? "Computer is thinking" : live.inCheck() ? "You are in check" : "Your move";
  } else text = `${colourName(live.turn)} ${live.inCheck() ? "is in check" : "to move"}`;
  if (view < game.moves.length) detail = `Looking back at move ${view} of ${game.moves.length}. Press » to return.`;
  if ($("status").textContent !== text) $("status").textContent = text;
  $("detail").textContent = detail;
  $("first").disabled = $("prev").disabled = view === 0;
  $("last").disabled = $("next").disabled = view === game.moves.length;
  const opens = firstIsBlack() === game.human < 0;
  const stuck = game.mode === "computer" && game.moves.length < (opens ? 1 : 2);
  $("undo").disabled = !game.moves.length || stuck;
  $("hint").disabled = !canMove();
  $("draw").disabled = $("resign").disabled = !!game.result || !game.moves.length || computerToMove();
}

// Redraw everything and save the game.
function refresh(still = false) {
  if (view === game.moves.length) shown = live;
  else {
    shown = new Board(game.fen);
    for (const move of game.moves.slice(0, view)) shown.make(shown.fromUci(move.uci));
  }
  drawPieces(still);
  drawSquares();
  drawPlayers();
  drawClocks();
  drawMoves();
  drawStatus();
  evaluate();
  store("game", game);
}

// ----- evaluation bar -----

let evaluated = "";
function evaluate() {
  document.documentElement.classList.toggle("eval", options.eval);
  $("evalbar").hidden = !options.eval;
  $("evalbar").classList.toggle("flipped", flipped);
  if (!options.eval) { evaluated = ""; return; }
  const at = shown.fen();
  if (at === evaluated) return;
  evaluated = at;
  if (!shown.legal().length) return drawEval(shown.inCheck() ? -shown.turn * E.MATE : 0);
  const moves = game.moves.slice(0, view).map(x => x.uci);
  analyst.ask(game.fen, moves, { ms: 500 }).then(r => { if (evaluated === at) drawEval(r.score); });
}
function drawEval(score) {
  const mate = Math.abs(score) > E.MATE - 200;
  const share = mate ? (score > 0 ? 1 : 0) : 1 / (1 + Math.exp(-score / 250));
  $("evalfill").style.transform = `scaleY(${share})`;
  const el = $("evaltext");
  el.textContent = mate ? (E.MATE === Math.abs(score) ? "#" : "M" + Math.ceil((E.MATE - Math.abs(score)) / 2))
    : (Math.abs(score) / 100).toFixed(1);
  el.classList.toggle("black", score < 0);
}

// ---------------------------------------------------------------------------
// Moving pieces
// ---------------------------------------------------------------------------

const movesFrom = sq => live.legal().filter(m => E.from(m) === sq);

function clearSelection() { selected = -1; }

function show(ply) {
  closePromotion();
  clearSelection();
  hinted = [];
  message = "";
  view = Math.max(0, Math.min(game.moves.length, ply));
  refresh();
}

// Click a piece, then click a square.
function choose(sq) {
  if (!canMove()) return;
  if (selected >= 0 && sq !== selected && tryMove(selected, sq)) return;
  selected = live.b[sq] * live.turn > 0 && sq !== selected ? sq : -1;
  drawSquares();
}

function tryMove(a, b, dragged = false) {
  const choices = movesFrom(a).filter(m => E.to(m) === b);
  if (!choices.length) return false;
  if (E.promo(choices[0])) askPromotion(choices, b);
  else playMove(choices[0], dragged);
  return true;
}

function askPromotion(choices, sq) {
  closePromotion();
  const spot = toSpot(sq), top = spot < 8;
  const veil = document.createElement("div"), box = document.createElement("div");
  veil.id = "veil";
  box.id = "promo";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Promote to");
  box.style.left = (spot & 7) * 12.5 + "%";
  box.style[top ? "top" : "bottom"] = "0";
  const order = choices.slice().sort((x, y) => E.promo(y) - E.promo(x)); // queen first
  if (!top) order.reverse();
  for (const m of order) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", PIECE_NAMES[E.promo(m)]);
    button.innerHTML = pieceSvg(E.promo(m) * live.turn);
    button.onclick = () => { closePromotion(); playMove(m); };
    box.append(button);
  }
  veil.onclick = cancelPromotion;
  board.append(veil, box);
  promoting = { veil, box };
  box.children[top ? 0 : order.length - 1].focus({ preventScroll: true });
}
function closePromotion() {
  if (!promoting) return;
  promoting.veil.remove();
  promoting.box.remove();
  promoting = null;
}
function cancelPromotion() {
  closePromotion();
  clearSelection();
  drawSquares();
}

squares.forEach((el, spot) => {
  el.addEventListener("click", () => { if (!swallowClick) choose(toSquare(spot)); });
});

// Dragging also works, with a mouse. Touch is left alone so the page can scroll.
let drag = null, swallowClick = false;
board.addEventListener("mousedown", event => {
  swallowClick = false;
  if (event.target.closest("#promo")) return;
  event.preventDefault(); // keeps the arrow keys for stepping through the moves
  if (document.activeElement && board.contains(document.activeElement)) document.activeElement.blur();
  const spot = squares.indexOf(event.target.closest(".sq"));
  if (event.button !== 0 || spot < 0 || !canMove()) return;
  const sq = toSquare(spot);
  if (live.b[sq] * live.turn <= 0) return;
  drag = { sq, x: event.clientX, y: event.clientY, item: pieces.find(p => p.sq === sq), on: false };
});
addEventListener("mousemove", event => {
  if (!drag) return;
  if (!event.buttons || !canMove() || !pieces.includes(drag.item)) return endDrag();
  if (!drag.on) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.on = true;
    selected = drag.sq;
    drag.item.el.classList.add("drag");
    drawSquares();
  }
  const box = board.getBoundingClientRect(), half = box.width / 16;
  drag.item.el.style.transform = `translate(${event.clientX - box.left - half}px, ${event.clientY - box.top - half}px)`;
});
addEventListener("mouseup", event => {
  if (!drag) return;
  const { on, sq } = drag;
  if (!on) { drag = null; return; } // a plain click
  swallowClick = true;
  setTimeout(() => { swallowClick = false; });
  endDrag();
  const box = board.getBoundingClientRect();
  const c = Math.floor((event.clientX - box.left) / box.width * 8), r = Math.floor((event.clientY - box.top) / box.height * 8);
  if (c < 0 || c > 7 || r < 0 || r > 7 || !canMove()) return;
  const goal = toSquare(r * 8 + c);
  if (goal !== sq) tryMove(sq, goal, true);
});
function endDrag() {
  if (drag.on) {
    drag.item.el.classList.remove("drag");
    place(drag.item);
  }
  drag = null;
}

// ---------------------------------------------------------------------------
// Buttons, keys and dialogs
// ---------------------------------------------------------------------------

function ask(text, yes = "Yes", no = "No") {
  $("askText").textContent = text;
  $("askYes").textContent = yes;
  $("askNo").textContent = no;
  const dialog = $("askDialog");
  dialog.returnValue = "no";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}

function note(text) {
  message = text;
  drawStatus();
}

$("first").onclick = () => show(0);
$("prev").onclick = () => show(view - 1);
$("next").onclick = () => show(view + 1);
$("last").onclick = () => show(game.moves.length);
$("undo").onclick = undo;

$("flip").onclick = () => {
  closePromotion();
  clearSelection();
  flipped = !flipped;
  refresh(true);
};

$("hint").onclick = async () => {
  const current = game, ply = game.moves.length;
  note("Looking for a good move");
  evaluated = shown.fen(); // the hint also provides this position's evaluation
  const result = await analyst.ask(game.fen, game.moves.map(x => x.uci), { ms: 900 });
  if (game !== current || game.moves.length !== ply || !canMove()) return;
  hinted = [E.square(result.move.slice(0, 2)), E.square(result.move.slice(2, 4))];
  if (options.eval) drawEval(result.score);
  clearSelection();
  drawSquares();
  note(`Hint: ${live.san(live.fromUci(result.move))}`);
};

$("resign").onclick = async () => {
  const current = game, side = game.mode === "computer" ? game.human : live.turn;
  if (!await ask(`${game.mode === "computer" ? "Resign" : colourName(side) + " resigns"}?`, "Resign", "Keep playing")) return;
  if (game === current) finish(side > 0 ? "0-1" : "1-0", `${colourName(side)} resigned. ${colourName(-side)} wins.`);
};

$("draw").onclick = async () => {
  const current = game, ply = game.moves.length;
  if (game.mode === "two") {
    if (await ask(`${colourName(live.turn)} offers a draw. Does ${colourName(-live.turn)} accept?`, "Accept", "Decline") && game === current)
      finish("1/2-1/2", "Draw agreed.");
    return;
  }
  note("The computer is considering your offer");
  evaluated = "";
  const result = await analyst.ask(game.fen, game.moves.map(x => x.uci), { ms: 600 });
  if (game !== current || game.moves.length !== ply || game.result) return;
  // It accepts when it is no better and the game is past the opening.
  if (ply >= 30 && result.score * -game.human <= 10) finish("1/2-1/2", "Draw agreed.");
  else { note("The computer declines a draw"); evaluate(); }
};

// ----- new game -----

$("new").onclick = () => {
  $("fenError").textContent = "";
  $("fen").value = "";
  showComputerOptions();
  $("newDialog").showModal();
};
function showComputerOptions() { $("computerOnly").hidden = $("newForm").elements.mode.value === "two"; }
$("newForm").addEventListener("change", showComputerOptions);
$("newForm").addEventListener("submit", event => {
  const form = $("newForm").elements, fen = form.fen.value.trim() || E.START;
  try { new Board(fen); } catch (error) {
    event.preventDefault();
    $("fenError").textContent = error.message;
    return;
  }
  const side = form.side.value;
  const setup = {
    mode: form.mode.value, level: Number(form.level.value), time: form.time.value, fen,
    human: side === "r" ? (Math.random() < .5 ? 1 : -1) : side === "w" ? 1 : -1,
  };
  store("setup", { mode: setup.mode, level: form.level.value, side, time: setup.time });
  newGame(setup);
});
for (const button of document.querySelectorAll("[data-close]")) button.onclick = () => button.closest("dialog").close();

// ----- options -----

$("options").onclick = () => { $("copied").textContent = ""; $("optionsDialog").showModal(); };
for (const [id, name] of [["optTargets", "targets"], ["optEval", "eval"], ["optSound", "sound"], ["optTurn", "turn"]])
  $(id).onchange = () => { options[name] = $(id).checked; optionsChanged(); };
$("optBoard").onchange = () => { options.board = $("optBoard").value; optionsChanged(); };
function optionsChanged() {
  store("options", options);
  showOptions();
  refresh(true);
}
function showOptions() {
  $("optTargets").checked = options.targets;
  $("optEval").checked = options.eval;
  $("optSound").checked = options.sound;
  $("optTurn").checked = options.turn;
  $("optBoard").value = options.board;
  document.documentElement.dataset.board = options.board;
}

function pgn() {
  const names = game.mode === "two" ? ["White", "Black"]
    : game.human > 0 ? ["Player", `Computer (${LEVELS[game.level].name})`] : [`Computer (${LEVELS[game.level].name})`, "Player"];
  const score = game.result ? game.result.score : "*";
  const tags = [["Event", "Casual game"], ["Site", "?"], ["Date", game.date], ["Round", "-"], ["White", names[0]], ["Black", names[1]], ["Result", score]];
  if (game.base) tags.push(["TimeControl", `${game.base / 1000}+${game.increment / 1000}`]);
  if (game.fen !== E.START) tags.push(["SetUp", "1"], ["FEN", game.fen]);
  let number = Number(game.fen.split(" ")[5]), white = !firstIsBlack();
  const words = [];
  game.moves.forEach((move, i) => {
    if (white) words.push(`${number}.`); else if (i === 0) words.push(`${number}...`);
    words.push(move.san);
    if (!white) number++;
    white = !white;
  });
  words.push(score);
  // PGN lines are kept under 80 characters.
  const text = words.reduce((lines, word) => {
    if (lines[lines.length - 1].length + word.length > 78) lines.push("");
    lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + word;
    return lines;
  }, [""]).join("\n");
  return tags.map(([k, v]) => `[${k} "${v}"]`).join("\n") + `\n\n${text}\n`;
}

async function copy(text, said) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch {
    // Older browsers, or a page opened straight from disk. The text box has to
    // be inside the open dialog to be selectable.
    const box = document.createElement("textarea");
    box.value = text;
    $("optionsDialog").append(box);
    box.select();
    ok = document.execCommand("copy");
    box.remove();
  }
  $("copied").textContent = ok ? said : "Your browser did not allow copying.";
}
$("copyPgn").onclick = () => copy(pgn(), "Moves copied.");
$("copyFen").onclick = () => copy(shown.fen(), "Position copied.");
$("savePgn").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([pgn()], { type: "application/x-chess-pgn" }));
  link.download = `chess-${game.date.replaceAll(".", "-")}.pgn`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  $("copied").textContent = "Game saved.";
};

// ----- keyboard -----

addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]") || event.ctrlKey || event.metaKey || event.altKey) return;
  const { key } = event;
  if (key === "Escape") return promoting ? cancelPromotion() : (clearSelection(), drawSquares());
  if (promoting) {
    const buttons = [...promoting.box.children], step = { ArrowDown: 1, ArrowUp: -1 }[key];
    if (step) {
      event.preventDefault();
      buttons[(buttons.indexOf(document.activeElement) + step + 4) % 4].focus();
    }
    return;
  }
  const spot = squares.indexOf(document.activeElement);
  if (spot >= 0) {
    const r = spot >> 3, c = spot & 7;
    const goal = { ArrowLeft: c > 0 && spot - 1, ArrowRight: c < 7 && spot + 1, ArrowUp: r > 0 && spot - 8, ArrowDown: r < 7 && spot + 8 }[key];
    if (goal === undefined) return;
    event.preventDefault();
    if (goal === false) return;
    focusSpot = goal;
    squares[goal].focus();
    squares.forEach((el, i) => { el.tabIndex = i === goal ? 0 : -1; });
    return;
  }
  const action = { ArrowLeft: "prev", ArrowRight: "next", Home: "first", End: "last" }[key];
  if (!action) return;
  event.preventDefault();
  if (!$(action).disabled) $(action).click();
});

// ----- sounds -----

let audio;
function sound(kind) {
  if (!options.sound) return;
  try {
    audio = audio || new AudioContext();
    if (audio.state === "suspended") audio.resume();
    const tones = { move: [[190, 0]], capture: [[250, 0], [150, .05]], check: [[520, 0], [660, .09]], end: [[392, 0], [494, .14], [587, .28]] }[kind];
    for (const [pitch, delay] of tones) {
      const tone = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + delay;
      const length = kind === "end" ? .35 : .09;
      tone.type = kind === "move" || kind === "capture" ? "triangle" : "sine";
      tone.frequency.setValueAtTime(pitch, at);
      gain.gain.setValueAtTime(.25, at);
      gain.gain.exponentialRampToValueAtTime(.001, at + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + length);
    }
  } catch { /* no sound available */ }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

addEventListener("pagehide", () => { runClock(); store("game", game); });

Object.assign(options, recall("options"));
showOptions();
const setup = recall("setup");
if (setup) for (const name of ["mode", "level", "side", "time"]) $("newForm").elements[name].value = setup[name];

const saved = recall("game");
try {
  if (!saved || !Array.isArray(saved.moves) || !LEVELS[saved.level]) throw new Error("nothing saved");
  game = saved;
  flipped = game.mode === "computer" && game.human < 0;
  begin();
} catch { newGame(); }
}
