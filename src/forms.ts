import { useEffect, useRef, useState } from 'react';
import type { Activity, AdminSettingsPatch, AdminState, BallotReceipt, BallotSubmission, CandidateOrder, VotingMethod } from './api';
import { positiveInteger } from './format';

export function candidateNameValue(input: string, saved: string) { return input === saved ? saved : input.normalize('NFKC').trim(); }
export function syncedDraft(draft: string, previous: string, next: string) {
  const name = candidateNameValue(draft, previous);
  return name === previous || name === next ? next : draft;
}
export function useServerDraft(serverValue: string) {
  const [draft, setDraft] = useState(serverValue);
  const previous = useRef(serverValue);
  useEffect(() => {
    const before = previous.current;
    previous.current = serverValue;
    setDraft(current => syncedDraft(current, before, serverValue));
  }, [serverValue]);
  return [draft, setDraft] as const;
}
// The browser asks before leaving with unsaved settings.
export function protectUnsaved(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ''; }
// Deleting the poll, logging out or an ended session leaves on purpose, so the guard is dropped before going.
export function leave(url: string) { window.removeEventListener('beforeunload', protectUnsaved); location.replace(url); }
export function passwordChangeError(current: string, next: string, confirmation: string) {
  if (!current) return '현재 비밀번호를 입력해 주세요.';
  if (!next) return '새 비밀번호를 입력해 주세요.';
  if (next !== confirmation) return '새 비밀번호와 확인 입력이 일치하지 않습니다.';
  return '';
}

export function moveCandidateRank(ranking: string[], candidateId: string, index: number) {
  const previous = ranking.indexOf(candidateId);
  if (previous < 0 || index < 0 || index >= ranking.length || previous === index) return ranking;
  const next = [...ranking];
  next.splice(previous, 1);
  next.splice(index, 0, candidateId);
  return next;
}

export function moveSelectedCandidateRank(ranking: string[], candidateId: string, index: number) {
  const previous = ranking.indexOf(candidateId);
  if (previous < 0 || !Number.isInteger(index) || !ranking[index] || previous === index) return ranking;
  const selected = ranking.filter(Boolean);
  const reordered = moveCandidateRank(selected, candidateId, selected.indexOf(ranking[index]));
  let place = 0;
  return ranking.map(id => id ? reordered[place++] : id);
}

export function isCompleteRanking(ranking: string[], candidates: { id: string }[], count = candidates.length) {
  return count > 0 && ranking.length === count && new Set(ranking).size === count
    && ranking.every(id => candidates.some(candidate => candidate.id === id));
}

export function sameRanking(selection: string[], saved?: string[] | null) {
  return Array.isArray(saved) && selection.length === saved.length && selection.every((id, index) => id === saved[index]);
}

type PutAttempt = {
  ranking: string[]; submission?: BallotSubmission; acknowledged: boolean; ballotVersion?: string; pollAtSend?: string; observedVersions: string[];
};
// shortcut: keep 32 recent observations per PUT until version-only Workers are retired.
const observationLimit = 32;
type PendingBallot = {
  submittedRanking: string[] | null; submittedBallotVersion?: string; observedBallotVersion?: string;
  attempts?: PutAttempt[]; sentRanking?: string[]; unresolvedRankings?: string[][]; observedVersions?: string[];
};
export function draftMatchesBallot(draft: PendingBallot, saved?: string[], ballotVersion?: string, receipt?: BallotReceipt) {
  if (!saved) return draft.submittedRanking === null;
  if (draft.attempts) {
    for (const put of draft.attempts) {
      if (ballotVersion && put.observedVersions.includes(ballotVersion)) return true;
      if (put.acknowledged) continue;
      if (put.submission && receipt?.sessionSubmission !== undefined) {
        if (put.submission.id === receipt.sessionSubmission?.id && put.submission.id === receipt.appliedSubmissionId) return true;
      } else if (sameRanking(saved, put.ranking)) return true;
    }
  } else {
    const unresolved = draft.unresolvedRankings ?? [draft.sentRanking];
    if (Array.isArray(unresolved) && unresolved.some(sent => sameRanking(saved, sent))) return true;
    if (ballotVersion && draft.observedVersions?.includes(ballotVersion)) return true;
  }
  const versions = [draft.observedBallotVersion, draft.submittedBallotVersion].filter(Boolean);
  return versions.length && ballotVersion ? versions.includes(ballotVersion) : sameRanking(saved, draft.submittedRanking);
}

export type BallotDraft = PendingBallot & { key?: string; ranking: string[] };
type BallotPoll = BallotReceipt & { detailVersion?: string; submitted?: boolean };
export type BallotState = {
  key: string; sequence: number; submissionSeq: number;
  bootstrap: BallotPoll & { sequence: number };
  confirmed: { sequence: number; ranking: string[] | null; ballotVersion?: string; conflict?: boolean };
  attempts: PutAttempt[];
  draft: BallotDraft | null;
  active: boolean;
};
export function initialBallot(key = ''): BallotState {
  return { key, sequence: 0, submissionSeq: 0, bootstrap: { sequence: 0 }, confirmed: { sequence: 0, ranking: null },
    attempts: [], draft: null, active: false };
}
export type BallotEvent =
  | ({ type: 'bootstrap'; key: string } & BallotPoll)
  | ({ type: 'detail' | 'superseded'; ranking?: string[]; restore?: BallotDraft | null } & BallotReceipt)
  | { type: 'edit' | 'send'; ranking: string[]; submission?: BallotSubmission }
  | ({ type: 'ack' } & BallotReceipt)
  | { type: 'reject' | 'lost' };

// Freeze the evidence at the edit. Later polls can inform the next edit, never this one.
function withDraft(state: BallotState, ranking: string[], active: boolean, sentRanking?: string[]): BallotState {
  const { key, confirmed, bootstrap, attempts } = state;
  const observedBallotVersion = bootstrap.sequence > confirmed.sequence ? bootstrap.ballotVersion : undefined;
  const draft = { key, ranking, submittedRanking: confirmed.ranking, submittedBallotVersion: confirmed.ballotVersion,
    observedBallotVersion, attempts: attempts.length ? attempts : undefined, sentRanking };
  return { ...state, draft, active };
}

export function updateBallot(state: BallotState, event: BallotEvent): BallotState {
  const { attempts, confirmed, bootstrap, draft } = state;
  const sequence = state.sequence + 1;
  switch (event.type) {
    case 'bootstrap': {
      const { key, ballotVersion, detailVersion, submitted } = event;
      const current = key === state.key ? state : initialBallot(key);
      return { ...current, sequence, submissionSeq: Math.max(current.submissionSeq, event.sessionSubmission?.seq ?? 0),
        bootstrap: { sequence, ballotVersion, detailVersion, submitted },
        attempts: current.attempts.map(put => put.acknowledged || !ballotVersion || put.observedVersions.at(-1) === ballotVersion
          ? put : { ...put, observedVersions: [...put.observedVersions.filter(v => v !== ballotVersion), ballotVersion].slice(-observationLimit) }) };
    }
    case 'superseded':
    case 'detail': {
      const { ranking, ballotVersion, restore, sessionSubmission } = event;
      let candidate = restore === undefined ? draft : restore;
      if (candidate?.key !== undefined && candidate.key !== state.key) candidate = null;
      const previous = restore === undefined ? attempts : candidate?.attempts ?? [];
      // An absent field means a legacy read. Explicit null means no write by this session yet.
      const pending = sessionSubmission === undefined || event.type === 'superseded' ? [] : previous.filter(put => {
        if (put.acknowledged || !put.submission) return false;
        return !sessionSubmission || (put.submission.id !== sessionSubmission.id && put.submission.seq >= sessionSubmission.seq);
      });
      const submissionSeq = Math.max(state.submissionSeq, sessionSubmission?.seq ?? 0, previous.at(-1)?.submission?.seq ?? 0);
      const next = { ...state, sequence, submissionSeq, confirmed: { sequence, ranking: ranking ?? null, ballotVersion },
        attempts: pending, draft: null, active: false };
      if (!candidate) return next;
      // Even a selection equal to this snapshot could be displaced by an outstanding write.
      if (pending.length) return withDraft(next, candidate.ranking, false);
      if (sameRanking(candidate.ranking, ranking)) return next;
      const active = event.type === 'superseded' || (restore === undefined && state.active);
      return active || draftMatchesBallot(candidate, ranking, ballotVersion, event) ? withDraft(next, candidate.ranking, true) : next;
    }
    case 'edit': {
      const observed = bootstrap.sequence > confirmed.sequence;
      const pending = attempts.some(put => !put.acknowledged) || (observed
        ? bootstrap.ballotVersion !== confirmed.ballotVersion || (!!bootstrap.submitted && !confirmed.ranking)
        : attempts.length > 0);
      if (!pending && sameRanking(event.ranking, confirmed.ranking)) return { ...state, draft: null, active: false };
      return withDraft(state, event.ranking, !pending, draft?.sentRanking);
    }
    case 'send': {
      const put = { ranking: event.ranking, ...(event.submission && { submission: event.submission }),
        acknowledged: false, pollAtSend: bootstrap.ballotVersion, observedVersions: [] };
      const submissionSeq = Math.max(state.submissionSeq, event.submission?.seq ?? 0);
      return withDraft({ ...state, submissionSeq, attempts: [...attempts, put] }, event.ranking, false, event.ranking);
    }
    case 'ack': {
      const sent = attempts.at(-1);
      if (!sent || sent.acknowledged) return state;
      const { pollAtSend, ...attempt } = sent;
      const ack = { ...attempt, acknowledged: true, ballotVersion: event.ballotVersion };
      // Seeing this exact write settles earlier observations, even if its reply was delayed.
      const matched = event.ballotVersion ? sent.observedVersions.lastIndexOf(event.ballotVersion) : -1;
      const conflict = sent.observedVersions.some((version, index) => index > matched
        && version !== confirmed.ballotVersion && version !== pollAtSend
        && !attempts.some(put => put.acknowledged && put.observedVersions.includes(version)));
      const pending = attempts.slice(0, -1).filter(put => !put.acknowledged &&
        (!event.sessionSubmission || !put.submission || put.submission.seq > event.sessionSubmission.seq));
      const next = { ...state, attempts: [...pending, ack], active: false, draft: null,
        confirmed: { sequence: state.sequence, ranking: sent.ranking, ballotVersion: event.ballotVersion, conflict } };
      return draft && !sameRanking(draft.ranking, sent.ranking) ? withDraft(next, draft.ranking, false) : next;
    }
    case 'lost':
    case 'reject': {
      const sent = attempts.at(-1);
      if (!sent || sent.acknowledged) return state;
      const remaining = attempts.slice(0, -1);
      // An earlier unresolved send of the same ranking already covers every poll during this retry.
      if (event.type === 'lost' && !remaining.some(put => !put.acknowledged && put.submission?.id === sent.submission?.id
        && sameRanking(put.ranking, sent.ranking))) return state;
      const unresolved = remaining.some(put => !put.acknowledged);
      const conflict = bootstrap.sequence > confirmed.sequence ? bootstrap.ballotVersion !== confirmed.ballotVersion : confirmed.conflict;
      if (draft && !unresolved && !conflict && sameRanking(draft.ranking, confirmed.ranking))
        return { ...state, attempts: remaining, active: false, draft: null };
      // A rejection removes evidence. It does not move the edit past an intervening poll.
      return { ...state, attempts: remaining, active: !!draft && !unresolved,
        draft: draft && { ...draft, attempts: draft.attempts?.slice(0, -1), sentRanking: unresolved ? draft.sentRanking : undefined } };
    }
  }
}

export function selectCustomRank(ranking: string[], candidateId: string, place: number | null, count: number) {
  if (place !== null && (place < 0 || place >= count || !Number.isInteger(place))) return ranking;
  const previous = ranking.indexOf(candidateId);
  const next = Array.from({ length: count }, (_, index) => ranking[index] === candidateId ? '' : ranking[index] ?? '');
  if (place !== null) {
    if (previous >= 0 && previous < count) next[previous] = next[place];
    next[place] = candidateId;
  }
  return next;
}

export function candidateNameChanges(candidates: { id: string; name: string }[], fields: FormData) {
  return candidates.flatMap(candidate => {
    const input = fields.get(candidate.id);
    if (typeof input !== 'string') return [];
    const name = candidateNameValue(input, candidate.name);
    return name === candidate.name ? [] : [{ id: candidate.id, name }];
  });
}

type SettingsState = Pick<AdminState, 'event' | 'activities'>;
export const maxRankCount = 100;
export const maxRankPoint = 1_000_000;
export function customRankCount(value: string) { return positiveInteger(value) && Number(value) <= maxRankCount ? Number(value) : 0; }

export function progressFieldKey(activity: Pick<Activity, 'id' | 'revision'>, field: 'title' | 'resultVisibility' | 'votingMethod' | 'candidateOrder' | 'rankCount' | `rankPoint:${number}`) {
  return `${activity.id}:${activity.revision}:${field}`;
}

export function progressServerFields(state: SettingsState) {
  const fields: Record<string, string> = {
    'event:title': state.event.title,
    'event:memo': state.event.memo ?? '',
  };
  for (const activity of state.activities) {
    fields[progressFieldKey(activity, 'title')] = activity.title;
    fields[progressFieldKey(activity, 'resultVisibility')] = activity.resultVisibility;
    if (activity.started) continue;
    const rankPoints = activity.rankPoints ?? [3, 1];
    fields[progressFieldKey(activity, 'votingMethod')] = activity.votingMethod ?? 'full';
    fields[progressFieldKey(activity, 'candidateOrder')] = activity.candidateOrder ?? 'registered';
    fields[progressFieldKey(activity, 'rankCount')] = String(rankPoints.length);
    for (let place = 0; place < maxRankCount; place++) fields[progressFieldKey(activity, `rankPoint:${place}`)] = rankPoints[place]?.toString() ?? '';
  }
  return fields;
}

export function keepProgressEdits(edits: Record<string, string>, server: Record<string, string>) {
  const entries = Object.entries(edits);
  const dirty = entries.filter(([key, value]) => server[key] !== undefined && value !== server[key]);
  return dirty.length === entries.length ? edits : Object.fromEntries(dirty);
}

export function progressDraftChanges(state: SettingsState, server: Record<string, string>, edits: Record<string, string>) {
  const changes = keepProgressEdits(edits, server);
  const activity = state.activities.find(row => row.id === 'byob' && !row.started);
  if (!activity) return changes;
  const methodKey = progressFieldKey(activity, 'votingMethod');
  const countKey = progressFieldKey(activity, 'rankCount');
  const custom = (changes[methodKey] ?? server[methodKey]) === 'custom';
  const count = custom ? customRankCount(changes[countKey] ?? server[countKey]) : 0;
  const pointKeys = new Set(Array.from({ length: count }, (_, place) => progressFieldKey(activity, `rankPoint:${place}`)));
  return Object.fromEntries(Object.entries(changes).filter(([key]) => {
    if (key === countKey) return custom;
    return !key.includes(':rankPoint:') || pointKeys.has(key);
  }));
}

export function progressSettingsUpdate(state: SettingsState, server: Record<string, string>, edits: Record<string, string>) {
  const normalized = { ...progressDraftChanges(state, server, edits) };
  for (const [key, value] of Object.entries(normalized)) {
    if (key.endsWith(':title')) {
      normalized[key] = value.normalize('NFKC').trim();
      if (!normalized[key]) throw new Error('제목을 입력해 주세요.');

    }
  }
  const changes = keepProgressEdits(normalized, server);
  const patch: AdminSettingsPatch = {};
  const event: NonNullable<AdminSettingsPatch['event']> = {};
  if (changes['event:title'] !== undefined) event.title = changes['event:title'];
  if (changes['event:memo'] !== undefined) event.memo = changes['event:memo'];
  if (Object.keys(event).length) patch.event = event;
  const activities = state.activities.flatMap<NonNullable<AdminSettingsPatch['activities']>[number]>(activity => {
    const title = changes[progressFieldKey(activity, 'title')];
    const resultVisibility = changes[progressFieldKey(activity, 'resultVisibility')];
    if (resultVisibility !== undefined && resultVisibility !== 'private' && resultVisibility !== 'participants' && resultVisibility !== 'public') throw new Error('결과 공개 설정을 확인해 주세요.');
    const methodKey = progressFieldKey(activity, 'votingMethod');
    const countKey = progressFieldKey(activity, 'rankCount');
    const votingMethod = changes[methodKey] as VotingMethod | undefined;
    const candidateOrder = changes[progressFieldKey(activity, 'candidateOrder')] as CandidateOrder | undefined;
    if (candidateOrder !== undefined && candidateOrder !== 'registered' && candidateOrder !== 'random') throw new Error('후보 표시 순서를 확인해 주세요.');
    let rankPoints: number[] | undefined;
    const customChanged = votingMethod === 'custom' || changes[countKey] !== undefined || Object.keys(changes).some(key => key.startsWith(`${activity.id}:${activity.revision}:rankPoint:`));
    if ((votingMethod ?? activity.votingMethod) === 'custom' && customChanged) {
      const count = customRankCount(changes[countKey] ?? server[countKey]);
      if (!count) throw new Error(`선택 개수는 1개부터 ${maxRankCount}개까지 입력해 주세요.`);
      changes[countKey] = String(count);
      rankPoints = Array.from({ length: count }, (_, place) => {
        const key = progressFieldKey(activity, `rankPoint:${place}`);
        const value = changes[key] ?? server[key];
        if (!/^\d+$/.test(value) || Number(value) > maxRankPoint) throw new Error(`${place + 1}위 배점을 0~1,000,000 사이의 정수로 입력해 주세요.`);
        changes[key] = String(Number(value));
        return Number(value);
      });
      if (!rankPoints.some(points => points > 0)) throw new Error('적어도 한 순위의 배점은 1점 이상이어야 합니다.');
    }
    if (title === undefined && votingMethod === undefined && candidateOrder === undefined && rankPoints === undefined && resultVisibility === undefined) return [];
    return [{
      id: activity.id, revision: activity.revision, title,
      votingMethod, ...(candidateOrder ? { candidateOrder } : {}), ...(rankPoints ? { rankPoints } : {}),
      ...(resultVisibility ? { resultVisibility, expectedStatus: activity.status, expectedResultVisibility: activity.resultVisibility } : {}),
    }];
  });
  if (activities.length) patch.activities = activities;
  return { patch, changes: keepProgressEdits(changes, server) };
}
