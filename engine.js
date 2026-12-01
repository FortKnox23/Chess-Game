"use strict";

// Chess rules and computer opponent. No page access in here: the whole function
// is also turned into text and run inside a Web Worker (see app.js), so it must
// not use anything defined outside itself.
function createEngine() {
  // The board is a 128-entry "0x88" array: square = row * 16 + column, row 0 is
  // the 8th rank (a8 = 0, h1 = 119). A square is off the board if sq & 0x88.
  // Pieces are 1..6 (P N B R Q K), positive for White and negative for Black.
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  const LETTERS = " pnbrqk";
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const KNIGHT = [-33, -31, -18, -14, 14, 18, 31, 33];
  const DIAGONAL = [-17, -15, 15, 17];
  const STRAIGHT = [-16, -1, 1, 16];
  const ALL = DIAGONAL.concat(STRAIGHT);

  // Castling rights are bits: K = 1, Q = 2, k = 4, q = 8.
  const KEEP = new Uint8Array(128).fill(15);
  KEEP[0] = 15 ^ 8; KEEP[7] = 15 ^ 4; KEEP[4] = 3;
  KEEP[112] = 15 ^ 2; KEEP[119] = 15 ^ 1; KEEP[116] = 12;

  // A move is one integer: from | to << 7 | promotion << 14 | flag.
  const CAPTURE = 1 << 17, DOUBLE = 1 << 18, EP = 1 << 19, CASTLE = 1 << 20;
  const from = m => m & 127, to = m => (m >> 7) & 127, promo = m => (m >> 14) & 7;

  const name = sq => "abcdefgh"[sq & 7] + (8 - (sq >> 4));
  const square = s => (8 - Number(s[1])) * 16 + "abcdefgh".indexOf(s[0]);

  // Zobrist keys (two 32-bit halves), from a fixed seed.
  let seed = 246353424;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return seed | 0;
  };
  const randoms = n => Int32Array.from({ length: n }, random);
  const Z1 = randoms(13 * 128), Z2 = randoms(13 * 128);
  const ZC1 = randoms(16), ZC2 = randoms(16), ZE1 = randoms(8), ZE2 = randoms(8);
  const ZS1 = random(), ZS2 = random();

  class Board {
    constructor(fen = START) { this.load(fen); }

    load(fen) {
      const parts = fen.trim().split(/\s+/);
      const rows = parts[0].split("/");
      if (rows.length !== 8) throw new Error("The position needs 8 rows separated by slashes.");
      this.b = new Int8Array(128);
      this.kings = [-1, -1]; // White, Black
      rows.forEach((row, r) => {
        let c = 0;
        for (const ch of row) {
          if (ch >= "1" && ch <= "8") { c += Number(ch); continue; }
          const kind = LETTERS.indexOf(ch.toLowerCase());
          if (kind < 1 || c > 7) throw new Error(`Row ${8 - r} of the position is not valid.`);
          const white = ch !== ch.toLowerCase();
          if (kind === P && (r === 0 || r === 7)) throw new Error("Pawns cannot stand on the first or last rank.");
          if (kind === K) {
            if (this.kings[white ? 0 : 1] >= 0) throw new Error("Each side must have exactly one king.");
            this.kings[white ? 0 : 1] = r * 16 + c;
          }
          this.b[r * 16 + c++] = white ? kind : -kind;
        }
        if (c !== 8) throw new Error(`Row ${8 - r} of the position does not add up to 8 squares.`);
      });
      if (this.kings[0] < 0 || this.kings[1] < 0) throw new Error("Each side must have exactly one king.");
      if (parts[1] && parts[1] !== "w" && parts[1] !== "b") throw new Error("The side to move must be w or b.");
      this.turn = parts[1] === "b" ? -1 : 1;

      // Only keep castling rights that match where the pieces stand.
      const rights = parts[2] || "-";
      const at = (s, piece) => this.b[square(s)] === piece;
      this.castling = 0;
      if (rights.includes("K") && at("e1", K) && at("h1", R)) this.castling |= 1;
      if (rights.includes("Q") && at("e1", K) && at("a1", R)) this.castling |= 2;
      if (rights.includes("k") && at("e8", -K) && at("h8", -R)) this.castling |= 4;
      if (rights.includes("q") && at("e8", -K) && at("a8", -R)) this.castling |= 8;

      this.ep = -1;
      if (/^[a-h][36]$/.test(parts[3] || "")) {
        const sq = square(parts[3]), behind = sq + 16 * this.turn;
        if ((sq >> 4) === (this.turn > 0 ? 2 : 5) && !this.b[sq] && this.b[behind] === -this.turn * P) this.ep = sq;
      }
      this.half = Math.max(0, parseInt(parts[4], 10) || 0);
      this.full = Math.max(1, parseInt(parts[5], 10) || 1);
      this.stack = [];
      if (this.inCheck(-this.turn)) throw new Error("The side that just moved is still in check.");

      let h1 = 0, h2 = 0;
      for (let s = 0; s < 128; s++) {
        if (s & 0x88 || !this.b[s]) continue;
        h1 ^= Z1[(this.b[s] + 6) * 128 + s];
        h2 ^= Z2[(this.b[s] + 6) * 128 + s];
      }
      if (this.turn < 0) { h1 ^= ZS1; h2 ^= ZS2; }
      this.h1 = h1 ^ ZC1[this.castling];
      this.h2 = h2 ^ ZC2[this.castling];
      this.hashEp();
    }

    // En passant only counts towards the hash when a pawn stands ready to take.
    hashEp() {
      if (this.ep < 0) return;
      const pawn = this.turn * P, row = this.ep + 16 * this.turn;
      const left = row - 1, right = row + 1;
      if ((!(left & 0x88) && this.b[left] === pawn) || (!(right & 0x88) && this.b[right] === pawn)) {
        this.h1 ^= ZE1[this.ep & 7];
        this.h2 ^= ZE2[this.ep & 7];
      }
    }

    fen() {
      let text = "";
      for (let r = 0; r < 8; r++) {
        let gap = 0;
        for (let c = 0; c < 8; c++) {
          const piece = this.b[r * 16 + c];
          if (!piece) { gap++; continue; }
          if (gap) text += gap;
          gap = 0;
          text += piece > 0 ? LETTERS[piece].toUpperCase() : LETTERS[-piece];
        }
        if (gap) text += gap;
        if (r < 7) text += "/";
      }
      const rights = ["K", "Q", "k", "q"].filter((_, i) => this.castling & (1 << i)).join("") || "-";
      return `${text} ${this.turn > 0 ? "w" : "b"} ${rights} ${this.ep < 0 ? "-" : name(this.ep)} ${this.half} ${this.full}`;
    }

    // Identity for threefold repetition. En passant counts only if it is legal.
    key() {
      const parts = this.fen().split(" ").slice(0, 4);
      if (this.ep >= 0 && !this.legal().some(m => m & EP)) parts[3] = "-";
      return parts.join(" ");
    }

    // ----- attacks and move generation -----

    attacked(sq, by) {
      const b = this.b;
      const left = sq + 15 * by, right = sq + 17 * by;
      if (!(left & 0x88) && b[left] === by * P) return true;
      if (!(right & 0x88) && b[right] === by * P) return true;
      for (let i = 0; i < 8; i++) {
        const s = sq + KNIGHT[i];
        if (!(s & 0x88) && b[s] === by * N) return true;
      }
      for (let i = 0; i < 8; i++) {
        const d = ALL[i], slider = (i < 4 ? B : R) * by;
        let s = sq + d;
        if (!(s & 0x88) && b[s] === by * K) return true;
        while (!(s & 0x88)) {
          const piece = b[s];
          if (piece) {
            if (piece === slider || piece === by * Q) return true;
            break;
          }
          s += d;
        }
      }
      return false;
    }

    inCheck(side = this.turn) { return this.attacked(this.kings[side > 0 ? 0 : 1], -side); }

    // All moves, ignoring whether they leave the king in check.
    pseudo(capturesOnly = false) {
      const b = this.b, side = this.turn, list = [];
      const pawnMove = (f, t, flag) => {
        if (t < 16 || t >= 112) for (const kind of [Q, R, B, N]) list.push(f | t << 7 | kind << 14 | flag);
        else list.push(f | t << 7 | flag);
      };
      for (let sq = 0; sq < 120; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const piece = b[sq] * side;
        if (piece <= 0) continue;
        if (piece === P) {
          const step = -16 * side, ahead = sq + step;
          if (!b[ahead]) {
            if (!capturesOnly || ahead < 16 || ahead >= 112) pawnMove(sq, ahead, 0);
            if (!capturesOnly && (sq >> 4) === (side > 0 ? 6 : 1) && !b[ahead + step]) pawnMove(sq, ahead + step, DOUBLE);
          }
          for (let t = ahead - 1; t <= ahead + 1; t += 2) {
            if (t & 0x88) continue;
            if (b[t] * side < 0) pawnMove(sq, t, CAPTURE);
            else if (t === this.ep) pawnMove(sq, t, CAPTURE | EP);
          }
          continue;
        }
        const dirs = piece === N ? KNIGHT : piece === B ? DIAGONAL : piece === R ? STRAIGHT : ALL;
        const slides = piece !== N && piece !== K;
        for (let i = 0; i < dirs.length; i++) {
          let t = sq + dirs[i];
          while (!(t & 0x88)) {
            if (b[t]) {
              if (b[t] * side < 0) list.push(sq | t << 7 | CAPTURE);
              break;
            }
            if (!capturesOnly) list.push(sq | t << 7);
            if (!slides) break;
            t += dirs[i];
          }
        }
        if (piece === K && !capturesOnly) this.castles(sq, list);
      }
      return list;
    }

    castles(sq, list) {
      const rights = this.turn > 0 ? this.castling & 3 : this.castling >> 2;
      if (!rights || this.attacked(sq, -this.turn)) return;
      const b = this.b;
      if (rights & 1 && !b[sq + 1] && !b[sq + 2] && !this.attacked(sq + 1, -this.turn))
        list.push(sq | (sq + 2) << 7 | CASTLE);
      if (rights & 2 && !b[sq - 1] && !b[sq - 2] && !b[sq - 3] && !this.attacked(sq - 1, -this.turn))
        list.push(sq | (sq - 2) << 7 | CASTLE);
    }

    legal() {
      return this.pseudo().filter(m => {
        this.make(m);
        const ok = !this.inCheck(-this.turn);
        this.unmake();
        return ok;
      });
    }

    // ----- making moves -----

    put(sq, piece) {
      this.b[sq] = piece;
      this.h1 ^= Z1[(piece + 6) * 128 + sq];
      this.h2 ^= Z2[(piece + 6) * 128 + sq];
    }

    lift(sq) {
      const piece = this.b[sq];
      this.h1 ^= Z1[(piece + 6) * 128 + sq];
      this.h2 ^= Z2[(piece + 6) * 128 + sq];
      this.b[sq] = 0;
      return piece;
    }

    // Move 0 is a null move (pass), used only by the search.
    make(m) {
      const undo = { m, taken: 0, castling: this.castling, ep: this.ep, half: this.half, h1: this.h1, h2: this.h2 };
      this.stack.push(undo);
      this.hashEp();
      this.ep = -1;
      const side = this.turn;
      if (m) {
        const f = from(m), t = to(m);
        if (m & EP) undo.taken = this.lift(t + 16 * side);
        else if (m & CAPTURE) undo.taken = this.lift(t);
        const piece = this.lift(f), kind = piece * side;
        this.put(t, promo(m) ? promo(m) * side : piece);
        if (kind === K) this.kings[side > 0 ? 0 : 1] = t;
        if (m & CASTLE) {
          if (t > f) this.put(t - 1, this.lift(t + 1));
          else this.put(t + 1, this.lift(t - 2));
        }
        if (m & DOUBLE) this.ep = (f + t) >> 1;
        this.half = kind === P || undo.taken ? 0 : this.half + 1;
        const rights = this.castling & KEEP[f] & KEEP[t];
        this.h1 ^= ZC1[this.castling] ^ ZC1[rights];
        this.h2 ^= ZC2[this.castling] ^ ZC2[rights];
        this.castling = rights;
      } else this.half++;
      if (side < 0) this.full++;
      this.turn = -side;
      this.h1 ^= ZS1;
      this.h2 ^= ZS2;
      this.hashEp();
    }

    unmake() {
      const undo = this.stack.pop(), m = undo.m, b = this.b;
      this.turn = -this.turn;
      const side = this.turn;
      if (side < 0) this.full--;
      if (m) {
        const f = from(m), t = to(m);
        b[f] = promo(m) ? side * P : b[t];
        b[t] = 0;
        if (m & EP) b[t + 16 * side] = undo.taken;
        else if (undo.taken) b[t] = undo.taken;
        if (b[f] === side * K) this.kings[side > 0 ? 0 : 1] = f;
        if (m & CASTLE) {
          if (t > f) { b[t + 1] = b[t - 1]; b[t - 1] = 0; }
          else { b[t - 2] = b[t + 1]; b[t + 1] = 0; }
        }
      }
      this.castling = undo.castling;
      this.ep = undo.ep;
      this.half = undo.half;
      this.h1 = undo.h1;
      this.h2 = undo.h2;
    }

    // ----- draws -----

    insufficient() {
      let count = 0, bishops = 0, colours = 0;
      for (let s = 0; s < 120; s++) {
        if (s & 0x88) { s += 7; continue; }
        const kind = Math.abs(this.b[s]);
        if (!kind || kind === K) continue;
        if (kind !== B && kind !== N) return false;
        count++;
        if (kind === B) { bishops++; colours |= 1 << ((s >> 4) + s & 1); }
      }
      return count <= 1 || (bishops === count && colours !== 3);
    }

    // Could this side ever mate? Used when the other side runs out of time.
    canMate(side) {
      let minor = 0;
      for (let s = 0; s < 128; s++) {
        if (s & 0x88) continue;
        const kind = this.b[s] * side;
        if (kind === P || kind === R || kind === Q) return true;
        if (kind === N || kind === B) minor++;
      }
      return minor > 1;
    }

    repeated() {
      const last = this.stack.length, stop = Math.max(0, last - this.half);
      for (let i = last - 4; i >= stop; i -= 2)
        if (this.stack[i].h1 === this.h1 && this.stack[i].h2 === this.h2) return true;
      return false;
    }

    // ----- notation -----

    uci(m) { return name(from(m)) + name(to(m)) + (promo(m) ? LETTERS[promo(m)] : ""); }
    fromUci(text) { return this.legal().find(m => this.uci(m) === text) || 0; }
    fromSan(text) {
      const clean = s => s.replace(/[+#]/g, "");
      const legal = this.legal();
      return legal.find(m => clean(this.san(m, legal)) === clean(text)) || 0;
    }

    san(m, legal = this.legal()) {
      const f = from(m), t = to(m), kind = Math.abs(this.b[f]);
      const x = m & CAPTURE ? "x" : "";
      let text;
      if (m & CASTLE) text = t > f ? "O-O" : "O-O-O";
      else if (kind === P) {
        text = (x ? name(f)[0] + "x" : "") + name(t);
        if (promo(m)) text += "=" + LETTERS[promo(m)].toUpperCase();
      } else {
        const rivals = legal.map(from).filter((s, i) => to(legal[i]) === t && s !== f && this.b[s] === this.b[f]);
        let hint = "";
        if (rivals.length) {
          if (rivals.every(s => (s & 7) !== (f & 7))) hint = name(f)[0];
          else if (rivals.every(s => (s >> 4) !== (f >> 4))) hint = name(f)[1];
          else hint = name(f);
        }
        text = LETTERS[kind].toUpperCase() + hint + x + name(t);
      }
      this.make(m);
      if (this.inCheck()) text += this.legal().length ? "+" : "#";
      this.unmake();
      return text;
    }
  }

  // ---------------------------------------------------------------------------
  // Evaluation
  // ---------------------------------------------------------------------------

  const VALUE = [0, 100, 320, 330, 500, 900, 0];
  const PHASE = [0, 0, 1, 1, 2, 4, 0];
  const MATE = 30000, INF = 32000;

  // Positional bonus from White's point of view: [middlegame, endgame].
  function bonus(kind, row, col) {
    const centre = 3.5 - Math.max(Math.abs(row - 3.5), Math.abs(col - 3.5)); // 0 edge, 3 centre
    const middle = 3.5 - Math.abs(col - 3.5);
    const up = 6 - row; // ranks advanced, for a pawn
    switch (kind) {
      case P: return [up * 3 + (middle > 2 ? up * 6 : middle === 2 ? up * 2 : 0), up * 9];
      case N: return [centre * 14 - 26 - (row === 7 ? 8 : 0), centre * 10 - 18];
      case B: return [centre * 7 - 8 - (row === 7 ? 10 : 0) + (row === 6 && (col === 1 || col === 6) ? 8 : 0), centre * 5 - 6];
      case R: return [(row === 1 ? 18 : 0) + (middle > 2 ? 6 : 0), row === 1 ? 14 : 0];
      case Q: return [centre * 2 - (row < 5 ? 4 : 0), centre * 8 - 8];
      default: return [row === 7 ? (col === 6 || col === 1 ? 34 : col === 2 ? 22 : middle === 3 ? 0 : 14) : row === 6 ? -14 : -40, centre * 16 - 24];
    }
  }
  const MG = [], EG = [];
  for (let kind = 0; kind <= K; kind++) {
    MG[kind] = new Int16Array(128);
    EG[kind] = new Int16Array(128);
    for (let s = 0; kind && s < 128; s++) {
      if (s & 0x88) continue;
      const [mg, eg] = bonus(kind, s >> 4, s & 7);
      MG[kind][s] = VALUE[kind] + mg;
      EG[kind][s] = VALUE[kind] + eg + (kind === P ? 10 : 0);
    }
  }

  // Per file, offset by one so that the edges need no special case.
  const wPawns = new Int8Array(10), bPawns = new Int8Array(10);
  const wBack = new Int8Array(10), bBack = new Int8Array(10); // row of the rearmost pawn
  const rooks = [], pawns = [];

  // Score in centipawns from the point of view of the side to move.
  function evaluate(pos) {
    const b = pos.b;
    let mg = 0, eg = 0, phase = 0, wBishops = 0, bBishops = 0, wMat = 0, bMat = 0;
    wPawns.fill(0); bPawns.fill(0); wBack.fill(-1); bBack.fill(9);
    rooks.length = pawns.length = 0;
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const piece = b[s];
      if (!piece) continue;
      const white = piece > 0, kind = white ? piece : -piece;
      // Flipping the row gives Black's square in White's tables.
      const at = white ? s : s ^ 112, sign = white ? 1 : -1;
      mg += sign * MG[kind][at];
      eg += sign * EG[kind][at];
      phase += PHASE[kind];
      if (white) wMat += VALUE[kind]; else bMat += VALUE[kind];
      const file = (s & 7) + 1, row = s >> 4;
      if (kind === P) {
        pawns.push(s);
        if (white) { wPawns[file]++; if (row > wBack[file]) wBack[file] = row; }
        else { bPawns[file]++; if (row < bBack[file]) bBack[file] = row; }
      } else if (kind === B) { if (white) wBishops++; else bBishops++; }
      else if (kind === R) rooks.push(s);
      if (kind === B || kind === R) {
        // Mobility: count open squares along each line.
        const dirs = kind === B ? DIAGONAL : STRAIGHT;
        let open = 0;
        for (let i = 0; i < 4; i++)
          for (let t = s + dirs[i]; !(t & 0x88) && !b[t]; t += dirs[i]) open++;
        mg += sign * (open - 5) * (kind === B ? 4 : 2);
        eg += sign * (open - 5) * 3;
      }
    }
    if (wBishops > 1) { mg += 28; eg += 42; }
    if (bBishops > 1) { mg -= 28; eg -= 42; }

    for (const s of pawns) {
      const white = b[s] > 0, sign = white ? 1 : -1, f = (s & 7) + 1, row = s >> 4;
      const own = white ? wPawns : bPawns;
      if (own[f] > 1) { mg -= sign * 6; eg -= sign * 11; }
      if (!own[f - 1] && !own[f + 1]) { mg -= sign * 12; eg -= sign * 12; }
      const passed = white
        ? bBack[f - 1] >= row && bBack[f] >= row && bBack[f + 1] >= row
        : wBack[f - 1] <= row && wBack[f] <= row && wBack[f + 1] <= row;
      if (passed) {
        const up = white ? 6 - row : row - 1;
        mg += sign * up * up * 2;
        eg += sign * (8 + up * up * 5);
      }
    }
    for (const s of rooks) {
      const white = b[s] > 0, f = (s & 7) + 1;
      if ((white ? wPawns : bPawns)[f]) continue;
      mg += (white ? 1 : -1) * ((white ? bPawns : wPawns)[f] ? 12 : 24);
    }
    // Pawn shelter in front of a king that has left the centre.
    for (let side = 1; side >= -1; side -= 2) {
      const k = pos.kings[side > 0 ? 0 : 1];
      if ((k & 7) > 2 && (k & 7) < 5) continue;
      for (let d = 15; d <= 17; d++) {
        const near = k - d * side, far = near - 16 * side;
        if (near & 0x88) continue;
        if (b[near] === side * P) mg += side * 12;
        else if (!(far & 0x88) && b[far] === side * P) mg += side * 6;
      }
    }
    // Winning with few pieces left: drive the enemy king to the edge.
    if (phase <= 10 && Math.abs(wMat - bMat) >= 300) {
      const side = wMat > bMat ? 1 : -1;
      const mine = pos.kings[side > 0 ? 0 : 1], theirs = pos.kings[side > 0 ? 1 : 0];
      const edge = Math.abs((theirs >> 4) - 3.5) + Math.abs((theirs & 7) - 3.5);
      const gap = Math.abs((mine >> 4) - (theirs >> 4)) + Math.abs((mine & 7) - (theirs & 7));
      eg += side * (edge * 12 - gap * 5);
    }
    const p = Math.min(24, phase);
    const score = Math.round((mg * p + eg * (24 - p)) / 24);
    return (pos.turn > 0 ? score : -score) + 8;
  }

  // ---------------------------------------------------------------------------
  // Search: iterative deepening alpha-beta with a transposition table
  // ---------------------------------------------------------------------------

  const TT = 1 << 18;
  const tt1 = new Int32Array(TT), tt2 = new Int32Array(TT), ttMove = new Int32Array(TT);
  const ttScore = new Int16Array(TT), ttDepth = new Int8Array(TT);
  const ttFlag = new Int8Array(TT); // 1 exact, 2 lower bound, 3 upper bound
  const killers = new Int32Array(160);
  const history = new Int32Array(13 * 128);
  const MAX_PLY = 70;
  const STOP = { stop: true };
  let nodes = 0, deadline = 0;

  function tick() {
    if ((++nodes & 1023) === 0 && performance.now() > deadline) throw STOP;
  }

  // Sort promising moves first so alpha-beta prunes more.
  function order(pos, moves, best, ply) {
    const b = pos.b, n = moves.length, scores = new Array(n);
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      let score;
      if (m === best) score = 1e9;
      else if (m & CAPTURE) score = 1e7 + (m & EP ? 1000 : VALUE[Math.abs(b[to(m)])] * 10) - VALUE[Math.abs(b[from(m)])];
      else if (m === killers[ply * 2] || m === killers[ply * 2 + 1]) score = 9e6;
      else score = Math.min(8e6, history[(b[from(m)] + 6) * 128 + to(m)]);
      if (promo(m) === Q) score += 1.5e7;
      // Insertion sort: the lists are short.
      let j = i - 1;
      while (j >= 0 && scores[j] < score) { scores[j + 1] = scores[j]; moves[j + 1] = moves[j]; j--; }
      scores[j + 1] = score;
      moves[j + 1] = m;
    }
    return moves;
  }

  // Play out captures so the search does not stop in the middle of an exchange.
  function quiesce(pos, alpha, beta, ply) {
    tick();
    if (ply >= MAX_PLY) return evaluate(pos);
    const check = pos.inCheck();
    let best = check ? ply - MATE : evaluate(pos);
    const stand = best;
    if (!check) {
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    }
    for (const m of order(pos, pos.pseudo(!check), 0, ply)) {
      // Skip captures that cannot bring the score back up to alpha.
      if (!check && !promo(m) && stand + VALUE[m & EP ? P : Math.abs(pos.b[to(m)])] + 150 < alpha) continue;
      pos.make(m);
      if (pos.inCheck(-pos.turn)) { pos.unmake(); continue; }
      const score = -quiesce(pos, -beta, -alpha, ply + 1);
      pos.unmake();
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  function search(pos, depth, alpha, beta, ply, allowNull) {
    tick();
    const check = pos.inCheck();
    if (pos.repeated() || pos.insufficient()) return 0;
    if (pos.half >= 100 && (!check || pos.legal().length)) return 0;
    if (ply >= MAX_PLY) return evaluate(pos);
    if (check) depth++;
    if (depth <= 0) return quiesce(pos, alpha, beta, ply);

    const slot = (pos.h1 >>> 0) % TT, start = alpha;
    const flag = tt1[slot] === pos.h1 && tt2[slot] === pos.h2 ? ttFlag[slot] : 0;
    let best = flag ? ttMove[slot] : 0;
    if (flag && ttDepth[slot] >= depth) {
      let score = ttScore[slot]; // mate scores are stored relative to the node
      if (score > MATE - 200) score -= ply; else if (score < 200 - MATE) score += ply;
      if (flag === 1 || (flag === 2 && score >= beta) || (flag === 3 && score <= alpha)) return score;
    }

    // Null move: if passing still beats beta, a real move surely does. Unsafe
    // with only pawns left, where having to move can be a disadvantage.
    if (allowNull && !check && depth >= 3 && beta < MATE - 200 && hasPieces(pos) && evaluate(pos) >= beta) {
      pos.make(0);
      const score = -search(pos, depth - 3, -beta, 1 - beta, ply + 1, false);
      pos.unmake();
      if (score >= beta) return score > MATE - 200 ? beta : score;
    }

    let top = -INF, count = 0;
    for (const m of order(pos, pos.pseudo(), best, ply)) {
      const piece = pos.b[from(m)];
      pos.make(m);
      if (pos.inCheck(-pos.turn)) { pos.unmake(); continue; }
      count++;
      let score;
      if (count === 1) score = -search(pos, depth - 1, -beta, -alpha, ply + 1, true);
      else {
        // Later quiet moves are searched less deeply unless they surprise us.
        const quiet = !(m & CAPTURE) && !promo(m) && !check;
        const less = quiet && depth >= 3 && count > 4 && !pos.inCheck() ? (count > 12 ? 2 : 1) : 0;
        score = -search(pos, depth - 1 - less, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && less) score = -search(pos, depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && score < beta) score = -search(pos, depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.unmake();
      if (score > top) { top = score; best = m; }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!(m & CAPTURE)) {
          if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
          history[(piece + 6) * 128 + to(m)] += depth * depth;
        }
        break;
      }
    }
    if (!count) return check ? ply - MATE : 0;

    tt1[slot] = pos.h1; tt2[slot] = pos.h2; ttMove[slot] = best; ttDepth[slot] = depth;
    ttScore[slot] = top > MATE - 200 ? top + ply : top < 200 - MATE ? top - ply : top;
    ttFlag[slot] = top >= beta ? 2 : top > start ? 1 : 3;
    return top;
  }

  function hasPieces(pos) {
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const kind = pos.b[s] * pos.turn;
      if (kind > P && kind < K) return true;
    }
    return false;
  }

  // Choose a move. `noise` (centipawns) makes weaker levels misjudge positions.
  // The score returned is from White's point of view.
  function think(pos, { ms = 1000, depth = 64, noise = 0 } = {}) {
    nodes = 0;
    deadline = performance.now() + ms;
    killers.fill(0);
    for (let i = 0; i < history.length; i++) history[i] >>= 3;
    const base = pos.stack.length;
    const moves = order(pos, pos.legal(), 0, 0);
    if (!moves.length) return null;
    let best = moves[0], score = 0, reached = 0;
    try {
      for (let d = 1; d <= depth; d++) {
        let alpha = -INF, found = moves[0];
        for (const m of moves) {
          pos.make(m);
          let s;
          if (noise) s = Math.round(-search(pos, d - 1, -INF, INF, 1, true) + Math.random() * noise);
          else {
            s = alpha > -INF ? -search(pos, d - 1, -alpha - 1, -alpha, 1, true) : INF;
            if (s > alpha) s = -search(pos, d - 1, -INF, -alpha, 1, true);
          }
          pos.unmake();
          if (s > alpha) {
            alpha = s;
            found = m;
            // A better move found part-way through a deeper pass still counts.
            best = m; score = s;
          }
        }
        reached = d;
        moves.splice(moves.indexOf(found), 1);
        moves.unshift(found);
        if (Math.abs(score) > MATE - 200 && MATE - Math.abs(score) <= d) break;
      }
    } catch (error) {
      if (error !== STOP) throw error;
    }
    while (pos.stack.length > base) pos.unmake();
    score = Math.max(-MATE, Math.min(MATE, score));
    return { move: pos.uci(best), score: score * pos.turn, depth: reached, nodes };
  }

  return { Board, START, MATE, LETTERS, from, to, promo, name, square, think, evaluate, CAPTURE, CASTLE, EP };
}
