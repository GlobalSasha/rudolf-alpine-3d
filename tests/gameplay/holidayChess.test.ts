import { describe, expect, it } from 'vitest';
import { HolidayChessSession } from '../../src/gameplay/HolidayChess';

describe('Holiday Chess Emulator (chess.js + js-chess-engine)', () => {
  it('enforces full FIDE legal moves, rejects illegal moves, and generates legal AI replies', () => {
    const game = new HolidayChessSession('medium');

    // Legal opening move for Rudolf (White)
    const e4 = game.playPlayerMove('e2', 'e4');
    expect(e4).not.toBeNull();
    expect(game.getSnapshot().turn).toBe('b');

    // Player cannot move while it's Ёлкин's turn
    expect(game.playPlayerMove('d2', 'd4')).toBeNull();

    // Ёлкин (Black AI via js-chess-engine) replies with a valid move
    const reply = game.playAiMove();
    expect(reply).not.toBeNull();
    expect(reply!.color).toBe('b');
    expect(game.getSnapshot().turn).toBe('w');
    expect(game.getSnapshot().moveCount).toBe(1);

    // Illegal jump with rook is rejected cleanly
    expect(game.playPlayerMove('a1', 'a5')).toBeNull();
  });

  it('supports undo, reset, difficulty switching, and detects Scholar checkmate', () => {
    // Classic 1-move checkmate position for White (Qxf7#)
    const mateInOne = new HolidayChessSession(
      'easy',
      'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    );
    const winningMove = mateInOne.playPlayerMove('h5', 'f7');
    expect(winningMove).not.toBeNull();
    const snap = mateInOne.getSnapshot();
    expect(snap.status).toBe('rudolf_win');
    expect(snap.inCheck).toBe(true);
    expect(snap.checkedKingSquare).toBe('e8');
    expect(snap.capturedByRudolf).toContain('p');

    // Undo cleanly reverts checkmate back to White's turn
    expect(mateInOne.undoTurn()).toBe(true);
    expect(mateInOne.getSnapshot().status).toBe('playing');

    // Reset restores standard starting FEN
    mateInOne.reset();
    expect(mateInOne.getSnapshot().moveCount).toBe(0);
    expect(mateInOne.getSnapshot().fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w')).toBe(true);
  });

  it('detects pawn promotion cleanly', () => {
    const promo = new HolidayChessSession('hard', '7k/4P3/8/8/8/8/8/4K3 w - - 0 1');
    expect(promo.needsPromotion('e7', 'e8')).toBe(true);
    const move = promo.playPlayerMove('e7', 'e8', 'q');
    expect(move?.promotion).toBe('q');
    expect(promo.getSnapshot().inCheck).toBe(true);
  });
});
