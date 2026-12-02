import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { client, createApp, TEST_PASSWORD } from './harness.mjs';
import { hashPassword } from '../scripts/password.mjs';

const SUPERADMIN_EMAIL='superadmin@example.test', MEMBER_PASSWORD='Member-8';
function memberClient(mf,ip) {
  const request=client(mf);let csrf;
  return async (path,method='GET',data,options={})=>{
    const headers={...(csrf?{'X-Member-CSRF':csrf}:{}),'CF-Connecting-IP':ip,...options.headers};
    const response=await request(path,method,data,{...options,headers});
    if(response.body && 'csrfToken' in response.body)csrf=response.body.csrfToken;
    return response;
  };
}
async function ownerLogin(api,password=TEST_PASSWORD) {
  const response=await api('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password});assert.equal(response.status,200);return response;
}
async function signup(api,email='member@example.test',password=MEMBER_PASSWORD) {
  const response=await api('/api/members/signup','POST',{email,password});assert.equal(response.status,201);return response;
}

test('exact-email lookup reaches members beyond the unchanged 500-row default and keeps owner-only decisions', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL } });
  try {
    const owner = memberClient(local.mf, '192.0.2.60'); await ownerLogin(owner);
    const seed = async (count, start, status, prefix) => local.db.prepare(`WITH RECURSIVE n(i) AS (SELECT ? UNION ALL SELECT i+1 FROM n WHERE i<?) INSERT INTO members(id,email,role,status,workspace_slug,namespace,password_hash,credential_version,created_at) SELECT printf('%032x',i),?||printf('%d',i)||'@example.test','member',?,printf('%032x',i),'m_'||printf('%032x',i),'synthetic-hash','synthetic-version',i FROM n`).bind(start, start + count - 1, prefix, status).run();
    await seed(501, 1, 'approved', 'approved-');
    const initial = await owner('/api/members/requests');
    assert.equal(initial.body.requests.length, 500);
    assert.equal(initial.body.requests[0].email, 'approved-501@example.test');
    assert.equal(initial.body.requests.at(-1).email, 'approved-2@example.test');
    assert.deepEqual(Object.keys(initial.body), ['requests']);
    const search = address => owner('/api/members/requests?email=' + encodeURIComponent(address));
    const oldest = await search('  APPROVED-1@Example.Test ');
    assert.equal(oldest.status, 200); assert.equal(oldest.body.requests.length, 1);
    assert.equal(oldest.body.requests[0].email, 'approved-1@example.test');
    assert.deepEqual(Object.keys(oldest.body.requests[0]).sort(), ['createdAt', 'email', 'id', 'reviewedAt', 'status']);
    await seed(500, 1001, 'pending', 'pending-');
    const bounded = await owner('/api/members/requests');
    assert.equal(bounded.body.requests.length, 500); assert.ok(bounded.body.requests.every(row => row.status === 'pending'));
    assert.equal(bounded.body.requests[0].email, 'pending-1500@example.test'); assert.equal(bounded.body.requests.at(-1).email, 'pending-1001@example.test');
    assert.equal((await search('approved-1@example.test')).body.requests[0].status, 'approved');
    assert.deepEqual((await search('approved-1')).body, { error: '이메일을 확인해 주세요.', code: 'invalid_request' });
    assert.deepEqual((await search('missing@example.test')).body, { requests: [] });
    assert.deepEqual((await search("' OR 1=1 --@example.test")).body, { error: '이메일을 확인해 주세요.', code: 'invalid_request' });
    assert.deepEqual((await search("a'OR'1'='1@example.test")).body, { requests: [] });
    assert.deepEqual((await search('owner@example.test')).body, { requests: [] });
    assert.deepEqual((await search(SUPERADMIN_EMAIL)).body, { requests: [] });
    const unchanged = await local.db.prepare("SELECT * FROM members WHERE id NOT IN (?,?) ORDER BY id").bind((1).toString(16).padStart(32, '0'), (1001).toString(16).padStart(32, '0')).all();
    const approvedId = oldest.body.requests[0].id;
    assert.equal((await owner(`/api/members/requests/${approvedId}/reject`, 'POST', { expectedStatus: 'approved' })).status, 200);
    assert.equal((await search('approved-1@example.test')).body.requests[0].status, 'rejected');
    assert.equal((await owner(`/api/members/requests/${approvedId}/approve`, 'POST', { expectedStatus: 'rejected' })).status, 200);
    assert.equal((await search('approved-1@example.test')).body.requests[0].status, 'approved');
    const pendingId = (await search('pending-1001@example.test')).body.requests[0].id;
    assert.equal((await owner(`/api/members/requests/${pendingId}/approve`, 'POST', {})).status, 200);
    assert.equal((await search('pending-1001@example.test')).body.requests[0].status, 'approved');
    assert.deepEqual((await local.db.prepare("SELECT * FROM members WHERE id NOT IN (?,?) ORDER BY id").bind(approvedId, pendingId).all()).results, unchanged.results);
    const guest = memberClient(local.mf, '192.0.2.61');
    assert.equal((await guest('/api/members/requests?email=approved-1%40example.test')).status, 401);
    await signup(guest, 'ordinary@example.test');
    assert.equal((await guest('/api/members/requests?email=approved-1%40example.test')).status, 403);
    assert.equal((await guest(`/api/members/requests/${approvedId}/reject`, 'POST', { expectedStatus: 'approved' })).status, 403);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results, []);
  } finally { await local.mf.dispose(); }
});

test('configured owner requires the existing password; signup remains pending and queues a durable notice',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const owner=memberClient(local.mf,'192.0.2.1'),member=memberClient(local.mf,'192.0.2.2');
    const legacy=await local.db.prepare('SELECT * FROM event').first();
    assert.equal((await owner('/v/owner/api/bootstrap')).status,404);
    assert.equal((await owner('/api/members/signup','POST',{email:SUPERADMIN_EMAIL.toUpperCase(),password:MEMBER_PASSWORD})).body.code,'owner_signup_forbidden');
    assert.equal((await owner('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password:MEMBER_PASSWORD})).status,401);
    assert.equal(await local.db.prepare("SELECT id FROM members WHERE role='owner'").first(),null);
    const signed=await signup(member,' Member@Example.Test ');
    assert.equal(signed.body.member.email,'member@example.test');assert.equal(signed.body.member.status,'pending');
    assert.match(signed.body.member.workspaceSlug,/^[a-f0-9]{32}$/);
    assert.match(signed.headers.getSetCookie().find(v=>v.startsWith('__Host-byob_member=')),/HttpOnly; Secure; SameSite=Strict/);
    const row=await local.db.prepare('SELECT * FROM members WHERE id=?').bind(signed.body.member.id).first();
    assert.match(row.password_hash,/^scrypt\$16384\$16\$1\$/);assert.notEqual(row.password_hash,MEMBER_PASSWORD);
    assert.equal(await local.db.prepare("SELECT name FROM sqlite_master WHERE name=?").bind(`${row.namespace}_event`).first(),null);
    assert.equal((await member('/api/admin/state')).status,401);
    assert.equal((await member('/api/members/requests')).status,403);
    assert.equal((await member('/api/members/signup','POST',{email:row.email,password:'Different-password!'})).status,409);
    const outbox=await local.db.prepare('SELECT * FROM member_notice_outbox WHERE member_id=?').bind(row.id).first();
    assert.equal(outbox.email,row.email);assert.equal(outbox.sent_at,null);assert(outbox.attempts>=1);assert.equal(outbox.last_error,'delivery_failed');
    const authenticated=await ownerLogin(owner);assert.equal(authenticated.body.member.role,'owner');
    const requests=await owner('/api/members/requests');assert.equal(requests.body.requests.length,1);assert.equal(requests.body.requests[0].status,'pending');
    assert(!JSON.stringify(requests.body).includes('password_hash'));assert(!JSON.stringify(requests.body).includes(row.password_hash));
    assert.deepEqual(await local.db.prepare('SELECT * FROM event').first(),legacy);
    assert.equal((await owner('/api/members/requests/'+row.id+'/approve','POST',{}, {headers:{'X-Member-CSRF':''}})).status,403);
    assert.equal((await member('/api/members/session','DELETE',undefined,{headers:{Origin:'https://other.test'}})).status,403);
    assert.equal((await member('/api/members/session')).body.member.status,'pending');
  } finally {await local.mf.dispose();}
});

test('approval is conditional, personal passwords revoke all own sessions, and owner reset preserves members',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const owner=memberClient(local.mf,'192.0.2.10'),ownerTwo=memberClient(local.mf,'192.0.2.11');
    const member=memberClient(local.mf,'192.0.2.12'),memberTwo=memberClient(local.mf,'192.0.2.13'),rejected=memberClient(local.mf,'192.0.2.14');
    await ownerLogin(owner);await ownerLogin(ownerTwo);
    const signed=await signup(member),id=signed.body.member.id;
    const decisions=await Promise.all([owner(`/api/members/requests/${id}/approve`,'POST',{}),ownerTwo(`/api/members/requests/${id}/reject`,'POST',{})]);
    assert.equal(decisions.filter(v=>v.status===200).length,1);assert.equal(decisions.filter(v=>v.status===409).length,1);
    const decided=await local.db.prepare('SELECT status FROM members WHERE id=?').bind(id).first();
    // Use whichever concurrent decision won, then create a fresh pending member when rejection won.
    let approvedId=id;
    if(decided.status==='rejected') {
      const replacement=await signup(member,'approved@example.test');approvedId=replacement.body.member.id;
      assert.equal((await owner(`/api/members/requests/${approvedId}/approve`,'POST',{})).status,200);
    }
    const approved=await member('/api/members/session');assert.equal(approved.body.member.status,'approved');
    const address=approved.body.member.email;
    assert.equal((await member('/api/admin/state')).status,200);
    assert.equal((await memberTwo('/api/members/login','POST',{email:address,password:TEST_PASSWORD})).status,401);
    assert.equal((await memberTwo('/api/members/login','POST',{email:address,password:MEMBER_PASSWORD})).status,200);
    assert.equal((await member('/api/members/password','POST',{currentPassword:'wrong',newPassword:'Next-741'})).body.code,'invalid_current_password');
    const changed=await member('/api/members/password','POST',{currentPassword:MEMBER_PASSWORD,newPassword:'Next-741'});assert.equal(changed.status,200);
    assert.equal((await member('/api/members/session')).body.authenticated,false);
    assert.equal((await memberTwo('/api/members/session')).body.authenticated,false);
    assert.equal((await memberTwo('/api/admin/state')).status,401);
    assert.equal((await owner('/api/admin/state')).status,200);
    assert.equal((await member('/api/members/login','POST',{email:address,password:MEMBER_PASSWORD})).status,401);
    assert.equal((await member('/api/members/login','POST',{email:address,password:'Next-741'})).status,200);
    const denied=await signup(rejected,'rejected@example.test');
    assert.equal((await owner(`/api/members/requests/${denied.body.member.id}/reject`,'POST',{})).status,200);
    assert.equal((await rejected('/api/members/session')).body.authenticated,false);
    assert.equal((await rejected('/api/members/login','POST',{email:'rejected@example.test',password:MEMBER_PASSWORD})).body.member.status,'rejected');
    assert.equal((await rejected('/api/admin/state')).status,401);
    assert.equal((await owner('/api/members/password','POST',{currentPassword:TEST_PASSWORD,newPassword:'Changed-owner-password!'})).status,200);
    assert.equal((await ownerTwo('/api/members/session')).body.authenticated,false);
    assert.equal((await member('/api/admin/state')).status,200);
    assert.equal((await owner('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password:TEST_PASSWORD})).status,401);
    await ownerLogin(owner,'Changed-owner-password!');
    const logout=await member('/api/members/session','DELETE');assert.equal(logout.status,200);
    assert.equal((await member('/api/admin/state')).status,401);
  } finally {await local.mf.dispose();}
});

test('signup races preserve the first hash and rate limits fail closed',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const api=memberClient(local.mf,'192.0.2.20');
    const duplicates=await Promise.all([api('/api/members/signup','POST',{email:'race@example.test',password:MEMBER_PASSWORD}),api('/api/members/signup','POST',{email:'RACE@example.test',password:'Alternative-password!'})]);
    assert.deepEqual(duplicates.map(v=>v.status).sort(),[201,409]);
    assert.equal((await local.db.prepare("SELECT count(*) AS n FROM members WHERE email='race@example.test'").first()).n,1);
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM member_notice_outbox').first()).n,1);
    const attempt=()=>api('/api/members/login','POST',{email:'unknown@example.test',password:'Incorrect-password!'});
    for(let i=0;i<8;i++)assert.equal((await attempt()).status,401);
    assert.equal((await attempt()).status,429);
    assert.equal((await api('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password:TEST_PASSWORD},{headers:{Origin:''}})).status,403);
  } finally {await local.mf.dispose();}
  const unconfigured=await createApp({bindings:{MEMBERSHIP_REQUIRED:'true'}});
  try {
    const api=client(unconfigured.mf);
    assert.equal((await api('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password:TEST_PASSWORD})).status,503);
    assert.equal((await api('/api/admin/login','POST',{password:TEST_PASSWORD})).status,503);
  }
  finally {await unconfigured.mf.dispose();}
});

test('both additive membership migrations preserve legacy rows and enforce owner identity',async()=>{
  const migration=await readFile(new URL('../migrations/0002_members.sql',import.meta.url),'utf8');
  assert.equal(await readFile(new URL('../migrations-existing/0013_members.sql',import.meta.url),'utf8'),migration);
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(await readFile(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
    db.exec("INSERT INTO participants(id,name,name_key) VALUES('legacy','Legacy participant','legacy');INSERT INTO vote_history(id,revision,saved_at,snapshot) VALUES('old',0,'2026-01-01','{}')");
    const before=db.prepare("SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
    db.exec(migration);
    for(const row of before)assert.equal(db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(row.name).sql,row.sql);
    assert.equal(db.prepare('SELECT name FROM participants').get().name,'Legacy participant');
    assert.equal(db.prepare('SELECT snapshot FROM vote_history').get().snapshot,'{}');
    assert.throws(()=>db.exec("INSERT INTO members(id,email,role,status,workspace_slug,created_at) VALUES('pretend','evil@example.test','owner','approved','owner',0)"),/CHECK/);
    assert.throws(()=>db.exec("INSERT INTO member_sessions(token_hash,member_id,credential_version,csrf_token,expires_at) VALUES('fake','owner','fake','fake',1)"),/member_credential_changed/);
  } finally {db.close();}
});

test('the owner suspends and restores members without breaking their polls, ballots or share links',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const owner=memberClient(local.mf,'192.0.2.30'),member=memberClient(local.mf,'192.0.2.31'),denied=memberClient(local.mf,'192.0.2.32');
    const guest=client(local.mf),late=client(local.mf);
    await ownerLogin(owner);
    const id=(await signup(member,'host@example.test')).body.member.id,deniedId=(await signup(denied,'denied@example.test')).body.member.id;
    const decide=(target,action,expectedStatus,api=owner)=>api(`/api/members/requests/${target}/${action}`,'POST',expectedStatus===undefined?{}:{expectedStatus});
    const statuses=async()=>Object.fromEntries((await owner('/api/members/requests')).body.requests.map(row=>[row.id,row.status]));
    assert.equal((await decide(id,'approve')).status,200);assert.equal((await decide(deniedId,'reject')).status,200);
    assert.equal((await member('/api/members/session')).body.member.status,'approved');
    const poll=(await member('/api/members/polls','POST',{title:'Kept poll',requestId:'kept-poll-request'})).body.poll,base=`/v/${poll.slug}/api`;
    const wine=(await member(base+'/admin/candidates','POST',{name:'Kept wine',requestId:'kept-wine-request',revision:0})).body.candidate;
    assert.equal((await member(base+'/admin/activities/byob/state','POST',{action:'open',revision:0})).status,200);
    const share=new URL((await member(base+'/admin/state')).body.participantUrl).pathname+'/api';
    const defaultShare=new URL((await member('/api/admin/state')).body.participantUrl).pathname+'/api';
    assert.equal((await guest(share+'/session','POST',{name:'Guest'})).status,200);
    // A bare decision still only settles pending sign-ups; other moves must name the status the owner saw.
    assert.equal((await decide(id,'reject')).body.code,'request_changed');
    assert.equal((await decide(id,'approve','rejected')).body.code,'request_changed');
    for(const [action,expectedStatus] of [['reject','rejected'],['approve','approved'],['reject','suspended'],['reject',1]])assert.equal((await decide(id,action,expectedStatus)).status,400);
    assert.equal((await decide('owner','reject','approved')).status,404);
    assert.equal((await decide(deniedId,'approve','rejected',member)).status,403);
    assert.deepEqual(await statuses(),{[id]:'approved',[deniedId]:'rejected'});
    assert.equal((await member('/api/members/session')).body.member.status,'approved');
    assert.equal((await decide(id,'reject','approved')).status,200);
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM member_sessions WHERE member_id=?').bind(id).first()).n,0);
    assert.equal((await member('/api/members/session')).body.authenticated,false);
    assert.equal((await member(base+'/admin/state')).status,401);
    assert.equal((await member('/api/members/login','POST',{email:'host@example.test',password:MEMBER_PASSWORD})).body.member.status,'rejected');
    assert.equal((await member(base+'/admin/state')).status,401);
    assert.equal((await member('/api/members/polls','POST',{title:'Blocked',requestId:'blocked-poll-request'})).status,403);
    assert.equal((await owner(base+'/admin/state')).status,403);
    // Guests keep using the suspended host's poll through every address they were given.
    assert.equal((await guest(share+'/bootstrap')).body.participant.name,'Guest');
    assert.equal((await guest(share+'/activities/byob/answer','PUT',{ranking:[wine.id],revision:0})).status,200);
    assert.equal((await late(base+'/session','POST',{name:'Late guest'})).status,200);
    assert.equal((await late(defaultShare+'/bootstrap')).status,200);
    assert.equal((await late(`/v/${id}/api/bootstrap`)).status,200);
    // A sign-up that was never approved has no workspace to open.
    assert.equal((await late(`/v/${deniedId}/api/bootstrap`)).status,404);
    assert.equal(await local.db.prepare('SELECT name FROM sqlite_master WHERE name=?').bind(`m_${deniedId}_event`).first(),null);
    assert.equal((await decide(id,'approve','rejected')).status,200);
    assert.equal((await member('/api/members/session')).body.member.status,'approved');
    const restored=(await member(base+'/admin/state')).body;
    assert.equal(restored.submittedCount,1);assert.deepEqual(restored.participants.map(person=>person.name),['Guest','Late guest']);
    assert.equal((await decide(deniedId,'approve','rejected')).status,200);
    assert.equal((await denied('/api/members/login','POST',{email:'denied@example.test',password:MEMBER_PASSWORD})).body.member.status,'approved');
    assert.equal((await denied('/api/admin/state')).status,200);
    assert.deepEqual(await statuses(),{[id]:'approved',[deniedId]:'approved'});
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  } finally {await local.mf.dispose();}
});

test('wrong passwords from one network cannot lock a member out, while guesses spread across networks are capped',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const victim=memberClient(local.mf,'192.0.2.40'),attacker=memberClient(local.mf,'192.0.2.41');
    await signup(victim,'victim@example.test');
    const wrong=(api,email)=>api('/api/members/login','POST',{email,password:'Incorrect-password!'});
    for(let i=0;i<8;i++)assert.equal((await wrong(attacker,'victim@example.test')).status,401);
    for(let i=0;i<3;i++)assert.equal((await wrong(attacker,' VICTIM@example.test ')).status,429);
    assert.equal((await victim('/api/members/login','POST',{email:'victim@example.test',password:MEMBER_PASSWORD})).status,200);
    for(let network=0;network<5;network++){
      const api=memberClient(local.mf,`198.51.100.${network}`);
      for(let i=0;i<8;i++)assert.equal((await wrong(api,'spread@example.test')).status,401,`network ${network} attempt ${i}`);
    }
    assert.equal((await wrong(memberClient(local.mf,'198.51.100.9'),'spread@example.test')).status,429);
    assert.equal((await wrong(memberClient(local.mf,'198.51.100.9'),'unrelated@example.test')).status,401);
  } finally {await local.mf.dispose();}
});

test('new passwords need eight characters at sign-up while an older short password still signs in',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const api=memberClient(local.mf,'192.0.2.45');
    for(const password of ['1234567','seven77']){
      const short=await api('/api/members/signup','POST',{email:'short@example.test',password});
      assert.equal(short.status,400);assert.deepEqual(short.body,{error:'비밀번호는 8자 이상으로 입력해 주세요.',code:'password_too_short'});
    }
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM members').first()).n,0);
    const signed=await signup(api,'short@example.test','12345678');
    // An account from before this rule keeps its one-character password.
    await local.db.prepare('UPDATE members SET password_hash=? WHERE id=?').bind(await hashPassword('8'),signed.body.member.id).run();
    assert.equal((await api('/api/members/login','POST',{email:'short@example.test',password:'12345678'})).status,401);
    assert.equal((await api('/api/members/login','POST',{email:'short@example.test',password:'8'})).status,200);
  } finally {await local.mf.dispose();}
});

test('a signed-in password change needs eight new characters and leaves the password and session alone when refused',async()=>{
  const local=await createApp({bindings:{SUPERADMIN_EMAIL}});
  try {
    const member=memberClient(local.mf,'192.0.2.46'),owner=memberClient(local.mf,'192.0.2.47');
    const signed=await signup(member);await ownerLogin(owner);
    for(const [api,currentPassword] of [[member,MEMBER_PASSWORD],[owner,TEST_PASSWORD]]){
      const short=await api('/api/members/password','POST',{currentPassword,newPassword:'1234567'});
      assert.equal(short.status,400);assert.deepEqual(short.body,{error:'비밀번호는 8자 이상으로 입력해 주세요.',code:'password_too_short'});
      assert.equal((await api('/api/members/session')).body.authenticated,true);
    }
    assert.equal((await memberClient(local.mf,'192.0.2.48')('/api/members/login','POST',{email:'member@example.test',password:MEMBER_PASSWORD})).status,200);
    assert.equal((await memberClient(local.mf,'192.0.2.48')('/api/members/login','POST',{email:SUPERADMIN_EMAIL,password:TEST_PASSWORD})).status,200);
    // The current password is not measured: an account from before this rule can still replace its one-character password.
    await local.db.prepare('UPDATE members SET password_hash=? WHERE id=?').bind(await hashPassword('8'),signed.body.member.id).run();
    assert.equal((await member('/api/members/password','POST',{currentPassword:'8',newPassword:'12345678'})).status,200);
    assert.equal((await member('/api/members/login','POST',{email:'member@example.test',password:'12345678'})).status,200);
  } finally {await local.mf.dispose();}
});
