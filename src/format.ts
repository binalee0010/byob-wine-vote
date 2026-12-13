import type { ByobResult, Candidate } from './api';

export function wineNumber({ number, name }: Candidate) {
  if (name === '와인 ' + number || name === '와인 ' + String(number).padStart(2, '0')) return '';
  return (/^와인\s*\d+$/.test(name) ? '투표 번호 ' : '와인 ') + number;
}
export function wineControlName(wine: Candidate, candidates: Candidate[]) {
  const label = wineNumber(wine);
  return label && (/^와인\s*\d+$/.test(wine.name) || candidates.some(other => other.id !== wine.id && other.name === wine.name))
    ? label + ', ' + wine.name : wine.name;
}
export function rankLabel(rank: number, ranks: number[]) { return (ranks.filter(value => value === rank).length > 1 ? '공동 ' : '') + rank + '위'; }
export function hasScores(rows: ByobResult[]) { return rows.some(row => ('points' in row ? row.points : row.votes) !== 0); }
export function resultsCsv(rows: ByobResult[]) {
  if (!rows.length) return '';
  const scored = hasScores(rows);
  const header = '순위,와인 번호,와인 이름,' + ('votes' in rows[0] ? '득표수' : '총점');
  return [header, ...rows.map(row => {
    // Keep user-entered names as text when pasted into a spreadsheet.
    const name = (/^\s*[=+@-]/.test(row.name) ? "'" : '') + row.name.replaceAll('"', '""');
    return [scored ? row.rank : '–', row.number, `"${name}"`, 'votes' in row ? row.votes : row.points].join(',');
  })].join('\r\n');
}
export function positiveInteger(value: string) { return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0; }
export function submissionStatusText(submitted: boolean) { return submitted ? '제출 완료' : '미제출'; }
export function questionHeading(question: string, eventTitle: string | undefined, fallback: string) { return question === eventTitle ? fallback : question; }
export const votingMethodInfo = {
  winner: { label: '1개만 선택' },
  full: { label: '전체 순위 설정' },
  custom: { label: 'N개 선택' },
} as const;
