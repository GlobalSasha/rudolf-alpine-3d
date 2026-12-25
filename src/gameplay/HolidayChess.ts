import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { aiMove as engineAiMove } from 'js-chess-engine';

export type ChessDifficulty = 'easy' | 'medium' | 'hard';

const ENGINE_LEVEL: Record<ChessDifficulty, number> = {
  easy: 0,
  medium: 1,
  hard: 2,
};

export type ChessGameStatus =
  | 'playing'
  | 'check'
  | 'rudolf_win'
  | 'rival_win'
  | 'draw_stalemate'
  | 'draw_material'
  | 'draw_repetition'
  | 'draw';

export interface ChessCell {
  square: Square;
  piece: { type: PieceSymbol; color: Color } | null;
}

export interface ChessSnapshot {
  fen: string;
  board: ChessCell[][];
  turn: Color;
  status: ChessGameStatus;
  inCheck: boolean;
  checkedKingSquare: Square | null;
  lastMove: { from: Square; to: Square } | null;
  capturedByRudolf: PieceSymbol[];
  capturedByRival: PieceSymbol[];
  moveCount: number;
  canUndo: boolean;
  difficulty: ChessDifficulty;
}

const PIECE_ORDER: Record<PieceSymbol, number> = { q: 0, r: 1, b: 2, n: 3, p: 4, k: 5 };

/**
 * Full FIDE-legal Holiday Chess session powered by `chess.js` (rules/validation)
 * and `js-chess-engine` (AI opponent for Ёлкин / Grinch).
 * Rudolf always plays White ('w'), Ёлкин plays Black ('b').
 */
export class HolidayChessSession {
  private readonly chess = new Chess();
  private difficulty: ChessDifficulty = 'medium';
  private lastMove: { from: Square; to: Square } | null = null;
  private moveHistory: Move[] = [];

  constructor(difficulty: ChessDifficulty = 'medium', fen?: string) {
    this.difficulty = difficulty;
    if (fen) {
      this.chess.load(fen);
    }
  }

  public setDifficulty(diff: ChessDifficulty): void {
    this.difficulty = diff;
  }

  public getDifficulty(): ChessDifficulty {
    return this.difficulty;
  }

  public reset(): void {
    this.chess.reset();
    this.lastMove = null;
    this.moveHistory = [];
  }

  public getLegalTargets(from: Square): Move[] {
    if (this.chess.isGameOver() || this.chess.turn() !== 'w') return [];
    return this.chess.moves({ square: from, verbose: true });
  }

  public needsPromotion(from: Square, to: Square): boolean {
    return this.getLegalTargets(from).some((m) => m.to === to && Boolean(m.promotion));
  }

  /** Apply Rudolf's (White) move. Returns the executed Move or null if illegal. */
  public playPlayerMove(from: Square, to: Square, promotion: PieceSymbol = 'q'): Move | null {
    if (this.chess.isGameOver() || this.chess.turn() !== 'w') return null;
    try {
      const move = this.chess.move({ from, to, promotion });
      if (!move) return null;
      this.lastMove = { from: move.from, to: move.to };
      this.moveHistory.push(move);
      return move;
    } catch {
      return null;
    }
  }

  /** Compute and apply Ёлкин's (Black) move using `js-chess-engine`. */
  public playAiMove(): Move | null {
    if (this.chess.isGameOver() || this.chess.turn() !== 'b') return null;

    let fromSq: Square | null = null;
    let toSq: Square | null = null;

    try {
      const level = ENGINE_LEVEL[this.difficulty];
      const result = engineAiMove(this.chess.fen(), level) as Record<string, string> | null;
      if (result) {
        const entries = Object.entries(result);
        if (entries.length > 0) {
          const [rawFrom, rawTo] = entries[0]!;
          fromSq = rawFrom.toLowerCase() as Square;
          toSq = rawTo.toLowerCase() as Square;
        }
      }
    } catch {
      // Fallback below picks a legal move cleanly
    }

    if (fromSq && toSq) {
      try {
        const move = this.chess.move({ from: fromSq, to: toSq, promotion: 'q' });
        if (move) {
          this.lastMove = { from: move.from, to: move.to };
          this.moveHistory.push(move);
          return move;
        }
      } catch {
        // Fallback below if engine move disagrees on rare edge case
      }
    }

    const legal = this.chess.moves({ verbose: true });
    if (legal.length === 0) return null;
    const fallback = legal[Math.floor(Math.random() * legal.length)]!;
    const executed = this.chess.move(fallback);
    if (!executed) return null;
    this.lastMove = { from: executed.from, to: executed.to };
    this.moveHistory.push(executed);
    return executed;
  }

  /** Undo the player's last turn (plus AI reply if AI already moved). */
  public undoTurn(): boolean {
    if (this.moveHistory.length === 0) return false;
    // If it's White's turn and Black moved last, undo Black + White; if Black's turn, undo White.
    const steps = this.chess.turn() === 'w' && this.moveHistory.length >= 2 ? 2 : 1;
    for (let i = 0; i < steps; i++) {
      const undone = this.chess.undo();
      if (undone) this.moveHistory.pop();
    }
    const prev = this.moveHistory[this.moveHistory.length - 1];
    this.lastMove = prev ? { from: prev.from, to: prev.to } : null;
    return true;
  }

  public getSnapshot(): ChessSnapshot {
    const rawBoard = this.chess.board();
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
    const board: ChessCell[][] = rawBoard.map((row, rIdx) =>
      row.map((cell, cIdx) => {
        const square = `${files[cIdx]}${8 - rIdx}` as Square;
        return {
          square,
          piece: cell ? { type: cell.type, color: cell.color } : null,
        };
      }),
    );

    const turn = this.chess.turn();
    const inCheck = this.chess.inCheck();
    let checkedKingSquare: Square | null = null;
    if (inCheck) {
      for (const row of board) {
        for (const cell of row) {
          if (cell.piece && cell.piece.type === 'k' && cell.piece.color === turn) {
            checkedKingSquare = cell.square;
          }
        }
      }
    }

    let status: ChessGameStatus = inCheck ? 'check' : 'playing';
    if (this.chess.isCheckmate()) {
      status = turn === 'b' ? 'rudolf_win' : 'rival_win';
    } else if (this.chess.isStalemate()) {
      status = 'draw_stalemate';
    } else if (this.chess.isInsufficientMaterial()) {
      status = 'draw_material';
    } else if (this.chess.isThreefoldRepetition()) {
      status = 'draw_repetition';
    } else if (this.chess.isDraw()) {
      status = 'draw';
    }

    const capturedByRudolf: PieceSymbol[] = [];
    const capturedByRival: PieceSymbol[] = [];
    for (const m of this.moveHistory) {
      if (!m.captured) continue;
      if (m.color === 'w') capturedByRudolf.push(m.captured);
      else capturedByRival.push(m.captured);
    }
    capturedByRudolf.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);
    capturedByRival.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);

    return {
      fen: this.chess.fen(),
      board,
      turn,
      status,
      inCheck,
      checkedKingSquare,
      lastMove: this.lastMove,
      capturedByRudolf,
      capturedByRival,
      moveCount: Math.ceil(this.moveHistory.length / 2),
      canUndo: this.moveHistory.length > 0,
      difficulty: this.difficulty,
    };
  }
}
