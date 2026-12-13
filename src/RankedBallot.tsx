import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { Candidate } from './api';
import { wineControlName, wineNumber } from './format';
import CandidatePhoto, { candidatePhotoClass } from './CandidatePhoto';

type Props = {
  candidates: Candidate[];
  ranking: string[];
  submitted: boolean | undefined;
  disabled: boolean;
  compact?: boolean;
  rankPoints?: number[];
  onMove: (candidateId: string, index: number) => void;
  onDragMove?: (candidateId: string, index: number) => void;
  onPhoto: (candidate: Candidate) => void;
};
type Drag = {
  pointerId: number;
  candidate: Candidate;
  capture: HTMLElement;
  row: HTMLLIElement;
  ghost: HTMLDivElement | null;
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  frame: number;
  lastFrame: number | null;
};

export function dragGhostTransform(x: number, y: number, offsetX: number, offsetY: number) {
  return `translate3d(${x - offsetX}px, ${y - offsetY}px, 0)`;
}

export function dragPreviewOffset(index: number, source: number, target: number, rows: Pick<HTMLElement, 'offsetTop' | 'offsetHeight'>[]) {
  if (!rows[source] || !rows[target] || source === target) return 0;
  const start = rows[source], end = rows[target];
  if (index === source) return end.offsetTop - start.offsetTop + (source < target ? end.offsetHeight - start.offsetHeight : 0);
  const gap = rows[1].offsetTop - rows[0].offsetTop - rows[0].offsetHeight;
  if (source < index && index <= target) return -start.offsetHeight - gap;
  if (target <= index && index < source) return start.offsetHeight + gap;
  return 0;
}

export function dragScrollDelta(bounds: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, x: number, y: number, viewportHeight: number, elapsed: number) {
  if (x < bounds.left || x > bounds.right) return 0;
  const step = Math.min(32, Math.max(0, elapsed)) * .3;
  // Leave the pointer inside the list after the browser rounds the scroll position.
  if (y < 54) return Math.max(-step, Math.min(0, bounds.top + 1 - y));
  if (y > viewportHeight - 54) return Math.min(step, Math.max(0, bounds.bottom - y - 1));
  return 0;
}

// A sticky submit bar covers the bottom of the screen, so the list scrolls as the pointer nears the bar, not the edge hidden under it.
export function dragFloor(list: Element | null, viewportHeight: number) {
  const bar = list?.closest('form')?.querySelector('.form-footer');
  return bar && getComputedStyle(bar).position === 'sticky' ? Math.min(viewportHeight, bar.getBoundingClientRect().top) : viewportHeight;
}

export default function RankedBallot({ candidates, ranking, submitted, disabled, compact = false, rankPoints, onMove, onDragMove, onPhoto }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<Drag | null>(null);
  const focusAfterMove = useRef<HTMLButtonElement | null>(null);
  const suppressClick = useRef(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState(-1);
  const [announcement, setAnnouncement] = useState('');
  const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
  const ordered = compact ? ranking.filter(Boolean) : ranking;
  const hasPhotos = !compact && ordered.some(id => byId.get(id)?.photoUrl);

  useLayoutEffect(() => {
    const button = focusAfterMove.current;
    focusAfterMove.current = null;
    if (!button) return;
    const next = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)') : button;
    if (!next) return;
    next.focus({ preventScroll: true });
    const bounds = next.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > dragFloor(list.current, window.innerHeight)) {
      next.scrollIntoView({ block: 'nearest' });
      const covered = next.getBoundingClientRect().bottom - dragFloor(list.current, window.innerHeight);
      if (covered > 0) window.scrollBy(0, Math.ceil(covered));
    }
  }, [ranking]);

  const releaseDrag = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    cancelAnimationFrame(active.frame);
    active.ghost?.remove();
    if (active.capture.hasPointerCapture(active.pointerId)) active.capture.releasePointerCapture(active.pointerId);
    return active;
  }, []);
  const cancelDrag = useCallback(() => {
    const active = releaseDrag();
    if (active?.ghost) {
      suppressClick.current = true;
      setDraggedId(null);
      setDropIndex(-1);
    }
    return active;
  }, [releaseDrag]);
  useLayoutEffect(() => {
    window.addEventListener('blur', cancelDrag);
    return () => { window.removeEventListener('blur', cancelDrag); releaseDrag(); };
  }, [cancelDrag, releaseDrag]);
  useLayoutEffect(() => { if (disabled) cancelDrag(); }, [disabled, cancelDrag]);
  useLayoutEffect(() => { if (compact) cancelDrag(); }, [compact, ranking, cancelDrag]);

  function move(candidate: Candidate, index: number, dragged = false) {
    if (dragged && onDragMove) onDragMove(candidate.id, index);
    else onMove(candidate.id, index);
    setAnnouncement(`${wineControlName(candidate, candidates)}, ${index + 1}위 ${(rankPoints?.[index] ?? ranking.length - index).toLocaleString('ko-KR')}점`);
  }

  function moveWithButton(event: MouseEvent<HTMLButtonElement>, candidate: Candidate, index: number) {
    if (drag.current) return;
    if (document.activeElement === event.currentTarget) focusAfterMove.current = event.currentTarget;
    move(candidate, index);
  }

  function indexAt(x: number, y: number) {
    const node = list.current;
    if (!node) return -1;
    const bounds = node.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom || y >= dragFloor(node, window.innerHeight)) return -1;
    // Layout offsets stay fixed while the rows animate into their preview slots.
    return Array.from(node.children).findIndex(child => {
      const row = child as HTMLLIElement;
      return y - bounds.top <= row.offsetTop + row.offsetHeight;
    });
  }

  function trackDrag(now: number) {
    const active = drag.current;
    const bounds = list.current?.getBoundingClientRect();
    if (!active || !bounds) return;
    active.frame = 0;
    const elapsed = active.lastFrame === null ? 16 : now - active.lastFrame;
    const delta = dragScrollDelta(bounds, active.x, active.y, dragFloor(list.current, window.innerHeight), elapsed);
    const before = window.scrollY;
    if (delta) window.scrollBy(0, delta);
    setDropIndex(indexAt(active.x, active.y));
    if (window.scrollY !== before) {
      active.lastFrame = now;
      active.frame = requestAnimationFrame(trackDrag);
    } else {
      active.lastFrame = null;
    }
  }

  function startDrag(event: PointerEvent<HTMLLIElement>, candidate: Candidate) {
    if (drag.current) return;
    suppressClick.current = false;
    if (disabled || ordered.length < 2 || event.button !== 0 || !event.isPrimary) return;
    const capture = event.target as HTMLElement;
    const onGrip = capture.closest('.rank-grip');
    if (capture.closest('.rank-actions') || (event.pointerType !== 'mouse' && !onGrip)) return;
    const row = event.currentTarget;
    const { left, top } = row.getBoundingClientRect();
    const { clientX: x, clientY: y, pointerId } = event;
    // Capturing the original target also preserves an ordinary click on a wine photo.
    capture.setPointerCapture(pointerId);
    const active: Drag = { pointerId, candidate, capture, row, ghost: null, offsetX: x - left, offsetY: y - top, startX: x, startY: y, x, y, frame: 0, lastFrame: null };
    drag.current = active;
    if (event.pointerType !== 'mouse') liftDrag(active);
  }

  function liftDrag(active: Drag) {
    const { width, height } = active.row.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.className = active.row.className + ' rank-ghost' + (compact ? ' custom-rank-summary-row' : '');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    // Copy the row once so the preview can follow the pointer without rendering the ballot on every move.
    for (const child of active.row.children) ghost.appendChild(child.cloneNode(true));
    ghost.style.width = width + 'px';
    ghost.style.height = height + 'px';
    ghost.style.transform = dragGhostTransform(active.x, active.y, active.offsetX, active.offsetY);
    document.body.appendChild(ghost);
    active.ghost = ghost;
    setDraggedId(active.candidate.id);
  }

  function updateDrag(event: PointerEvent<HTMLLIElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    active.x = event.clientX;
    active.y = event.clientY;
    if (!active.ghost) {
      if (Math.hypot(active.x - active.startX, active.y - active.startY) < 5) return;
      liftDrag(active);
    } else {
      active.ghost.style.transform = dragGhostTransform(active.x, active.y, active.offsetX, active.offsetY);
    }
    if (!active.frame) active.frame = requestAnimationFrame(trackDrag);
  }

  function endDrag(event: PointerEvent<HTMLLIElement>, commit = false) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    cancelDrag();
    if (!active.ghost || !commit || disabled) return;
    const target = indexAt(event.clientX, event.clientY);
    if (target !== -1 && target !== ordered.indexOf(active.candidate.id)) move(active.candidate, compact ? ranking.indexOf(ordered[target]) : target, true);
  }

  const sourceIndex = draggedId ? ordered.indexOf(draggedId) : -1;
  const rowOffsets = draggedId && list.current ? Array.from(list.current.children, row => ({ offsetTop: (row as HTMLElement).offsetTop, offsetHeight: (row as HTMLElement).offsetHeight })) : [];
  const rows = <ol className={'rank-list' + (compact ? ' custom-rank-summary' : '') + (draggedId ? ' rank-preview' : '')} ref={list} role="list" aria-label={compact ? '선택한 순위' : undefined} onClickCapture={event => {
      if (suppressClick.current && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
      {ordered.map((id, index) => {
        const candidate = byId.get(id)!;
        const place = compact ? ranking.indexOf(id) : index;
        const number = wineNumber(candidate);
        const actionLabel = wineControlName(candidate, candidates) + (compact ? ` ${place + 1}위에서` : '');
        const movable = !disabled && ordered.length > 1;
        const shift = dragPreviewOffset(index, sourceIndex, dropIndex, rowOffsets);
        const shiftStyle = shift ? { transform: `translateY(${shift}px)` } : undefined;
        return <li className={'rank-row' + (compact ? '' : candidatePhotoClass(candidate, hasPhotos)) + (movable ? ' rank-movable' : '') + (index === sourceIndex ? ' rank-placeholder' : '')}
          style={shiftStyle} key={id} onPointerDown={e => startDrag(e, candidate)} onPointerMove={updateDrag}
          onPointerUp={e => endDrag(e, true)} onPointerCancel={e => endDrag(e)} onLostPointerCapture={e => endDrag(e)}>
          <div className={movable ? 'rank-grip can-drag' : 'rank-grip'}>
            {ordered.length > 1 && <span className="rank-grip-dots" aria-hidden="true">⠿</span>}
            <div><strong>{place + 1}위</strong><small>{(rankPoints?.[place] ?? ranking.length - place).toLocaleString('ko-KR')}점</small></div>
          </div>
          {!compact && <CandidatePhoto candidate={candidate} onPhoto={onPhoto} compact draggable={false} />}
          <div className="rank-wine">{number && <small>{number}</small>}<strong>{candidate.name}</strong></div>
          {ranking.length > 1 && <div className="rank-actions">
            <button type="button" aria-label={actionLabel + ' 위로 이동'} disabled={disabled || place === 0} onClick={e => moveWithButton(e, candidate, place - 1)}>↑</button>
            <button type="button" aria-label={actionLabel + ' 아래로 이동'} disabled={disabled || place === ranking.length - 1} onClick={e => moveWithButton(e, candidate, place + 1)}>↓</button>
          </div>}
        </li>;
      })}
    </ol>;
  if (compact) return <><p className="rank-announcement" role="status">{announcement}</p>{rows}</>;
  return <fieldset className="ranked-ballot">
    <legend>{ranking.length > 1 ? '왼쪽 순위를 끌거나 화살표로 옮기세요.' : ranking.length === 1 ? '이 와인이 1위로 제출됩니다.' : '등록된 와인이 없습니다.'}</legend>
    {submitted === false && <p className="rank-draft">{ranking.length > 1 ? '미제출 · 화면에 보이는 순서로 제출됩니다.' : '미제출'}</p>}
    <p className="rank-announcement" role="status">{announcement}</p>
    {rows}
  </fieldset>;
}
