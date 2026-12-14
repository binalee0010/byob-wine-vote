export type Id = 'byob';
export type VotingMethod = 'winner' | 'full' | 'custom';
export type CandidateOrder = 'registered' | 'random';
export type ResultVisibility = 'private' | 'participants' | 'public';
export type Activity = { id: Id; title: string; status: 'waiting' | 'open' | 'closed'; published: boolean; started: boolean; revision: number; votingMethod?: VotingMethod; candidateOrder?: CandidateOrder; rankPoints?: number[]; resultVisibility?: ResultVisibility };
export type AdminActivity = Activity & { resultsLocked: boolean; resultVisibility: ResultVisibility };
export type EventInfo = { title: string };
export type AdminEventInfo = EventInfo & { memo: string };
export type AdminSettingsPatch = {
  event?: Partial<AdminEventInfo>;
  activities?: (Pick<Activity, 'id' | 'revision'> & { title?: string; votingMethod?: VotingMethod; candidateOrder?: CandidateOrder; rankPoints?: number[]; resultVisibility?: ResultVisibility; expectedStatus?: Activity['status']; expectedResultVisibility?: ResultVisibility })[];
};
export type BallotSubmission = { id: string; seq: number };
export type BallotReceipt = { ballotVersion?: string; appliedSubmissionId?: string | null; sessionSubmission?: BallotSubmission | null };
export type Participant = BallotReceipt & { id: string; name: string; submitted?: Record<Id, boolean>; draftSessionKey?: string; detailVersion?: string };
export type Bootstrap = { mode?: 'ranked-byob'; event: EventInfo; activities: Activity[]; participant: Participant | null; admin: boolean };
export type Candidate = { id: string; number: number; name: string; description?: string; photoUrl: string | null };
export type ByobResult = Candidate & { candidateId: string; rank: number } & ({ votes: number } | { points: number });
export type AdminState = { mode?: 'ranked-byob'; participantUrl?: string; event: AdminEventInfo; activities: AdminActivity[]; participants: Participant[]; submittedCount: number; rosterRevision: number; candidateVersion: number; candidates: Candidate[]; photoCleanupPending: number; byobResults?: ByobResult[] };
export type Detail = BallotReceipt & { activity: Activity; participantId?: string; draftSessionKey?: string; mine: { ranking?: string[] } | null; candidates?: Candidate[]; selectionCount?: number };
export type Results = { title: string; id: 'byob'; revision?: number; votingMethod?: VotingMethod; participantId?: string; rows: ByobResult[] };
export class ApiError extends Error { constructor(message: string, public status: number, public code?: string) { super(message); } }
export type Member = { id: string; email: string; role: 'owner' | 'member'; status: 'pending' | 'approved' | 'rejected'; workspaceSlug: string | null };
export type MemberSession = { authenticated: boolean; csrfToken: string | null; member: Member | null };
let memberCsrfToken: string | null = null;
let memberWorkspaceSlug: string | null = null;
export function setMemberCsrfToken(token: string | null) { memberCsrfToken = token; }
export function getMemberCsrfToken() { return memberCsrfToken; }
// A document belongs to one account; changing accounts requires a full navigation.
export function setMemberWorkspaceSlug(slug: string) { memberWorkspaceSlug ??= slug; }
export function apiPath(path: string) {
  const workspace = typeof location === 'undefined' ? null : location.pathname.match(/^\/v\/([^/]+)(?:\/|$)/);
  const prefix = path.startsWith('/admin/') && memberWorkspaceSlug ? '/v/' + encodeURIComponent(memberWorkspaceSlug) : workspace ? '/v/' + workspace[1] : '';
  return (path.startsWith('/members/') ? '' : prefix) + '/api' + path;
}
export const participantChangedMessage = '다른 화면에서 참가자 이름이 바뀌었습니다. 현재 이름을 확인한 뒤 다시 참여해 주세요.';
export function isParticipantChanged(error: unknown) { return error instanceof ApiError && error.code === 'participant_changed'; }
export function saveActivityAnswer(detail: Detail, ranking: string[], participantId: string, submission: BallotSubmission) {
  // Older Workers reject unknown JSON fields but ignore these headers.
  return api<BallotReceipt & { superseded?: boolean; mine?: Detail['mine'] }>('/activities/' + detail.activity.id + '/answer', 'PUT',
    { ranking, revision: detail.activity.revision, expectedParticipantId: participantId, expectedDraftSessionKey: detail.draftSessionKey },
    { 'X-Ballot-Submission-Id': submission.id, 'X-Ballot-Sequence': String(submission.seq) });
}
type Prefetch = { url: string; response: Promise<Response>; at?: number; abort?: () => void };
// startup.js starts the first read early; only the very first API call may use it, so a later read never gets a stale answer.
function takePrefetch(url: string, method: string, data: unknown, headers: Record<string, string>) {
  const holder = globalThis as unknown as { __byobPrefetch?: Prefetch };
  const early = holder.__byobPrefetch;
  delete holder.__byobPrefetch;
  const usable = early && method === 'GET' && data === undefined && !Object.keys(headers).length && early.url === url && Date.now() - (early.at ?? 0) < 15000;
  if (!usable) { early?.abort?.(); return null; }
  return early;
}
export async function api<T>(path: string, method = 'GET', data?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  try {
    if (data !== undefined && !(data instanceof FormData)) headers['Content-Type'] = 'application/json';
    if (memberCsrfToken && (path.startsWith('/admin/') || (method !== 'GET' && path.startsWith('/members/')))) headers['X-Member-CSRF'] = memberCsrfToken;
    const url = apiPath(path);
    const early = takePrefetch(url, method, data, headers);
    const aborted = new Promise<null>(resolve => controller.signal.addEventListener('abort', () => { early?.abort?.(); resolve(null); }, { once: true }));
    const response = (early && await Promise.race([early.response.catch(() => null), aborted])) || await fetch(url, { method, cache: method === 'GET' ? 'no-store' : undefined, credentials: 'same-origin', signal: controller.signal, headers, body: data === undefined ? undefined : data instanceof FormData ? data : JSON.stringify(data) });
    const body = await response.json().catch(() => null) as { error?: string; code?: string } | null;
    if (!response.ok || body?.error) throw new ApiError(body?.error || '요청을 처리하지 못했습니다. 다시 시도해 주세요.', response.status, body?.code);
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) throw new Error('Invalid API response');
    return body as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error('연결을 확인한 뒤 다시 시도해 주세요. 작성한 내용은 유지됩니다.');
  } finally { window.clearTimeout(timer); }
}
export const statusText = { waiting: '대기 중', open: '진행 중', closed: '마감' };
// Polls only while the page is visible; coming back to the page refreshes once right away.
export function pollWhileVisible(load: () => Promise<unknown>, delay = 3000) {
  let stopped = false, running = false, timer = 0, interval = delay;
  const run = async (first = false) => {
    window.clearTimeout(timer);
    if (stopped || running || (document.hidden && !first)) return;
    running = true;
    let failed = false;
    try { failed = (await load()) === false; } catch { failed = true; }
    interval = failed ? Math.min(interval * 2, 30000) : delay;
    running = false;
    if (!stopped && !document.hidden) timer = window.setTimeout(run, interval);
  };
  const resume = () => { void run(); };
  document.addEventListener('visibilitychange', resume);
  void run(true);
  return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', resume); };
}
