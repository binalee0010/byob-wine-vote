import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import { api, apiPath, ApiError, isParticipantChanged, participantChangedMessage, pollWhileVisible, saveActivityAnswer, statusText, type Activity, type BallotSubmission, type Bootstrap, type ByobResult, type Candidate, type Detail, type Id, type Participant, type Results, type VotingMethod } from './api';
import { hasScores, questionHeading, rankLabel, submissionStatusText, wineControlName, wineNumber } from './format';
import { initialBallot, isCompleteRanking, moveCandidateRank, moveSelectedCandidateRank, sameRanking, selectCustomRank, updateBallot, type BallotDraft, type BallotEvent, type BallotState } from './forms';
import RankedBallot from './RankedBallot';
import CandidatePhoto, { candidatePhotoClass } from './CandidatePhoto';
import { siteTitle } from './branding';
import { Notice, SiteHeader } from './SiteChrome';
export { Notice };
// Participants open /v/... on phones, so host and member screens load as a separate chunk; main.tsx awaits it before the first render.
let portal: { MemberPortal: typeof import('./MemberPortal').default; Admin: typeof import('./Admin').default } | null = null;
export async function loadPortal() {
    const [member, admin] = await Promise.all([import('./MemberPortal'), import('./Admin')]);
    portal = { MemberPortal: member.default, Admin: admin.default };
}
export function Status({ activity }: {
    activity: Activity;
}) { return <span className={'badge ' + activity.status}>{statusText[activity.status]}</span>; }
export function PhotoDialog({ photo, onClose }: {
    photo: Candidate | null;
    onClose: () => void;
}) {
    const titleId = useId();
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => { if (photo) {
        const previous = document.activeElement as HTMLElement | null;
        ref.current?.showModal();
        return () => { ref.current?.close(); previous?.focus(); };
    } }, [photo]);
    return <dialog ref={ref} className="photo-dialog" aria-labelledby={titleId} onCancel={onClose} onClick={e => { if (e.target === e.currentTarget)
        onClose(); }}><div className="row spread"><h2 id={titleId}>{photo?.name}</h2><button type="button" onClick={onClose} aria-label="와인 상세 닫기">닫기</button></div>{photo?.description && <p className="candidate-description">{photo.description}</p>}{photo?.photoUrl && <img src={photo.photoUrl} alt={photo.name + ' 확대 사진'}/>}</dialog>;
}
const missingVote = <div className="participant-shell ballot-shell"><SiteHeader title={siteTitle}/><main id="main-content"><section className="panel ballot-status">
    <h2>투표 주소가 없습니다</h2><Notice error>주소가 잘못되었거나 삭제된 투표입니다. 호스트에게 투표 주소를 다시 확인해 주세요.</Notice>
  </section></main></div>;
export default function App() {
    const [standalone, setStandalone] = useState(false);
    const useStandalone = useCallback(() => setStandalone(true), []);
    if (/^\/v\/[^/]+\/?$/.test(location.pathname)) return <ParticipantApp />;
    // The server answers any other address under /v/ with the app and a 404, so it is a vote that does not exist, not the host login.
    if (location.pathname.startsWith('/v/')) return missingVote;
    if (!portal) throw new Error('loadPortal() must finish before the member screens render');
    const { MemberPortal, Admin } = portal;
    if (standalone) return location.pathname.startsWith('/admin') ? <Admin /> : <ParticipantApp />;
    return <MemberPortal onStandalone={useStandalone}/>;
}
type EventView = {
    id: Id;
    results: boolean;
    revision: number;
    resultVisibility?: Activity['resultVisibility'];
};
type ViewChangeReason = 'reset' | 'private' | 'participant' | 'submissionRejected';
const resultHiddenNotice = '결과가 비공개로 전환되었습니다.';
const sessionChangedNotice = '참여 정보가 바뀌었습니다. 현재 이름과 투표 내용을 확인해 주세요.';
const submissionRejectedNotice = '참여 정보가 바뀌었습니다. 투표가 저장되지 않았습니다. 현재 이름과 투표 내용을 확인해 주세요.';
export function viewChangeReason(activity: Activity | undefined, view: EventView): ViewChangeReason | null {
    if (activity?.id !== view.id || activity.revision !== view.revision)
        return 'reset';
    if (view.results && (!activity.published || (view.resultVisibility !== undefined && activity.resultVisibility !== view.resultVisibility)))
        return 'private';
    return null;
}
export function isCurrentView(activity: Activity | undefined, view: EventView) { return viewChangeReason(activity, view) === null; }
function ballotDraftKey(activity: Pick<Activity, 'id' | 'revision'>, participantId: string, draftSessionKey?: string) {
    const identity = /^[a-f0-9]{64}$/.test(draftSessionKey ?? '') ? 'session:' + draftSessionKey : participantId;
    return 'byob-vote-draft:' + JSON.stringify([apiPath('/activities/' + activity.id), activity.revision, identity]);
}
function bootstrapDraftKey(data: Bootstrap | null) {
    const activity = data?.activities.find(row => row.id === 'byob');
    return activity && data?.participant ? ballotDraftKey(activity, data.participant.id, data.participant.draftSessionKey) : null;
}
// Tabs share the participant cookie. Release the lock before starting the request.
function nextSubmission(state: BallotState, ranking: string[]) {
    const last = state.attempts.at(-1);
    if (last?.submission && !last.acknowledged && sameRanking(last.ranking, ranking)) return last.submission;
    const counter = 'byob-ballot-sequence';
    const reserve = () => {
        // Use the same floor with and without storage so a blocked tab cannot jump ahead on recovery.
        let seq = Math.max(Date.now(), state.submissionSeq + 1);
        try {
            const previous = Number(window.localStorage.getItem(counter));
            if (Number.isSafeInteger(previous) && previous < Number.MAX_SAFE_INTEGER) seq = Math.max(seq, previous + 1);
            window.localStorage.setItem(counter, String(seq));
        } catch { /* The tab still has its own counter and the Worker's receipt. */ }
        return { id: crypto.randomUUID(), seq };
    };
    return window.navigator?.locks ? window.navigator.locks.request(counter, reserve).catch(reserve) : reserve();
}
function clearBallotDraft(key: string | null) {
    if (!key) return true;
    try { sessionStorage.removeItem(key); return true; } catch { return false; }
}
type DraftBackup = {
    key: string; method: VotingMethod; count: number; draft: BallotDraft | null;
    error?: 'read' | 'write'; removalFailed?: boolean;
};
function retryDraftStorage(backup: React.RefObject<DraftBackup | null>) {
    const pending = backup.current;
    if (pending?.error === 'write' || pending?.removalFailed)
        storeBallotDraft(pending.key, pending.method, pending.count, pending.draft, backup);
}
function storeBallotDraft(key: string | null, method: VotingMethod, count: number, draft: BallotDraft | null, backup: React.RefObject<DraftBackup | null>) {
    if (!key) return;
    backup.current = { key, method, count, draft };
    if (!draft) {
        backup.current.removalFailed = !clearBallotDraft(key);
        return;
    }
    let serialized: string | undefined;
    try {
        // Keep one copy of each outstanding PUT across retries, including a PUT of the draft itself.
        const { attempts, sentRanking, ...snapshot } = draft;
        const pending = attempts?.filter((put, i) => !put.acknowledged && (!put.submission || put.submission.id !== attempts[i + 1]?.submission?.id));
        const unresolvedRankings = pending?.filter(put => !sameRanking(put.ranking, draft.ranking)).map(put => put.ranking);
        const submissions = pending?.length ? pending.map(put => ({ ...put.submission, matchesDraft: sameRanking(put.ranking, draft.ranking) })) : undefined;
        const observedVersions = attempts && [...new Set(attempts.flatMap(put => put.observedVersions))];
        // Keep the legacy single-choice field without duplicating a full order.
        serialized = JSON.stringify({ method, count, ...snapshot, unresolvedRankings, submissions, observedVersions,
            sentRanking: method === 'winner' && !sameRanking(draft.ranking, sentRanking) ? sentRanking : undefined });
        sessionStorage.setItem(key, serialized);
    } catch {
        try {
            const stored = sessionStorage.getItem(key);
            if (stored === serialized) return;
            if (stored && !sameRanking(draft.ranking, JSON.parse(stored)?.ranking))
                backup.current.removalFailed = !clearBallotDraft(key);
        } catch { /* An unreadable copy may still be current. */ }
        backup.current.error = 'write';
    }
}
function readBallotDraft(key: string, legacyKey: string, method: VotingMethod, count: number, candidates: Candidate[]): BallotDraft | null | undefined {
    try {
        const current = sessionStorage.getItem(key);
        const sourceKey = current !== null ? key : legacyKey;
        const serialized = current ?? sessionStorage.getItem(legacyKey);
        let draft;
        try { draft = JSON.parse(serialized ?? 'null'); } catch { clearBallotDraft(sourceKey); return null; }
        if (!draft) return null;
        if (Array.isArray(draft.submissions)) {
            let index = 0;
            draft.attempts = draft.submissions.map((put: BallotSubmission & { matchesDraft: boolean }) => ({
                ranking: put?.matchesDraft ? draft.ranking : draft.unresolvedRankings?.[index++],
                submission: { id: put?.id, seq: put?.seq }, acknowledged: false, observedVersions: draft.observedVersions ?? [],
            }));
        }
        if (draft.method !== method || draft.count !== count || !Array.isArray(draft.ranking) || draft.ranking.length > count
            || !draft.ranking.every((id: unknown) => typeof id === 'string' && ((id === '' && method === 'custom') || candidates.some(candidate => candidate.id === id)))
            || new Set(draft.ranking.filter(Boolean)).size !== draft.ranking.filter(Boolean).length
            || (method === 'full' && !isCompleteRanking(draft.ranking, candidates, count))
            || (draft.observedVersions !== undefined && !Array.isArray(draft.observedVersions))
            || (draft.attempts !== undefined && (!Array.isArray(draft.attempts) || !draft.attempts.every((put: BallotState['attempts'][number]) =>
                put && Array.isArray(put.ranking) && typeof put.acknowledged === 'boolean' && Array.isArray(put.observedVersions)
                && (!put.submission || (typeof put.submission.id === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(put.submission.id)
                    && Number.isSafeInteger(put.submission.seq) && put.submission.seq > 0)))))) {
            clearBallotDraft(sourceKey);
            return null;
        }
        if (sourceKey !== key && serialized !== null) {
            sessionStorage.setItem(key, serialized);
            clearBallotDraft(sourceKey);
            delete draft.submittedBallotVersion;
            delete draft.observedBallotVersion;
        }
        return draft;
    } catch { return undefined; } // An unreadable slot may still contain a valid draft.
}
function ParticipantApp() {
    const [data, setData] = useState<Bootstrap | null>(null);
    const ballot = useRef(initialBallot());
    const draftBackup = useRef<DraftBackup | null>(null);
    const eventTitle = data?.event.title;
    useEffect(() => { document.title = eventTitle || siteTitle; }, [eventTitle]);
    const [error, setError] = useState('');
    const [connectionError, setConnectionError] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [pendingSubmissions, setPendingSubmissions] = useState<Record<string, symbol>>({});
    const sessionMatched = useCallback(() => {
        setNotice(current => current === sessionChangedNotice ? '' : current);
    }, []);
    const beginSubmission = useCallback((key: string) => {
        setNotice(current => current === submissionRejectedNotice ? '' : current);
        const token = Symbol();
        setPendingSubmissions(current => ({ ...current, [key]: token }));
        return () => setPendingSubmissions(current => {
            if (current[key] !== token) return current;
            const next = { ...current };
            delete next[key];
            return next;
        });
    }, []);
    // The id of the participant the name form was opened for: a reload behind the open form may show someone else.
    const [changingName, setChangingName] = useState<string | null>(null);
    const [missing, setMissing] = useState(false);
    const pollEpoch = useRef(0);
    const latestBootstrap = useRef<{ data: Bootstrap; epoch: number } | null>(null);
    // Intermediate polls must not change the identity while its name change is still in flight.
    const renamePending = useRef(false);
    const previousRankedActivity = useRef<Activity | undefined>(undefined);
    const refresh = useCallback(async () => {
        const epoch = ++pollEpoch.current;
        try {
            const next = await api<Bootstrap>('/bootstrap');
            if (typeof next.event?.title !== 'string' || !Array.isArray(next.activities))
                throw new Error('투표 정보를 불러오지 못했습니다. 다시 시도해 주세요.');
            if (epoch === pollEpoch.current) {
                const key = bootstrapDraftKey(next) ?? '';
                if (draftBackup.current?.key === key) retryDraftStorage(draftBackup);
                // Polls and PUT replies can be batched into one render. Record the read on receipt.
                ballot.current = updateBallot(ballot.current, { type: 'bootstrap', key,
                    sessionSubmission: next.participant?.sessionSubmission,
                    ballotVersion: next.participant?.ballotVersion, detailVersion: next.participant?.detailVersion, submitted: next.participant?.submitted?.byob });
                latestBootstrap.current = { data: next, epoch };
                if (!renamePending.current) { setData(next); setConnectionError(''); }
            }
            return next;
        }
        catch (error) {
            if (epoch === pollEpoch.current) {
                if (error instanceof ApiError && (error.status === 404 || error.status === 410)) setData(null);
                if (error instanceof ApiError && error.status === 404 && error.code === 'not_found') setMissing(true);
                setConnectionError('최신 투표 정보를 불러오지 못했습니다. ' + (error as Error).message);
            }
            throw error;
        }
    }, []);
    // A vote address that does not exist will not start existing, so polling stops there.
    useEffect(() => { if (missing) return; const stop = pollWhileVisible(refresh); return () => { stop(); ++pollEpoch.current; }; }, [refresh, missing]);
    const rankedActivity = data?.activities.find(activity => activity.id === 'byob');
    const previousDraft = useRef<string | null>(null);
    const draftKey = bootstrapDraftKey(data);
    const submitting = !!(draftKey && pendingSubmissions[draftKey]);
    useEffect(() => {
        const retry = () => retryDraftStorage(draftBackup);
        window.addEventListener?.('pagehide', retry);
        return () => { window.removeEventListener?.('pagehide', retry); retry(); };
    }, []);
    useEffect(() => {
        if (draftBackup.current?.key !== draftKey) draftBackup.current = null;
        if (previousDraft.current && previousDraft.current !== draftKey)
            clearBallotDraft(previousDraft.current);
        previousDraft.current = draftKey;
    }, [draftKey]);
    useEffect(() => {
        const previous = previousRankedActivity.current;
        previousRankedActivity.current = rankedActivity;
        if (!previous || !rankedActivity)
            return;
        if (previous.revision !== rankedActivity.revision) {
            setNotice('투표가 초기화되었습니다.');
        }
        else if (previous.published && !rankedActivity.published) {
            setNotice(resultHiddenNotice);
            window.requestAnimationFrame(() => document.getElementById('ranked-vote-heading')?.focus());
        }
        else if (previous.status !== rankedActivity.status) {
            setNotice(rankedActivity.status === 'open' ? '투표가 시작되었습니다.' : '투표가 마감되었습니다.');
        }
        else if (!previous.published && rankedActivity.published) {
            setNotice('투표 결과가 공개되었습니다.');
        }
    }, [rankedActivity]);
    const refreshRankedView = useCallback((_view: EventView, reason?: ViewChangeReason) => {
        if (reason === 'participant')
            setNotice(sessionChangedNotice);
        if (reason === 'submissionRejected')
            setNotice(submissionRejectedNotice);
        void refresh().catch(() => { });
    }, [refresh]);
    function endRenameSession() {
        setChangingName(null); setName(''); setError('');
        setData(current => current && ({ ...current, participant: null }));
        setNotice('참여 세션이 종료되었습니다. 이름을 확인한 뒤 다시 참여해 주세요.');
    }
    async function verify(event: React.FormEvent) {
        event.preventDefault();
        const opened = changingName, renaming = !!opened;
        if (renaming && !data?.participant) { endRenameSession(); return; }
        setBusy(true);
        setError('');
        try {
            const epoch = ++pollEpoch.current;
            renamePending.current = renaming;
            // The server renames only the participant the form was opened for.
            const entered = await api<{ participant?: Pick<Participant, 'id' | 'name'> }>('/session', opened ? 'PATCH' : 'POST', opened ? { name, expectedParticipantId: opened } : { name });
            renamePending.current = false;
            if (renaming) {
                const renamed = entered.participant;
                if (renamed && typeof renamed.id === 'string' && renamed.id && typeof renamed.name === 'string') setData(current => {
                    if (current !== data || current?.participant?.id !== opened) return current;
                    const latest = latestBootstrap.current;
                    const observed = latest && latest.epoch > epoch ? latest.data : current;
                    // A confirmed identity, round or newer name wins over an older PATCH acknowledgement.
                    if (observed.participant?.id !== opened || observed.participant.draftSessionKey !== current.participant.draftSessionKey
                        || observed.activities.find(row => row.id === 'byob')?.revision !== current.activities.find(row => row.id === 'byob')?.revision
                        || (observed.participant.name !== current.participant.name && observed.participant.name !== renamed.name)) return observed;
                    const participant = { ...observed.participant, id: renamed.id, name: renamed.name };
                    if (renamed.id !== opened) delete participant.submitted;
                    return { ...observed, participant };
                });
                setChangingName(null); setName(''); setNotice('이름을 변경했습니다.');
                // The PATCH is saved; a failed read must retry only the read, never the old name change.
                await refresh().catch(() => { });
            } else {
                await refresh();
                setChangingName(null); setName(''); setNotice('');
            }
            window.requestAnimationFrame(() => document.getElementById('ranked-vote-heading')?.focus());
        }
        catch (e) {
            renamePending.current = false;
            // The form was showing someone this browser no longer is, so it closes and the name bar shows the current participant.
            if (isParticipantChanged(e)) { setChangingName(null); setName(''); setNotice(participantChangedMessage); void refresh().catch(() => { }); }
            else if (renaming && e instanceof ApiError && e.status === 401) { endRenameSession(); void refresh().catch(() => { }); }
            else setError((e as Error).message);
        }
        finally {
            setBusy(false);
        }
    }
    async function logout() { if (busy || submitting) return; setBusy(true); try {
        ++pollEpoch.current;
        await api('/session', 'DELETE');
        if (draftKey) clearBallotDraft(draftKey);
        if (rankedActivity && data?.participant) clearBallotDraft(ballotDraftKey(rankedActivity, data.participant.id));
        setData(old => old && ({ ...old, participant: null }));
        setNotice('');
        await refresh();
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }
    if (missing)
        return missingVote;
    if (!data)
        return <div className="participant-shell ballot-shell"><SiteHeader title={siteTitle}/><main id="main-content">{connectionError ? <>
    <Notice error>{connectionError}</Notice><button type="button" className="ballot-retry" onClick={() => { setConnectionError(''); void refresh().catch(() => { }); }}>다시 불러오기</button>
  </> : <p className="loading" role="status">투표를 불러오고 있어요…</p>}</main></div>;
    const participantResults = rankedActivity?.status === 'closed' && rankedActivity.resultVisibility === 'participants';
    const closedGuest = rankedActivity?.status === 'closed' && !data.participant;
    const renaming = !!changingName;
    const identity = !data.participant || changingName
        ? <section className="panel identity"><form onSubmit={verify}>
      <label htmlFor="participant-name">{renaming ? '새 이름' : closedGuest ? '이 투표에 참여했던 이름' : '참여할 이름'}</label>
      <div className="input-action">
        <input id="participant-name" autoComplete="name" maxLength={80} required autoFocus={renaming} value={name} onChange={e => setName(e.target.value)} placeholder="이름"/>
        <button className="primary" disabled={busy || !name.trim()}>{busy ? '확인 중…' : renaming ? '이름 변경' : participantResults ? '결과 보기' : closedGuest ? '제출 여부 확인' : '참여하기'}</button>
      </div>
      {renaming && <small>제출한 표와 선택은 새 이름으로 그대로 옮겨집니다.</small>}
      {changingName && <button type="button" className="text-button" disabled={busy} onClick={() => { setChangingName(null); setName(''); setError(''); window.requestAnimationFrame(() => document.getElementById('ranked-vote-heading')?.focus()); }}>취소</button>}
    </form></section>
        : <section className="identity-bar"><div><strong>{data.participant.name}</strong> 님</div><div className="row"><button className="text-button" disabled={busy || submitting} onClick={() => { if (busy || submitting) return; setChangingName(data.participant?.id ?? null); setNotice(''); }}>이름 변경</button><button className="text-button" disabled={busy || submitting} onClick={logout}>로그아웃</button></div></section>;
    const entry = !data.participant && (!rankedActivity?.published || participantResults);
    return <div className={'participant-shell ballot-shell' + (entry ? '' : ' vote-participant')}>
    <SiteHeader title={eventTitle || siteTitle}/>
    <main id="main-content">
      <Notice error>{connectionError}</Notice>{connectionError && <button type="button" className="ballot-retry" disabled={busy} onClick={() => refresh().catch(() => { })}>다시 불러오기</button>}<Notice error>{error}</Notice><Notice>{notice}</Notice>
      {!closedGuest && identity}
      {rankedActivity && !(rankedActivity.published && connectionError) && <RankedVote key={rankedActivity.revision + ':' + rankedActivity.published + ':' + (rankedActivity.published ? rankedActivity.resultVisibility : '') + ':' + (data.participant?.id ?? '') + ':' + (data.participant?.draftSessionKey ?? '')} activity={rankedActivity} eventTitle={eventTitle} participant={data.participant} ballot={ballot} draftBackup={draftBackup} refresh={refresh} onRevisionChanged={refreshRankedView} onSessionMatched={sessionMatched} submitting={submitting} onSubmissionStart={beginSubmission}/>}
      {closedGuest && entry && identity}
    </main>
  </div>;
}
export function RankedVote({ activity, eventTitle, participant, ballot, draftBackup, refresh, onRevisionChanged, onSessionMatched, submitting = false, onSubmissionStart }: {
    activity: Activity;
    eventTitle?: string;
    participant: Participant | null;
    ballot?: React.RefObject<BallotState>;
    draftBackup?: React.RefObject<DraftBackup | null>;
    refresh: () => Promise<Bootstrap>;
    onRevisionChanged: (view: EventView, reason?: ViewChangeReason) => void;
    onSessionMatched?: () => void;
    submitting?: boolean;
    onSubmissionStart?: (key: string) => () => void;
}) {
    const [view] = useState<EventView>(() => ({ id: activity.id, results: activity.published, revision: activity.revision, resultVisibility: activity.resultVisibility }));
    if (activity.status === 'closed' && activity.published && (activity.resultVisibility !== 'participants' || participant))
        return <PublicResults view={view} activity={activity} eventTitle={eventTitle} submitted={participant?.submitted?.byob} participantId={activity.resultVisibility === 'participants' ? participant?.id : undefined} onRevisionChanged={onRevisionChanged}/>;
    if (activity.status === 'open' && participant)
        return <AnswerForm key={participant.id} activity={activity} eventTitle={eventTitle} view={view} participant={participant} ballot={ballot} draftBackup={draftBackup} submitting={submitting} onSubmissionStart={onSubmissionStart} onRevisionChanged={onRevisionChanged} onSessionMatched={onSessionMatched} onSaved={async () => {
                const next = await refresh();
                if (!isCurrentView(next.activities.find(row => row.id === view.id), view))
                    return false;
                if (next.participant?.id !== participant.id || next.participant.draftSessionKey !== participant.draftSessionKey) {
                    onRevisionChanged(view, 'participant');
                    return false;
                }
                if (!next.participant.submitted?.byob)
                    throw new Error('제출 상태를 확인하지 못했습니다.');
                return true;
            }}/>;
    return <section className="panel ballot-status">
    <div className="row spread"><h2 id="ranked-vote-heading" tabIndex={-1}>{questionHeading(activity.title, eventTitle, activity.status === 'closed' ? '투표 마감' : activity.status === 'waiting' ? '투표 시작 대기' : '투표 참여')}</h2><Status activity={activity}/></div>
    {activity.status === 'waiting' && <p className="muted">호스트가 투표를 시작하면 이 화면이 자동으로 바뀝니다.</p>}
    {activity.status === 'closed' && <>{typeof participant?.submitted?.byob === 'boolean' && <p className="submission">{'내 투표 ' + submissionStatusText(participant.submitted.byob)}</p>}<p className="muted">{activity.resultVisibility === 'participants' ? '참여했던 이름으로 로그인하면 결과를 볼 수 있습니다.' : '현재 결과는 공개되지 않았어요.'}</p></>}
  </section>;
}
type Submission =
    | { state: 'sending' | 'confirming' | 'saved' | 'superseded' }
    | { state: 'unconfirmed' | 'participantChanged'; after: number }
    | { state: 'failed'; message: string; ranking: string[]; after?: number };
function matchesSession(detail: Detail, participant: Participant) {
    return (detail.participantId === undefined || detail.participantId === participant.id)
        && (detail.draftSessionKey === undefined || detail.draftSessionKey === participant.draftSessionKey);
}
function canUseDraft(detail: Detail, participant: Participant) {
    return !participant.draftSessionKey || (detail.participantId === participant.id && detail.draftSessionKey === participant.draftSessionKey);
}
function AnswerForm({ activity, eventTitle, view, participant, ballot: sharedBallot, draftBackup, onSaved, onRevisionChanged, onSessionMatched, submitting, onSubmissionStart }: {
    activity: Activity;
    eventTitle?: string;
    view: EventView;
    participant: Participant;
    ballot?: React.RefObject<BallotState>;
    draftBackup?: React.RefObject<DraftBackup | null>;
    onSaved: () => Promise<boolean | void>;
    onRevisionChanged: (view: EventView, reason?: ViewChangeReason) => void;
    onSessionMatched?: () => void;
    submitting: boolean;
    onSubmissionStart?: (key: string) => () => void;
}) {
    const [detail, setDetail] = useState<Detail | null>(null);
    const [detailError, setDetailError] = useState('');
    const [submission, setSubmission] = useState<Submission | null>(null);
    const [photo, setPhoto] = useState<Candidate | null>(null);
    const [ranking, setRanking] = useState<string[]>([]);
    const [selectionNotice, setSelectionNotice] = useState('');
    const currentRanking = useRef<string[]>([]);
    const loadedBootstrap = useRef<BallotState['bootstrap'] | null>(null);
    const loading = useRef(false);
    const retry = useRef({ at: 0, delay: 3000 });
    const currentParticipant = useRef(participant);
    currentParticipant.current = participant;
    const submissionKey = ballotDraftKey(view, participant.id, participant.draftSessionKey);
    const localBallot = useRef(initialBallot(submissionKey));
    const ballot = sharedBallot ?? localBallot;
    const localBackup = useRef<DraftBackup | null>(null);
    const backup = draftBackup ?? localBackup;
    const activeDraftKey = detail && canUseDraft(detail, participant) ? submissionKey : null;
    const verifiedDetail = useRef(false);
    const sessionRetry = useRef(false);
    const waitsForSubmission = useRef(submitting);
    const canLoad = !waitsForSubmission.current || !submitting;
    const loadEpoch = useRef(0);
    const refreshSession = useCallback((reason: 'participant' | 'submissionRejected' = 'participant') => {
        sessionRetry.current = true;
        setDetail(null);
        setDetailError('');
        setPhoto(null);
        // If bootstrap confirms the original session, retry detail on the next poll.
        retry.current.at = Date.now() + retry.current.delay;
        setSubmission({ state: 'participantChanged', after: ballot.current.sequence });
        onRevisionChanged(view, reason);
    }, [view, onRevisionChanged, ballot]);
    const load = useCallback(async () => {
        const epoch = ++loadEpoch.current;
        const observed = ballot.current.bootstrap;
        loading.current = true;
        try {
            const next = await api<Detail>('/activities/' + view.id);
            if (epoch !== loadEpoch.current || ballot.current.key !== submissionKey)
                return;
            if (!isCurrentView(next.activity, view)) {
                onRevisionChanged(view);
                return;
            }
            if (!matchesSession(next, currentParticipant.current)) return refreshSession();
            // A newer poll can overtake this read. Only its answer may retire the draft.
            const latest = ballot.current.bootstrap;
            if (latest.sequence > observed.sequence && (latest.detailVersion !== observed.detailVersion || latest.ballotVersion !== observed.ballotVersion))
                return void load();
            const verified = canUseDraft(next, currentParticipant.current);
            if (sessionRetry.current && verified) {
                sessionRetry.current = false;
                onSessionMatched?.();
            }
            setDetail(next);
            setDetailError('');
            retry.current = { at: 0, delay: 3000 };
            const candidates = next.candidates ?? [];
            const saved = next.mine?.ranking;
            const method = next.activity.votingMethod ?? 'full';
            const count = next.selectionCount ?? (method === 'custom' ? next.activity.rankPoints?.length ?? 0 : method === 'winner' ? 1 : candidates.length);
            const initial = method === 'full' ? candidates.map(candidate => candidate.id) : [];
            const draftKey = verified ? submissionKey : null;
            const memory = backup.current?.key === draftKey ? backup.current : null;
            let restore: BallotDraft | null | undefined;
            const restoring = !loadedBootstrap.current || memory?.error === 'read'
                || (verified !== verifiedDetail.current && (!verified || !ballot.current.draft));
            if (restoring) {
                restore = !draftKey ? null : memory && memory.error !== 'read' ? memory.draft
                    : readBallotDraft(draftKey, ballotDraftKey(view, participant.id), method, count, candidates);
            }
            const unreadable = restoring && restore === undefined;
            verifiedDetail.current = verified;
            loadedBootstrap.current = observed;
            ballot.current = updateBallot(ballot.current, { type: 'detail', ranking: saved, ballotVersion: next.ballotVersion,
                sessionSubmission: next.sessionSubmission, appliedSubmissionId: next.appliedSubmissionId, restore: unreadable ? null : restore });
            const { draft } = ballot.current;
            if (unreadable) backup.current = { key: submissionKey, method, count, draft: null, error: 'read' };
            else storeBallotDraft(draftKey, method, count, draft, backup);
            setPhoto(current => current && (candidates.find(row => row.id === current.id) ?? null));
            const same = sameRanking(currentRanking.current, saved);
            setSubmission(result => {
                if (result?.state === 'failed')
                    return saved && (!draft || sameRanking(result.ranking, saved)) ? null : { ...result, after: undefined };
                return (result?.state === 'saved' && !same) || (result?.state === 'superseded' && !draft) ? null : result;
            });
            if (!draft) setSelectionNotice('');
            currentRanking.current = draft?.ranking ?? (saved && isCompleteRanking(saved, candidates, count) ? saved : initial);
            setRanking(currentRanking.current);
        }
        catch (e) {
            if (epoch === loadEpoch.current) {
                if (isParticipantChanged(e) || (e instanceof ApiError && e.status === 401)) return refreshSession();
                const delay = Math.min(30000, retry.current.delay * 2);
                retry.current = { at: Date.now() + delay, delay };
                setDetailError((e as Error).message);
            }
        }
        finally {
            if (epoch === loadEpoch.current) loading.current = false;
        }
    }, [view, onRevisionChanged, onSessionMatched, submissionKey, refreshSession, ballot, backup]);
    useEffect(() => { if (canLoad) { waitsForSubmission.current = false; void load(); } return () => { ++loadEpoch.current; }; }, [load, canLoad]);
    const busy = submitting || submission?.state === 'sending' || submission?.state === 'confirming';
    const participantChanged = submission?.state === 'participantChanged';
    const checkAfter = submission && 'after' in submission ? submission.after : undefined;
    const { bootstrap, confirmed } = ballot.current;
    const previous = loadedBootstrap.current;
    const storage = backup.current?.key === activeDraftKey ? backup.current : null;
    const retryRead = storage?.error === 'read' && bootstrap.sequence > (previous?.sequence ?? 0);
    const stale = !!previous && (bootstrap.detailVersion !== previous.detailVersion || !!detailError
        || (bootstrap.sequence > confirmed.sequence && bootstrap.ballotVersion !== confirmed.ballotVersion)
        || (submission?.state === 'failed' && checkAfter !== undefined)
        || (!previous.submitted && bootstrap.submitted && !confirmed.ranking && !detail?.mine));
    useEffect(() => {
        if (busy || (checkAfter !== undefined && bootstrap.sequence <= checkAfter)) return;
        if (participantChanged || stale || retryRead) {
            if (!loading.current && Date.now() >= retry.current.at) {
                if (retryRead && !stale && !participantChanged) {
                    try { sessionStorage.getItem(submissionKey); } catch { return; }
                }
                if (participantChanged) setSubmission(null);
                void load();
            }
        } else if (submission?.state === 'unconfirmed' && bootstrap.submitted)
            setSubmission(null);
    }, [bootstrap.sequence, bootstrap.submitted, stale, detail, busy, participantChanged, checkAfter, submission, load, retryRead, submissionKey]);
    const candidates = detail?.candidates ?? [];
    const method = detail?.activity.votingMethod ?? activity.votingMethod ?? 'full';
    const rankPoints = detail?.activity.rankPoints ?? activity.rankPoints ?? [];
    const selectionCount = detail?.selectionCount ?? (method === 'custom' ? rankPoints.length : method === 'winner' ? 1 : candidates.length);
    const savedRanking = confirmed.ranking;
    const hasDraft = !!ballot.current.draft;
    const ready = isCompleteRanking(ranking, candidates, selectionCount);
    const canSubmit = ready && (activeDraftKey !== null || (hasDraft && !sameRanking(ranking, savedRanking)));
    const submitted = !!participant.submitted?.byob || !!savedRanking || !!detail?.mine;
    const status = busy || stale || checkAfter !== undefined || participantChanged || (submitted && !savedRanking) ? 'checking'
        : !savedRanking ? 'empty' : !hasDraft && sameRanking(ranking, savedRanking) ? 'done' : 'editing';
    const editing = status === 'editing' || (status === 'checking' && hasDraft && submission && (submission.state === 'failed'
        ? !sameRanking(ranking, submission.ranking) : submission.state !== 'sending'));
    const missingRank = rankPoints.findIndex((_, index) => !ranking[index]);
    const requirement = !ready && method === 'custom' && missingRank >= 0
        ? `${ranking.filter(Boolean).length}/${selectionCount}개 선택 · ${missingRank + 1}위 미선택`
        : !ready && method === 'winner' ? '와인을 한 병 선택하세요' : '';
    function applyBallot(event: BallotEvent) {
        if (ballot.current.key !== submissionKey) return;
        ballot.current = updateBallot(ballot.current, event);
        storeBallotDraft(activeDraftKey, method, selectionCount, ballot.current.draft, backup);
    }
    function changeRanking(update: SetStateAction<string[]>) {
        const next = typeof update === 'function' ? update(currentRanking.current) : update;
        currentRanking.current = next;
        setRanking(next);
        setSelectionNotice('');
        applyBallot({ type: 'edit', ranking: next });
        if (status !== 'checking' && (!ballot.current.draft || submission?.state === 'saved' || submission?.state === 'superseded')) setSubmission(null);
    }
    function chooseRank(id: string, place: number | null) {
        const current = currentRanking.current;
        changeRanking(selectCustomRank(current, id, place, selectionCount));
        if (place === null || !current[place] || current[place] === id) return;
        const before = current.indexOf(id);
        const label = (id: string) => rankWineLabel(candidates.find(wine => wine.id === id)!);
        const selected = `${place + 1}위 ${label(id)}`;
        const replaced = label(current[place]);
        setSelectionNotice(before < 0 ? `${selected} · ${replaced} 선택 해제` : `${selected} · ${before + 1}위 ${replaced}로 교환했습니다.`);
    }
    const moveRank = (id: string, place: number) => changeRanking(current => moveCandidateRank(current, id, place));
    const disabled = (busy && submission?.state !== 'confirming') || participantChanged || activity.status !== 'open';
    async function submit(event: React.FormEvent) {
        event.preventDefault();
        if (!detail || busy || disabled || !canSubmit || ballot.current.key !== submissionKey) return;
        if (!matchesSession(detail, currentParticipant.current)) return refreshSession();
        ++loadEpoch.current;
        loading.current = false;
        setSubmission({ state: 'sending' });
        const finishSubmission = onSubmissionStart?.(submissionKey);
        try {
            const reserved = nextSubmission(ballot.current, ranking);
            const submission = reserved instanceof Promise ? await reserved : reserved;
            if (ballot.current.key !== submissionKey) return;
            applyBallot({ type: 'send', ranking, submission });
            const result = await saveActivityAnswer(detail, ranking, participant.id, submission);
            if (ballot.current.key !== submissionKey) return;
            if (result.superseded) {
                applyBallot({ ...result, type: 'superseded', ranking: result.mine?.ranking });
                setSubmission({ state: 'superseded' });
                return;
            }
            applyBallot({ ...result, type: 'ack' });
            const confirmationAfter = ballot.current.sequence;
            setSubmission({ state: 'confirming' });
            retry.current = { at: 0, delay: 3000 };
            try {
                setSubmission(await onSaved() ? { state: 'saved' } : null);
            }
            catch {
                setSubmission({ state: 'unconfirmed', after: confirmationAfter });
            }
        }
        catch (e) {
            if (ballot.current.key !== submissionKey) return;
            const rejected = e instanceof ApiError && e.status < 500;
            applyBallot({ type: rejected ? 'reject' : 'lost' });
            if (isParticipantChanged(e)) refreshSession('submissionRejected');
            else if (e instanceof ApiError && e.code === 'revision_changed') {
                setSubmission(null);
                onRevisionChanged(view);
            }
            else {
                const after = rejected && checkAfter === undefined ? undefined : ballot.current.sequence;
                setSubmission({ state: 'failed', ranking, message: (e as Error).message, after });
            }
        }
        finally {
            finishSubmission?.();
        }
    }
    let ballotHeading = '좋아하는 와인부터 순서대로';
    if (method === 'winner') ballotHeading = '좋아하는 와인 한 병을 선택하세요';
    else if (method === 'custom') ballotHeading = `좋아하는 와인 ${selectionCount}개를 순서대로`;
    else if (detail && candidates.length === 1) ballotHeading = '와인을 확인하고 제출하세요';
    return <>
      <form className="ballot-form" onSubmit={submit}>
        <section className="panel answer-panel ranked-answer">
          <div className="row spread"><h2 id="ranked-vote-heading" tabIndex={-1}>{questionHeading(activity.title, eventTitle, ballotHeading)}</h2><Status activity={activity}/></div>
          <Notice error>{detailError}</Notice>
          {!detail ? <>{!detailError && <p role="status">참여 내용을 불러오는 중이에요.</p>}{detailError && <button type="button" onClick={load}>다시 불러오기</button>}</> : <>
            {activity.status !== 'open' && <Notice>참여가 마감되어 답변을 제출하거나 수정할 수 없어요.</Notice>}
            {method === 'full' && <RankedBallot candidates={candidates} ranking={ranking} submitted={status === 'checking' ? undefined : submitted} disabled={disabled} onMove={moveRank} onPhoto={setPhoto}/>}
            {method === 'custom' && <CustomRankBallot candidates={candidates} ranking={ranking} rankPoints={rankPoints} disabled={disabled} selectionNotice={selectionNotice} onSelect={chooseRank} onMove={moveRank} onDragMove={(id, place) => changeRanking(current => moveSelectedCandidateRank(current, id, place))} onPhoto={setPhoto}/>}
            {method === 'winner' && <SingleWineBallot candidates={candidates} selectedId={ranking[0]} disabled={disabled} onSelect={id => changeRanking([id])} onPhoto={setPhoto}/>}
          </>}
        </section>
        {detail && <div className="form-footer">
          {storage?.error === 'read' && <Notice error>임시 저장한 선택을 불러오지 못했습니다. 다시 시도할게요.</Notice>}
          {storage?.error === 'write' && <Notice error>선택을 임시 저장하지 못했습니다. 새로고침하면 사라질 수 있습니다.</Notice>}
          {storage?.removalFailed && <Notice error>임시 저장한 선택을 지우지 못했습니다. 새로고침하면 이전 선택이 다시 나타날 수 있습니다.</Notice>}
          {submission?.state === 'failed' && <Notice error>{submission.message}</Notice>}
          {submission?.state === 'superseded' && <Notice>더 최근에 제출된 표가 있어 이번 요청은 저장하지 않았습니다.{hasDraft && ' 현재 선택을 확인한 뒤 다시 제출할 수 있습니다.'}</Notice>}
          {submission?.state === 'unconfirmed' && <Notice error>투표는 저장됐지만 최신 저장본은 확인 중입니다. 연결을 확인해 주세요.</Notice>}
          {submission?.state === 'saved' && !hasDraft && sameRanking(ranking, savedRanking) && <Notice>투표를 저장했습니다.</Notice>}
          {status === 'checking' && !disabled && submission?.state !== 'unconfirmed' && <p className="submission" role="status">최신 저장본 확인 중…</p>}
          {editing && <p className="submission editing">수정 중 · 아직 제출되지 않았습니다.</p>}
          {status === 'done' && !submission && <p className="submission done">제출 완료</p>}
          {status === 'empty' && method !== 'full' && <p className="submission">미제출{requirement && ' · ' + requirement}</p>}
          {status !== 'empty' && requirement && <p className="submission">{requirement}</p>}
          {!activeDraftKey && method === 'full' && !savedRanking && !hasDraft && <button type="button" disabled={disabled} onClick={() => changeRanking([...ranking])}>현재 순서 확인</button>}
          <button className={status === 'done' ? 'secondary' : 'primary'} disabled={busy || disabled || !canSubmit}>{busy ? '제출 확인 중…' : (submitted ? '수정 내용 제출' : method === 'winner' ? '투표 제출' : '순위 제출')}</button>
        </div>}
      </form>
      <PhotoDialog photo={photo} onClose={() => setPhoto(null)}/>
    </>;
}
function rankWineLabel(candidate: Candidate) { return wineNumber(candidate) || candidate.name; }
function wineDisplay(candidate: Candidate, editor?: ReactNode) {
    const number = editor ? '와인 ' + candidate.number : wineNumber(candidate);
    return <>{number && <small>{number}</small>}{editor ?? <strong>{candidate.name}</strong>}</>;
}
export function SingleWineBallot({ candidates, selectedId, disabled, onSelect, onPhoto }: {
    candidates: Candidate[];
    selectedId?: string;
    disabled: boolean;
    onSelect: (id: string) => void;
    onPhoto: (candidate: Candidate) => void;
}) {
    const radio = (candidate: Candidate) => <input type="radio" name="wine" value={candidate.id} checked={selectedId === candidate.id} onChange={() => onSelect(candidate.id)} disabled={disabled} required/>;
    const hasPhotos = candidates.some(candidate => candidate.photoUrl);
    return <fieldset className="compact-single-ballot">
    <legend>와인 선택</legend>
    <ul className="ranked-result-list" role="list">
      {candidates.map(candidate => <li className={'single-choice-row' + candidatePhotoClass(candidate, hasPhotos) + (selectedId === candidate.id ? ' selected' : '')} key={candidate.id}>
        <CandidatePhoto candidate={candidate} onPhoto={onPhoto} compact/>
        <label className="single-choice-label">
          <span className="ranked-result-wine">{wineDisplay(candidate)}</span>
          {radio(candidate)}
        </label>
      </li>)}
    </ul>
  </fieldset>;
}
export function CustomRankBallot({ candidates, ranking, rankPoints, disabled, selectionNotice, onSelect, onMove, onDragMove, onPhoto }: {
    candidates: Candidate[];
    ranking: string[];
    rankPoints: number[];
    selectionNotice?: string;
    disabled: boolean;
    onSelect: (id: string, place: number | null) => void;
    onMove: (id: string, place: number) => void;
    onDragMove: (id: string, place: number) => void;
    onPhoto: (candidate: Candidate) => void;
}) {
    const hasPhotos = candidates.some(candidate => candidate.photoUrl);
    const occupied = ranking.map(id => candidates.find(candidate => candidate.id === id));
    return <fieldset className="custom-rank-ballot">
    <legend>각 와인의 선택창에서 등수를 고르세요.</legend>
    <p className="rank-draft" role="status">{ranking.filter(Boolean).length} / {rankPoints.length}개 선택{selectionNotice && ' · ' + selectionNotice}</p>
    <ul className="ranked-result-list" role="list">
      {candidates.map(candidate => <li className={'custom-rank-row' + candidatePhotoClass(candidate, hasPhotos)} key={candidate.id}>
        <CandidatePhoto candidate={candidate} onPhoto={onPhoto} compact/>
        <div className="ranked-result-wine">{wineDisplay(candidate)}</div>
        <select className="activity-reveal-select" aria-label={wineControlName(candidate, candidates) + ' 순위'} disabled={disabled} value={ranking.includes(candidate.id) ? ranking.indexOf(candidate.id) : ''} onChange={event => onSelect(candidate.id, event.target.value === '' ? null : Number(event.target.value))}>
          <option value="">미선택</option>
          {rankPoints.map((points, place) => <option key={place} value={place}>{place + 1}위 · {points.toLocaleString('ko-KR')}점{occupied[place] && occupied[place] !== candidate && ` · ${rankWineLabel(occupied[place])} 선택 중`}</option>)}
        </select>
      </li>)}
    </ul>
    {/* Below the list, so picking a rank does not push the wines down. */}
    {ranking.some(Boolean) && <RankedBallot candidates={candidates} ranking={ranking} rankPoints={rankPoints} compact submitted={false} disabled={disabled} onMove={onMove} onDragMove={onDragMove} onPhoto={onPhoto}/>}
  </fieldset>;
}
export function RankedResultList({ rows, onPhoto, method = 'full', nameEditor }: {
    rows: ByobResult[];
    onPhoto: (candidate: Candidate) => void;
    method?: VotingMethod;
    nameEditor?: (row: ByobResult) => ReactNode;
}) {
    const ranks = rows.map(row => row.rank);
    const hasPhotos = rows.some(row => row.photoUrl);
    const empty = rows.length > 0 && !hasScores(rows);
    const list = <ol className="ranked-result-list" role="list" aria-label={method === 'winner' ? '와인별 순위와 득표수' : '와인별 순위와 총점'} data-wide-scores={rows.some(row => ('points' in row ? row.points : row.votes) >= 10000) || undefined}>
    {rows.map(row => <li className={'ranked-result-row' + candidatePhotoClass(row, hasPhotos)} data-rank={empty ? undefined : row.rank} key={row.candidateId}>
      <strong className="ranked-result-rank">{empty ? '–' : rankLabel(row.rank, ranks)}</strong>
      <CandidatePhoto candidate={{ ...row, id: row.candidateId }} onPhoto={onPhoto} compact/>
      <div className="ranked-result-wine">{wineDisplay(row, nameEditor?.(row))}</div>
      <strong className="ranked-result-points">{'points' in row ? row.points.toLocaleString('ko-KR') + '점' : row.votes.toLocaleString('ko-KR') + '표'}</strong>
    </li>)}
  </ol>;
    return empty ? <><p className="muted">아직 집계된 표가 없습니다.</p>{list}</> : list;
}
export function ResultScoring({ method, candidateCount, rankPoints }: {
    method?: VotingMethod;
    candidateCount: number;
    rankPoints?: number[];
}) {
    if (!method) return null;
    if (method === 'winner') return <p className="result-scoring muted">1개만 선택 · 1표</p>;
    if (method === 'full') {
        let points = '';
        if (candidateCount === 1) points = '1위 1점';
        else if (candidateCount > 1) points = `1위 ${candidateCount.toLocaleString('ko-KR')}점, 최하위 1점`;
        return <p className="result-scoring muted">{'전체 순위' + (points ? ' · ' + points : '')}</p>;
    }
    const label = rankPoints?.length ? `${rankPoints.length}개 선택` : 'N개 선택';
    const points = rankPoints?.map((points, index) => `${index + 1}위 ${points.toLocaleString('ko-KR')}점`).join(', ');
    if (rankPoints && rankPoints.length > 6)
        return <details className="result-scoring muted"><summary>{label + ' · 등수별 배점 보기'}</summary><p>{points}</p></details>;
    return <p className="result-scoring muted">{label + (points ? ' · ' + points : '')}</p>;
}
function PublicResults({ view, activity, eventTitle, participantId, submitted, onRevisionChanged }: {
    view: EventView;
    activity: Activity;
    eventTitle?: string;
    participantId?: string;
    submitted?: boolean;
    onRevisionChanged: (view: EventView, reason?: ViewChangeReason) => void;
}) {
    const [results, setResults] = useState<Results | null>(null);
    const [error, setError] = useState('');
    const [photo, setPhoto] = useState<Candidate | null>(null);
    const loadEpoch = useRef(0);
    const load = useCallback(async () => {
        const epoch = ++loadEpoch.current;
        try {
            const next = await api<Results>('/results/' + view.id);
            if (epoch !== loadEpoch.current) return;
            if ((next.id === 'byob' && next.revision !== undefined && next.revision !== view.revision) || next.participantId !== participantId) {
                setResults(null); setPhoto(null);
                onRevisionChanged(view);
                return;
            }
            setResults(next);
            setError('');
        }
        catch (e) {
            if (epoch !== loadEpoch.current) return;
            setResults(null); setPhoto(null);
            setError((e as Error).message);
            if (e instanceof ApiError && (e.status === 401 || e.status === 403)) onRevisionChanged(view);
            return false;
        }
    }, [view, participantId, onRevisionChanged]);
    useEffect(() => { const stop = pollWhileVisible(load, 15000); return () => { stop(); ++loadEpoch.current; }; }, [load]);
    const matchingActivity = results?.id === activity.id && results.revision === activity.revision && results.votingMethod === activity.votingMethod;
    return <section className="panel results"><h2 id="ranked-vote-heading" tabIndex={-1}>{results ? questionHeading(results.title, eventTitle, '최종 순위') : '투표 결과'}</h2>
      {typeof submitted === 'boolean' && <p className="submission">{'내 투표 ' + submissionStatusText(submitted)}</p>}
      {!results && !error && <p className="loading" role="status">투표 결과를 불러오고 있어요…</p>}
      <Notice error>{error}</Notice>{error && <button className="ballot-retry" onClick={load}>다시 불러오기</button>}{results && <><ResultScoring method={results.votingMethod} candidateCount={results.rows.length} rankPoints={matchingActivity ? activity.rankPoints : undefined}/><RankedResultList rows={results.rows} onPhoto={setPhoto} method={results.votingMethod}/></>}<PhotoDialog photo={photo} onClose={() => setPhoto(null)}/></section>;
}
