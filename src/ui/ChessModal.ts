import type { Color, PieceSymbol, Square } from 'chess.js';
import {
  HolidayChessSession,
  type ChessDifficulty,
  type ChessGameStatus,
  type ChessSnapshot,
} from '../gameplay/HolidayChess';

export interface ChessModalCallbacks {
  onClose: () => void;
  onMoveSound?: (captured: boolean, check: boolean) => void;
  onWinSound?: () => void;
  onUiClick?: () => void;
}

const MINI_SYMBOL: Record<PieceSymbol, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};

/**
 * Clean, high-contrast top-down festive Staunton SVG chess pieces:
 * - White (Rudolf): warm snow-ivory with golden crown/trim & crisp dark contour.
 * - Black (Ёлкин): festive pine-green & crimson accents with bright gold contour so every piece pops!
 */
function renderPieceSvg(type: PieceSymbol, color: Color): string {
  const isWhite = color === 'w';
  const fill = isWhite ? '#fffaf0' : '#1f5e36';
  const accent = isWhite ? '#f5b82e' : '#e11d48';
  const stroke = isWhite ? '#2c1e12' : '#fef3c7';
  const baseFill = isWhite ? '#f3dfba' : '#143d22';

  let body = '';
  switch (type) {
    case 'p':
      body = `
        <circle cx="22.5" cy="14.5" r="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2.1"/>
        <path d="M15 36h15l-2.5-10.5c-1.5-2.8-8.5-2.8-10 0L15 36z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <rect x="11.5" y="35.5" width="22" height="4.5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>
        <circle cx="22.5" cy="11" r="2.1" fill="${accent}"/>`;
      break;
    case 'r':
      body = `
        <path d="M11 11h5v4h4v-4h5v4h4v-4h5v8l-3.5 3v13H14.5V22L11 19v-8z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <rect x="10.5" y="35" width="24" height="5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>
        <rect x="16" y="23" width="13" height="3.2" rx="1.4" fill="${accent}"/>`;
      break;
    case 'n':
      body = `
        <path d="M14 35.5c1-8 3-11.5 6.5-14-3.5 1-6.5 1.5-8.5-.5-1.4-1.4-.5-4.5 2-6.5 2.5-2 5-3.5 6.5-6.5l3 2.2c4.8.8 8.5 5 8.5 11.3 0 5.5-2 10-3 14H14z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <circle cx="19.5" cy="14.5" r="1.7" fill="${accent}"/>
        <rect x="11" y="35.5" width="23" height="4.5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>`;
      break;
    case 'b':
      body = `
        <circle cx="22.5" cy="8.5" r="2.8" fill="${accent}" stroke="${stroke}" stroke-width="1.6"/>
        <path d="M22.5 11.5c-5.5 3-7.8 8.2-6.2 14.5h12.4c1.6-6.3-.7-11.5-6.2-14.5z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <path d="M19.5 19.5h6M22.5 16.5v6" stroke="${accent}" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M15 26h15l1.5 9.5h-18L15 26z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <rect x="10.5" y="35.5" width="24" height="4.5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>`;
      break;
    case 'q':
      body = `
        <path d="M9.5 15l5.5 13h15l5.5-13-7.2 6.8L22.5 11l-5.8 10.8L9.5 15z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <circle cx="9.5" cy="13.5" r="2.3" fill="${accent}" stroke="${stroke}" stroke-width="1.4"/>
        <circle cx="22.5" cy="9.5" r="2.6" fill="${accent}" stroke="${stroke}" stroke-width="1.4"/>
        <circle cx="35.5" cy="13.5" r="2.3" fill="${accent}" stroke="${stroke}" stroke-width="1.4"/>
        <path d="M14.5 28h16l1.5 7.5h-19L14.5 28z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <rect x="10.5" y="35.5" width="24" height="4.5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>`;
      break;
    case 'k':
      body = `
        <path d="M22.5 5.5v7.5M18.8 9.2h7.4" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
        <path d="M13 21c0-4.8 4.2-7.5 9.5-7.5S32 16.2 32 21c0 4.5-2.6 8-4.5 14.5h-10C15.6 29 13 25.5 13 21z" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <path d="M15.5 23.5c2.2-1.8 11.8-1.8 14 0" fill="none" stroke="${accent}" stroke-width="2.4" stroke-linecap="round"/>
        <rect x="10.5" y="35.5" width="24" height="4.5" rx="2.2" fill="${baseFill}" stroke="${stroke}" stroke-width="2"/>`;
      break;
  }

  return `<svg class="chess-piece-svg" viewBox="0 0 45 45" aria-hidden="true">${body}</svg>`;
}

const STATUS_LABELS: Record<ChessGameStatus, (turn: Color, thinking: boolean) => string> = {
  playing: (turn, thinking) => (turn === 'w' ? 'Твой ход — выбери белую фигуру' : thinking ? 'Ёлкин обдумывает ход…' : 'Ход Ёлкина…'),
  check: (turn, thinking) => (turn === 'w' ? '⚠ Шах твоему королю!' : thinking ? '🔥 Шах Ёлкину! Он защищается…' : '🔥 Шах Ёлкину!'),
  rudolf_win: () => '🏆 МАТ! Рудольф победил Ёлкина!',
  rival_win: () => '😈 МАТ! Ёлкин выиграл партию — сыграй реванш!',
  draw_stalemate: () => '🤝 Пат — ничья!',
  draw_material: () => '🤝 Ничья (недостаточно фигур для мата)',
  draw_repetition: () => '🤝 Ничья (троекратное повторение)',
  draw: () => '🤝 Ничья!',
};

/**
 * Festive top-down Holiday Chess overlay modal played inside Rudolf's 2nd-floor Chalet Lounge.
 * Exit at any moment via ✕, «Выйти в шале», backdrop click, or Escape.
 */
export class ChessModal {
  private readonly root: HTMLElement;
  private readonly callbacks: ChessModalCallbacks;
  private readonly session = new HolidayChessSession('medium');

  private readonly backdropEl: HTMLElement;
  private readonly boardEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly rudolfCapEl: HTMLElement;
  private readonly rivalCapEl: HTMLElement;
  private readonly undoBtnEl: HTMLButtonElement;
  private readonly promoEl: HTMLElement;
  private readonly diffBtns: HTMLButtonElement[];

  private open = false;
  private selectedSquare: Square | null = null;
  private legalTargets = new Map<Square, boolean>(); // square -> isCapture
  private pendingPromotion: { from: Square; to: Square } | null = null;
  private aiThinking = false;
  private aiTimer: number | null = null;

  constructor(container: HTMLElement, callbacks: ChessModalCallbacks) {
    this.root = container;
    this.callbacks = callbacks;

    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'alpine-modal-backdrop chess-backdrop alpine-hidden';
    this.backdropEl.dataset.role = 'chess-modal';
    this.backdropEl.innerHTML = `
      <section class="alpine-modal toy-chess-card" role="dialog" aria-modal="true" aria-label="Новогодние шахматы">
        <div class="toy-ribbon toy-chess-ribbon"><span>♔ НОВОГОДНИЕ ШАХМАТЫ</span></div>
        <button type="button" class="alpine-icon-btn toy-pause-close" data-chess="close" aria-label="Выйти из шахмат" title="Выйти (Esc)">✕</button>

        <div class="chess-top-row">
          <div class="chess-player-pill is-rival">
            <span class="chess-who">😈 Ёлкин · Чёрные</span>
            <span class="chess-captured" data-chess="rival-cap"></span>
          </div>
          <div class="chess-diff-group" role="group" aria-label="Уровень Ёлкина">
            <button type="button" class="chess-diff-btn" data-chess-diff="easy">Лёгкий</button>
            <button type="button" class="chess-diff-btn active" data-chess-diff="medium">Средний</button>
            <button type="button" class="chess-diff-btn" data-chess-diff="hard">Сложный</button>
          </div>
        </div>

        <div class="chess-status-pill" data-chess="status">Твой ход — выбери белую фигуру</div>

        <div class="chess-board-shell">
          <div class="chess-board" data-chess="board" role="grid" aria-label="Шахматная доска 8 на 8"></div>
          <div class="chess-promo-overlay alpine-hidden" data-chess="promo">
            <div class="chess-promo-box">
              <span class="chess-promo-title">Выбери фигуру:</span>
              <div class="chess-promo-choices">
                ${(['q', 'r', 'b', 'n'] as PieceSymbol[])
                  .map(
                    (p) =>
                      `<button type="button" class="chess-promo-btn" data-promo="${p}" aria-label="Превратить в ${p}">${renderPieceSvg(p, 'w')}</button>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>

        <div class="chess-bottom-row">
          <div class="chess-player-pill is-rudolf">
            <span class="chess-who">🦌 Рудольф · Белые</span>
            <span class="chess-captured" data-chess="rudolf-cap"></span>
          </div>
        </div>

        <div class="chess-actions">
          <button type="button" class="toy-btn toy-btn-gold chess-btn-sm" data-chess="undo">↶ Назад</button>
          <button type="button" class="toy-btn toy-btn-blue chess-btn-sm" data-chess="reset">↻ Новая</button>
          <button type="button" class="toy-btn toy-btn-green chess-btn-exit" data-chess="close">🚪 Выйти</button>
        </div>
      </section>
    `;

    this.root.appendChild(this.backdropEl);
    this.boardEl = this.backdropEl.querySelector<HTMLElement>('[data-chess="board"]')!;
    this.statusEl = this.backdropEl.querySelector<HTMLElement>('[data-chess="status"]')!;
    this.rudolfCapEl = this.backdropEl.querySelector<HTMLElement>('[data-chess="rudolf-cap"]')!;
    this.rivalCapEl = this.backdropEl.querySelector<HTMLElement>('[data-chess="rival-cap"]')!;
    this.undoBtnEl = this.backdropEl.querySelector<HTMLButtonElement>('[data-chess="undo"]')!;
    this.promoEl = this.backdropEl.querySelector<HTMLElement>('[data-chess="promo"]')!;
    this.diffBtns = Array.from(this.backdropEl.querySelectorAll<HTMLButtonElement>('[data-chess-diff]'));

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl) this.close();
    });
    this.backdropEl.querySelectorAll('[data-chess="close"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onUiClick?.();
        this.close();
      });
    });
    this.backdropEl.querySelector('[data-chess="reset"]')!.addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.cancelAi();
      this.selectedSquare = null;
      this.legalTargets.clear();
      this.pendingPromotion = null;
      this.session.reset();
      this.render();
    });
    this.undoBtnEl.addEventListener('click', () => {
      this.callbacks.onUiClick?.();
      this.cancelAi();
      this.selectedSquare = null;
      this.legalTargets.clear();
      this.pendingPromotion = null;
      this.session.undoTurn();
      this.render();
    });
    this.diffBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = (btn.dataset.chessDiff as ChessDifficulty) || 'medium';
        this.callbacks.onUiClick?.();
        this.session.setDifficulty(diff);
        this.diffBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.promoEl.querySelectorAll<HTMLButtonElement>('[data-promo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.pendingPromotion) return;
        const promo = (btn.dataset.promo as PieceSymbol) || 'q';
        const { from, to } = this.pendingPromotion;
        this.pendingPromotion = null;
        this.commitPlayerMove(from, to, promo);
      });
    });

    this.boardEl.addEventListener('click', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-sq]');
      if (!target) return;
      const sq = target.dataset.sq as Square | undefined;
      if (sq) this.handleSquareClick(sq);
    });
  }

  public isOpen(): boolean {
    return this.open;
  }

  public show(): void {
    if (this.open) return;
    this.open = true;
    this.backdropEl.classList.remove('alpine-hidden');
    this.render();
    // If the player closed while it was AI's turn, resume AI gently
    const snap = this.session.getSnapshot();
    if (snap.turn === 'b' && (snap.status === 'playing' || snap.status === 'check')) {
      this.scheduleAiTurn();
    }
  }

  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.cancelAi();
    this.pendingPromotion = null;
    this.backdropEl.classList.add('alpine-hidden');
    this.callbacks.onClose();
  }

  public dispose(): void {
    this.cancelAi();
    this.backdropEl.remove();
  }

  private cancelAi(): void {
    if (this.aiTimer !== null) {
      window.clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
    this.aiThinking = false;
  }

  private handleSquareClick(sq: Square): void {
    if (!this.open || this.aiThinking || this.pendingPromotion) return;
    const snap = this.session.getSnapshot();
    if (snap.turn !== 'w' || (snap.status !== 'playing' && snap.status !== 'check')) return;

    // 1. Clicking a legal target square executes the move
    if (this.selectedSquare && this.legalTargets.has(sq)) {
      if (this.session.needsPromotion(this.selectedSquare, sq)) {
        this.pendingPromotion = { from: this.selectedSquare, to: sq };
        this.render();
        return;
      }
      this.commitPlayerMove(this.selectedSquare, sq);
      return;
    }

    // 2. Clicking own white piece selects it and highlights legal moves
    const cell = this.findCell(snap, sq);
    if (cell?.piece && cell.piece.color === 'w') {
      if (this.selectedSquare === sq) {
        this.selectedSquare = null;
        this.legalTargets.clear();
      } else {
        this.selectedSquare = sq;
        this.legalTargets.clear();
        for (const m of this.session.getLegalTargets(sq)) {
          this.legalTargets.set(m.to, Boolean(m.captured));
        }
        this.callbacks.onUiClick?.();
      }
      this.render();
      return;
    }

    // 3. Clicking empty / non-target clears selection
    if (this.selectedSquare) {
      this.selectedSquare = null;
      this.legalTargets.clear();
      this.render();
    }
  }

  private commitPlayerMove(from: Square, to: Square, promotion: PieceSymbol = 'q'): void {
    const move = this.session.playPlayerMove(from, to, promotion);
    this.selectedSquare = null;
    this.legalTargets.clear();
    if (!move) {
      this.render();
      return;
    }
    const snap = this.session.getSnapshot();
    if (snap.status === 'rudolf_win') {
      this.callbacks.onWinSound?.();
    } else {
      this.callbacks.onMoveSound?.(Boolean(move.captured), snap.inCheck);
    }
    this.render();
    if (snap.status === 'playing' || snap.status === 'check') {
      this.scheduleAiTurn();
    }
  }

  private scheduleAiTurn(): void {
    this.cancelAi();
    this.aiThinking = true;
    this.render();
    this.aiTimer = window.setTimeout(() => {
      this.aiTimer = null;
      if (!this.open) {
        this.aiThinking = false;
        return;
      }
      const move = this.session.playAiMove();
      this.aiThinking = false;
      const snap = this.session.getSnapshot();
      if (move) {
        this.callbacks.onMoveSound?.(Boolean(move.captured), snap.inCheck);
      }
      this.render();
    }, 340);
  }

  private findCell(snap: ChessSnapshot, sq: Square) {
    for (const row of snap.board) {
      for (const c of row) {
        if (c.square === sq) return c;
      }
    }
    return null;
  }

  private render(): void {
    const snap = this.session.getSnapshot();
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

    this.statusEl.textContent = STATUS_LABELS[snap.status](snap.turn, this.aiThinking);
    this.statusEl.className = `chess-status-pill ${
      snap.status === 'rudolf_win'
        ? 'is-win'
        : snap.status === 'rival_win'
          ? 'is-loss'
          : snap.inCheck
            ? 'is-check'
            : ''
    }`;

    this.rudolfCapEl.textContent = snap.capturedByRudolf.map((p) => MINI_SYMBOL[p]).join('');
    this.rivalCapEl.textContent = snap.capturedByRival.map((p) => MINI_SYMBOL[p]).join('');
    this.undoBtnEl.disabled = !snap.canUndo || this.aiThinking;
    this.promoEl.classList.toggle('alpine-hidden', !this.pendingPromotion);

    const cellsHtml: string[] = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = snap.board[r]![c]!;
        const isLight = (r + c) % 2 === 0;
        const isSelected = this.selectedSquare === cell.square;
        const isTarget = this.legalTargets.has(cell.square);
        const isCaptureTarget = this.legalTargets.get(cell.square) === true;
        const isLast =
          snap.lastMove !== null &&
          (snap.lastMove.from === cell.square || snap.lastMove.to === cell.square);
        const isCheck = snap.checkedKingSquare === cell.square;

        const cls = [
          'chess-sq',
          isLight ? 'is-light' : 'is-dark',
          isSelected ? 'is-selected' : '',
          isLast ? 'is-last' : '',
          isCheck ? 'is-check' : '',
          isTarget ? (isCaptureTarget ? 'is-capture-target' : 'is-move-target') : '',
        ]
          .filter(Boolean)
          .join(' ');

        const rankLabel = c === 0 ? `<span class="chess-coord-rank">${8 - r}</span>` : '';
        const fileLabel = r === 7 ? `<span class="chess-coord-file">${files[c]}</span>` : '';
        const pieceHtml = cell.piece ? renderPieceSvg(cell.piece.type, cell.piece.color) : '';
        const dotHtml = isTarget && !isCaptureTarget ? '<span class="chess-move-dot" aria-hidden="true"></span>' : '';

        cellsHtml.push(
          `<button type="button" class="${cls}" data-sq="${cell.square}" role="gridcell" aria-label="${cell.square}">${rankLabel}${fileLabel}${pieceHtml}${dotHtml}</button>`,
        );
      }
    }
    this.boardEl.innerHTML = cellsHtml.join('');
  }
}
