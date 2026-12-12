import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import { api, apiPath, ApiError, isParticipantChanged, participantChangedMessage, pollWhileVisible, saveActivityAnswer, statusText, type Activity, type Bootstrap, type ByobResult, type Candidate, type Detail, type Id, type Participant, type Results, type VotingMethod } from './api';
import { questionHeading, rankLabel, submissionStatusText } from './format';
import { isCompleteRanking, moveCandidateRank, moveSelectedCandidateRank, selectCustomRank } from './forms';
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
type ViewChangeReason = 'reset' | 'private' | 'participant';
const resultHiddenNotice = '결과가 비공개로 전환되었습니다.';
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
function clearBallotDraft(key: string) {
    try { sessionStorage.removeItem(key); } catch { /* Voting remains available when browser storage is blocked. */ }
}
function ParticipantApp() {
    const [data, setData] = useState<Bootstrap | null>(null);
    const eventTitle = data?.event.title;
    useEffect(() => { document.title = eventTitle || siteTitle; }, [eventTitle]);
    const [error, setError] = useState('');
    const [connectionError, setConnectionError] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [pendingSubmissions, setPendingSubmissions] = useState<Record<string, symbol>>({});
    const beginSubmission = useCallback((key: string) => {
        const token = Symbol();
        setPendingSubmissions(current => ({ ...current, [key]: token }));
        return () => setPendingSubmissions(current => {
            if (current[key] !== token) return current;
            const next = { ...current };
            delete next[key];
            return next;
        });
    }, []);
    const [notice, setNotice] = useState('');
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
    const draftKey = rankedActivity && data?.participant ? ballotDraftKey(rankedActivity, data.participant.id, data.participant.draftSessionKey) : null;
    const submitting = !!(draftKey && pendingSubmissions[draftKey]);
    useEffect(() => {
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
        else if (!previous.published && rankedActivity.published) {
            setNotice('');
        }
    }, [rankedActivity]);
    const refreshRankedView = useCallback((_view: EventView, reason?: ViewChangeReason) => {
        if (reason === 'participant')
            setNotice(participantChangedMessage);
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
        return <div className="participant-shell ballot-shell"><main>{connectionError ? <>
    <Notice error>{connectionError}</Notice><button type="button" onClick={() => { setConnectionError(''); void refresh().catch(() => { }); }}>다시 불러오기</button>
  </> : <p className="loading" role="status">투표를 불러오고 있어요…</p>}</main></div>;
    const participantResults = rankedActivity?.status === 'closed' && rankedActivity.resultVisibility === 'participants';
    const renaming = !!changingName;
    const identity = !data.participant || changingName
        ? <section className="panel identity"><form onSubmit={verify}>
      <label htmlFor="participant-name">{renaming ? '새 이름' : participantResults ? '이 투표에 참여했던 이름' : '참여할 이름'}</label>
      <div className="input-action">
        <input id="participant-name" autoComplete="name" maxLength={80} required autoFocus={renaming} value={name} onChange={e => setName(e.target.value)} placeholder="이름"/>
        <button className="primary" disabled={busy || !name.trim()}>{busy ? '확인 중…' : renaming ? '이름 변경' : participantResults ? '결과 보기' : '참여하기'}</button>
      </div>
      {renaming && <small>제출한 표와 선택은 새 이름으로 그대로 옮겨집니다.</small>}
      {changingName && <button type="button" className="text-button" disabled={busy} onClick={() => { setChangingName(null); setName(''); setError(''); window.requestAnimationFrame(() => document.getElementById('ranked-vote-heading')?.focus()); }}>취소</button>}
    </form></section>
        : <section className="identity-bar"><div><strong>{data.participant.name}</strong> 님</div><div className="row"><button className="text-button" disabled={busy || submitting} onClick={() => { if (busy || submitting) return; setChangingName(data.participant?.id ?? null); setNotice(''); }}>이름 변경</button><button className="text-button" disabled={busy || submitting} onClick={logout}>로그아웃</button></div></section>;
    const entry = !data.participant && (!rankedActivity?.published || participantResults);
    return <div className={'participant-shell ballot-shell' + (entry ? '' : ' vote-participant')}>
    <SiteHeader title={eventTitle || siteTitle}/>
    <main id="main-content">
      <Notice error>{connectionError}</Notice>{connectionError && <button type="button" disabled={busy} onClick={() => refresh().catch(() => { })}>다시 불러오기</button>}<Notice error>{error}</Notice><Notice>{notice}</Notice>
      {(!rankedActivity?.published || participantResults || data.participant) && identity}
      {rankedActivity && !(rankedActivity.published && connectionError) && <RankedVote key={rankedActivity.revision + ':' + rankedActivity.published + ':' + (rankedActivity.published ? rankedActivity.resultVisibility : '') + ':' + (data.participant?.id ?? '') + ':' + (data.participant?.draftSessionKey ?? '')} activity={rankedActivity} eventTitle={eventTitle} participant={data.participant} refresh={refresh} onRevisionChanged={refreshRankedView} submitting={submitting} onSubmissionStart={beginSubmission}/>}
    </main>
  </div>;
}
export function RankedVote({ activity, eventTitle, participant, refresh, onRevisionChanged, submitting = false, onSubmissionStart }: {
    activity: Activity;
    eventTitle?: string;
    participant: Participant | null;
    refresh: () => Promise<Bootstrap>;
    onRevisionChanged: (view: EventView, reason?: ViewChangeReason) => void;
    submitting?: boolean;
    onSubmissionStart?: (key: string) => () => void;
}) {
    const [view] = useState<EventView>(() => ({ id: activity.id, results: activity.published, revision: activity.revision, resultVisibility: activity.resultVisibility }));
    if (activity.status === 'closed' && activity.published && (activity.resultVisibility !== 'participants' || participant))
        return <PublicResults view={view} activity={activity} eventTitle={eventTitle} participantId={activity.resultVisibility === 'participants' ? participant?.id : undefined} onRevisionChanged={onRevisionChanged}/>;
    if (activity.status === 'open' && participant)
        return <AnswerForm key={participant.id} activity={activity} eventTitle={eventTitle} view={view} participant={participant} submitting={submitting} onSubmissionStart={onSubmissionStart} onRevisionChanged={onRevisionChanged} onSaved={async () => {
                const next = await refresh();
                if (!isCurrentView(next.activities.find(row => row.id === view.id), view))
                    return false;
                if (next.participant?.id !== participant.id) {
                    onRevisionChanged(view, 'participant');
                    return false;
                }
                if (!next.participant.submitted?.byob)
                    throw new Error('제출 상태를 확인하지 못했습니다.');
                return true;
            }}/>;
    return <section className="panel ballot-status">
    <div className="row spread"><h2 id="ranked-vote-heading" tabIndex={-1}>{questionHeading(activity.title, eventTitle, activity.status === 'closed' ? '투표 마감' : activity.status === 'waiting' ? '투표 시작 대기' : '투표 참여')}</h2><Status activity={activity}/></div>
    {activity.status === 'closed' && <>{participant && <p className="submission">{'내 투표 ' + submissionStatusText(!!participant.submitted?.byob)}</p>}<p className="muted">{activity.resultVisibility === 'participants' ? '참여했던 이름으로 로그인하면 결과를 볼 수 있습니다.' : '현재 결과는 공개되지 않았어요.'}</p></>}
  </section>;
}
function AnswerForm({ activity, eventTitle, view, participant, onSaved, onRevisionChanged, submitting, onSubmissionStart }: {
    activity: Activity;
    eventTitle?: string;
    view: EventView;
    participant: Participant;
    onSaved: () => Promise<boolean | void>;
    onRevisionChanged: (view: EventView, reason?: ViewChangeReason) => void;
    submitting: boolean;
    onSubmissionStart?: (key: string) => () => void;
}) {
    const [detail, setDetail] = useState<Detail | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [photo, setPhoto] = useState<Candidate | null>(null);
    const [ranking, setRanking] = useState<string[]>([]);
    const currentRanking = useRef<string[]>([]);
    const [saved, setSaved] = useState(false);
    const [participantChanged, setParticipantChanged] = useState(false);
    const [pendingConfirmation, setPendingConfirmation] = useState<Participant | null>(null);
    const currentParticipant = useRef(participant);
    currentParticipant.current = participant;
    const draftKey = ballotDraftKey(view, participant.id, participant.draftSessionKey);
    const waitsForSubmission = useRef(submitting);
    const canLoad = !waitsForSubmission.current || !submitting;
    const loadEpoch = useRef(0);
    const load = useCallback(async () => {
        const epoch = ++loadEpoch.current;
        try {
            const next = await api<Detail>('/activities/' + view.id);
            if (epoch !== loadEpoch.current)
                return;
            if (!isCurrentView(next.activity, view)) {
                onRevisionChanged(view);
                return;
            }
            setDetail(next);
            setError('');
            const candidates = next.candidates ?? [];
            const saved = next.mine?.ranking;
            const method = next.activity.votingMethod ?? 'full';
            const count = next.selectionCount ?? (method === 'custom' ? next.activity.rankPoints?.length ?? 0 : method === 'winner' ? 1 : candidates.length);
            const initial = method === 'full' ? candidates.map(candidate => candidate.id) : [];
            let restored: string[] | undefined;
            try {
                const legacyKey = ballotDraftKey(view, participant.id);
                const current = sessionStorage.getItem(draftKey);
                const sourceKey = current !== null ? draftKey : legacyKey;
                const serialized = current ?? sessionStorage.getItem(legacyKey);
                const draft = JSON.parse(serialized ?? 'null');
                if (draft && draft.method === method && draft.count === count && JSON.stringify(draft.submittedRanking) === JSON.stringify(saved ?? null)
                    && Array.isArray(draft.ranking) && draft.ranking.length <= count
                    && draft.ranking.every((id: unknown) => typeof id === 'string' && ((id === '' && method === 'custom') || candidates.some(candidate => candidate.id === id)))
                    && new Set(draft.ranking.filter(Boolean)).size === draft.ranking.filter(Boolean).length
                    && (method !== 'full' || isCompleteRanking(draft.ranking, candidates, count)))
                {
                    restored = draft.ranking;
                    if (sourceKey !== draftKey && serialized !== null) { sessionStorage.setItem(draftKey, serialized); clearBallotDraft(sourceKey); }
                }
                else if (draft)
                    clearBallotDraft(sourceKey);
            } catch { clearBallotDraft(draftKey); }
            currentRanking.current = restored ?? (saved && isCompleteRanking(saved, candidates, count) ? saved : initial);
            setRanking(currentRanking.current);
        }
        catch (e) {
            if (epoch === loadEpoch.current)
                setError((e as Error).message);
        }
    }, [view, onRevisionChanged, draftKey]);
    useEffect(() => { if (canLoad) { waitsForSubmission.current = false; void load(); } return () => { ++loadEpoch.current; }; }, [load, canLoad]);
    const candidates = detail?.candidates ?? [];
    const method = detail?.activity.votingMethod ?? activity.votingMethod ?? 'full';
    const rankPoints = detail?.activity.rankPoints ?? activity.rankPoints ?? [];
    const selectionCount = detail?.selectionCount ?? (method === 'custom' ? rankPoints.length : method === 'winner' ? 1 : candidates.length);
    const ready = isCompleteRanking(ranking, candidates, selectionCount);
    const submitted = !!participant.submitted?.byob || !!detail?.mine?.ranking;
    const edited = !!detail?.mine?.ranking && JSON.stringify(ranking) !== JSON.stringify(detail.mine.ranking);
    useEffect(() => {
        if (pendingConfirmation && participant !== pendingConfirmation && participant.submitted?.byob)
            setPendingConfirmation(null);
    }, [participant, pendingConfirmation]);
    function changeRanking(update: SetStateAction<string[]>) {
        const next = typeof update === 'function' ? update(currentRanking.current) : update;
        currentRanking.current = next;
        setRanking(next);
        try {
            sessionStorage.setItem(draftKey, JSON.stringify({ ranking: next, submittedRanking: detail?.mine?.ranking ?? null, method, count: selectionCount }));
        } catch { /* Voting remains available when browser storage is full or blocked. */ }
        setSaved(false);
    }
    const moveRank = (id: string, place: number) => changeRanking(current => moveCandidateRank(current, id, place));
    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setError('');
        setPendingConfirmation(null);
        if (!detail || busy || submitting || participantChanged || !ready || activity.status !== 'open')
            return;
        const answer = { ranking };
        setBusy(true);
        const finishSubmission = onSubmissionStart?.(draftKey);
        setSaved(false);
        try {
            await saveActivityAnswer(detail.activity, participant.id, answer);
            clearBallotDraft(draftKey);
            setDetail(current => current && ({ ...current, mine: answer }));
            const confirmationAfter = currentParticipant.current;
            try {
                if (await onSaved())
                    setSaved(true);
            }
            catch {
                setPendingConfirmation(confirmationAfter);
            }
        }
        catch (e) {
            if (isParticipantChanged(e)) {
                setParticipantChanged(true);
                setError(participantChangedMessage);
                onRevisionChanged(view, 'participant');
            }
            else if (e instanceof ApiError && e.code === 'revision_changed')
                onRevisionChanged(view);
            else
                setError((e as Error).message);
        }
        finally {
            setBusy(false);
            finishSubmission?.();
        }
    }
    const disabled = busy || submitting || participantChanged || activity.status !== 'open';
    let ballotHeading = '좋아하는 와인부터 순서대로';
    if (method === 'winner') ballotHeading = '좋아하는 와인 한 병을 선택하세요';
    else if (method === 'custom') ballotHeading = `좋아하는 와인 ${selectionCount}개를 순서대로`;
    else if (detail && candidates.length === 1) ballotHeading = '와인을 확인하고 제출하세요';
    return <>
      <form className="ballot-form" onSubmit={submit}>
        <section className="panel answer-panel ranked-answer">
          <div className="row spread"><h2 id="ranked-vote-heading" tabIndex={-1}>{questionHeading(activity.title, eventTitle, ballotHeading)}</h2><Status activity={activity}/></div>
          <Notice error>{!detail ? error : ''}</Notice>
          {!detail ? <>{!error && <p>참여 내용을 불러오는 중이에요.</p>}{error && <button type="button" onClick={load}>다시 불러오기</button>}</> : <>
            {activity.status !== 'open' && <Notice>참여가 마감되어 답변을 제출하거나 수정할 수 없어요.</Notice>}
            {method === 'full' && <RankedBallot candidates={candidates} ranking={ranking} submitted={submitted} disabled={disabled} onMove={moveRank} onPhoto={setPhoto}/>}
            {method === 'custom' && <CustomRankBallot candidates={candidates} ranking={ranking} rankPoints={rankPoints} disabled={disabled} onSelect={(id, place) => changeRanking(current => selectCustomRank(current, id, place, selectionCount))} onMove={moveRank} onDragMove={(id, place) => changeRanking(current => moveSelectedCandidateRank(current, id, place))} onPhoto={setPhoto}/>}
            {method === 'winner' && <SingleWineBallot candidates={candidates} selectedId={ranking[0]} disabled={disabled} onSelect={id => changeRanking([id])} onPhoto={setPhoto}/>}
          </>}
        </section>
        {detail && <div className="form-footer">
          <Notice error>{error}</Notice>
          <Notice error>{pendingConfirmation ? '투표는 저장됐지만 제출 상태를 확인하지 못했습니다. 연결을 확인해 주세요.' : ''}</Notice>
          {saved && <Notice>투표를 저장했습니다.</Notice>}
          {submitted && !saved && !pendingConfirmation && <p className={'submission' + (edited ? '' : ' done')}>{edited ? '수정 중 · 아직 제출되지 않았습니다.' : '제출 완료'}</p>}
          <button className="primary" disabled={disabled || !ready}>{busy ? '제출 확인 중…' : (submitted ? '수정 내용 제출' : method === 'winner' ? '투표 제출' : '순위 제출')}</button>
        </div>}
      </form>
      <PhotoDialog photo={photo} onClose={() => setPhoto(null)}/>
    </>;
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
          <span className="ranked-result-wine"><small>와인 {candidate.number}</small><strong>{candidate.name}</strong></span>
          {radio(candidate)}
        </label>
      </li>)}
    </ul>
  </fieldset>;
}
export function CustomRankBallot({ candidates, ranking, rankPoints, disabled, onSelect, onMove, onDragMove, onPhoto }: {
    candidates: Candidate[];
    ranking: string[];
    rankPoints: number[];
    disabled: boolean;
    onSelect: (id: string, place: number | null) => void;
    onMove: (id: string, place: number) => void;
    onDragMove: (id: string, place: number) => void;
    onPhoto: (candidate: Candidate) => void;
}) {
    const hasPhotos = candidates.some(candidate => candidate.photoUrl);
    return <fieldset className="custom-rank-ballot">
    <legend>각 와인의 선택창에서 등수를 고르세요.</legend>
    <p className="rank-draft" role="status">{ranking.filter(Boolean).length} / {rankPoints.length}개 선택</p>
    <ul className="ranked-result-list" role="list">
      {candidates.map(candidate => <li className={'custom-rank-row' + candidatePhotoClass(candidate, hasPhotos)} key={candidate.id}>
        <CandidatePhoto candidate={candidate} onPhoto={onPhoto} compact/>
        <div className="ranked-result-wine"><small>와인 {candidate.number}</small><strong>{candidate.name}</strong></div>
        <select className="activity-reveal-select" aria-label={candidate.name + ' 순위'} disabled={disabled} value={ranking.includes(candidate.id) ? ranking.indexOf(candidate.id) : ''} onChange={event => onSelect(candidate.id, event.target.value === '' ? null : Number(event.target.value))}>
          <option value="">미선택</option>
          {rankPoints.map((points, place) => <option key={place} value={place}>{place + 1}위 · {points.toLocaleString('ko-KR')}점</option>)}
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
    return <ol className="ranked-result-list" role="list" aria-label={method === 'winner' ? '와인별 순위와 득표수' : '와인별 순위와 총점'} data-wide-scores={rows.some(row => ('points' in row ? row.points : row.votes) >= 10000) || undefined}>
    {rows.map(row => <li className={'ranked-result-row' + candidatePhotoClass(row, hasPhotos)} data-rank={row.rank} key={row.candidateId}>
      <strong className="ranked-result-rank">{rankLabel(row.rank, ranks)}</strong>
      <CandidatePhoto candidate={{ ...row, id: row.candidateId }} onPhoto={onPhoto} compact/>
      <div className="ranked-result-wine"><small>와인 {row.number}</small>{nameEditor ? nameEditor(row) : <strong>{row.name}</strong>}</div>
      <strong className="ranked-result-points">{'points' in row ? row.points.toLocaleString('ko-KR') + '점' : row.votes.toLocaleString('ko-KR') + '표'}</strong>
    </li>)}
  </ol>;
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
function PublicResults({ view, activity, eventTitle, participantId, onRevisionChanged }: {
    view: EventView;
    activity: Activity;
    eventTitle?: string;
    participantId?: string;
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
        }
    }, [view, participantId, onRevisionChanged]);
    useEffect(() => { const stop = pollWhileVisible(load); return () => { stop(); ++loadEpoch.current; }; }, [load]);
    const matchingActivity = results?.id === activity.id && results.revision === activity.revision && results.votingMethod === activity.votingMethod;
    return <section className="panel results"><h2 id="ranked-vote-heading" tabIndex={-1}>{results ? questionHeading(results.title, eventTitle, '최종 순위') : '투표 결과'}</h2><Notice error>{error}</Notice>{error && <button onClick={load}>다시 불러오기</button>}{results && <><ResultScoring method={results.votingMethod} candidateCount={results.rows.length} rankPoints={matchingActivity ? activity.rankPoints : undefined}/><RankedResultList rows={results.rows} onPhoto={setPhoto} method={results.votingMethod}/></>}<PhotoDialog photo={photo} onClose={() => setPhoto(null)}/></section>;
}
