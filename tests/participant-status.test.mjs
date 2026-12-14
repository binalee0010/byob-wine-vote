import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { createApp,client,TEST_PASSWORD } from './harness.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const state=async admin=>{const response=await admin('/api/admin/state');assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
async function login(admin){assert.equal((await admin('/api/admin/login','POST',{password:TEST_PASSWORD})).status,200);}
async function addWine(admin){const response=await admin('/api/admin/candidates','POST',{name:'Aggregate candidate',requestId:'aggregate-candidate',revision:0});assert.equal(response.status,200);return response.body.candidate.id;}
function assertHostPrivacy(value){
  if(!value || typeof value!=='object')return;
  for(const [key,child] of Object.entries(value)){
    assert(!['ranking','payload','ballots','voters','choices'].includes(key),`Host response leaked ${key}`);
    assertHostPrivacy(child);
  }
}

test('bootstrap skips candidate reads and invalidates detail even when an edit is undone between polls', async () => {
  const { mf, db } = await createApp();
  try {
    const admin = client(mf), person = client(mf);
    await login(admin); const id = await addWine(admin);
    const change = action => admin('/api/admin/activities/byob/state', 'POST', { action, revision: 0, expectedResultVisibility: 'private' });
    assert.equal((await change('open')).status, 200);
    const joined = await person('/api/session', 'POST', { name: 'Polling guest' });
    const cookie = joined.headers.get('set-cookie').split(';')[0];
    assert.equal((await person('/api/activities/byob/answer', 'PUT', { revision: 0, ranking: [id] })).status, 200);
    const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
    const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    const queries = [];
    const DB = { prepare(sql) { queries.push(sql); return db.prepare(sql); } };
    const poll = async () => {
      const response = await worker.fetch(new Request('https://vote.test/api/bootstrap', { headers: { Cookie: cookie } }), { DB });
      assert.equal(response.status, 200);
      return (await response.json()).participant;
    };
    const initial = await poll(); assert.match(initial.detailVersion, /^[a-f0-9]{64}$/);
    assert.match(initial.ballotVersion, /^[a-f0-9]{64}$/);
    await client(mf)('/api/session', 'POST', { name: 'Another guest' });
    assert.deepEqual(await poll(), initial);
    assert.equal((await change('close')).status, 200);
    for (const name of ['Corrected', 'Aggregate candidate'])
      assert.equal((await admin('/api/admin/candidates/' + id, 'PATCH', { name, revision: 0 })).status, 200);
    assert.equal((await change('open')).status, 200);
    const edited = await poll();
    assert.notEqual(edited.detailVersion, initial.detailVersion); assert.deepEqual(await poll(), edited);
    assert.equal(edited.ballotVersion, initial.ballotVersion);
    assert.equal((await person('/api/activities/byob')).body.ballotVersion, initial.ballotVersion);
    assert.doesNotMatch(queries.join('\n'), /\bcandidates\b/i);
  } finally { await mf.dispose(); }
});

test('entry and name change attempts use separate limits on the same network', async () => {
  const { mf, db } = await createApp();
  try {
    const guest = client(mf);
    assert.equal((await guest('/api/session', 'POST', { name: 'Guest' })).status, 200);
    await db.prepare('UPDATE login_attempts SET attempts=120').run();
    assert.equal((await guest('/api/session', 'POST', { name: 'Guest' })).status, 429);
    assert.equal((await guest('/api/session', 'PATCH', { name: 'New name' })).status, 200);
    const rows = (await db.prepare('SELECT attempts FROM login_attempts ORDER BY attempts').all()).results;
    assert.deepEqual(rows.map(row => row.attempts), [1, 121]);
  } finally { await mf.dispose(); }
});

test('free entry records joined names and submitted flags, preserves duplicate identity, hides choices and retires roster writes',async()=>{
  const local=await createApp();
  try{
    const admin=client(local.mf),first=client(local.mf),duplicate=client(local.mf),second=client(local.mf),anon=client(local.mf);
    await login(admin);const wine=await addWine(admin);
    assert.deepEqual((await state(admin)).participants,[]);
    const names=await Promise.all([first('/api/session','POST',{name:'  Same   Person  '}),duplicate('/api/session','POST',{name:'same person'})]);
    assert(names.every(response=>response.status===200));assert.equal(names[0].body.participant.id,names[1].body.participant.id);
    const firstId=names[0].body.participant.id;
    const joined=await second('/api/session','POST',{name:'Second person'});assert.equal(joined.status,200);
    let current=await state(admin);assert.equal(current.participants.length,2);assert.equal(current.submittedCount,0);
    assert(current.participants.every(person=>person.submitted.byob===false));assertHostPrivacy(current);
    assert.equal((await admin('/api/admin/activities/byob/state','POST',{action:'open',revision:0})).status,200);
    assert.equal((await first('/api/activities/byob/answer','PUT',{ranking:[wine],revision:0})).status,200);
    current=await state(admin);assert.equal(current.submittedCount,1);
    assert.equal(current.participants.find(person=>person.id===firstId).submitted.byob,true);
    assert.equal(current.participants.find(person=>person.id===joined.body.participant.id).submitted.byob,false);
    assert.deepEqual(current.answers,{byob:[{participantId:firstId}]});assertHostPrivacy(current);
    assert.equal((await admin('/api/activities/byob')).status,401);
    assert.deepEqual((await duplicate('/api/activities/byob')).body.mine,{ranking:[wine]});
    const before=(await local.db.prepare('SELECT * FROM participants ORDER BY id').all()).results;
    for(const [path,method,data] of [
      ['/api/admin/participants','POST',{names:['Forbidden admin import']}],
      ['/api/admin/participants','DELETE',{confirm:'delete',expectedRosterRevision:current.rosterRevision}],
      [`/api/admin/participants/${firstId}`,'PATCH',{name:'Forbidden rename'}],
      [`/api/admin/participants/${firstId}`,'DELETE',{confirm:'delete'}]
    ]){const response=await admin(path,method,data);assert.equal(response.status,410);assert.equal(response.body.code,'roster_read_only');}
    assert.deepEqual((await local.db.prepare('SELECT * FROM participants ORDER BY id').all()).results,before);
    assert.equal((await admin('/api/admin/settings','PATCH',{event:{participationMode:'restricted'}})).status,400);
    assert.equal((await admin('/api/admin/settings','PATCH',{event:{participationMode:'open'}})).status,200);
    assert.equal((await first('/api/session','DELETE')).status,200);
    await local.db.prepare("UPDATE sessions SET expires_at=0 WHERE role='participant'").run();
    assert.equal((await anon('/api/session','POST',{name:'Third person'})).status,200);
    assert.equal((await state(admin)).participants.length,3);assert.equal((await state(admin)).submittedCount,1);
    assert.equal((await admin('/api/admin/activities/byob/state','POST',{action:'close',revision:0,expectedResultVisibility:'private'})).status,200);
    current=await state(admin);
    assertHostPrivacy(current.byobResults);
    assert.equal((await admin('/api/admin/history','POST',{expectedRevision:0,expectedRosterRevision:current.rosterRevision})).status,404);
    assert.equal((await admin('/api/admin/activities/byob/reset','POST',{confirm:'reset',expectedRevision:0,expectedRosterRevision:current.rosterRevision,expectedSubmittedCount:current.submittedCount})).status,200);
    current=await state(admin);assert.deepEqual(current.participants,[]);assert.equal(current.submittedCount,0);
    assert.equal((await admin('/api/admin/reset-all','POST',{confirm:'reset-all',expectedRevision:1,expectedRosterRevision:current.rosterRevision,expectedCandidateCount:current.candidates.length,expectedCandidateVersion:current.candidateVersion,expectedSubmittedCount:current.submittedCount})).status,200);
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM participant_entries').first()).n,0);
    assert.deepEqual((await state(admin)).participants,[]);
    assert.equal((await admin('/api/admin/history')).status,404);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await local.mf.dispose();}
});

test('failed participant-session creation rolls back the new name and preserves the previously active name',async()=>{
  const local=await createApp();
  try{
    const person=client(local.mf);
    const joined=await person('/api/session','POST',{name:'Previously joined'});assert.equal(joined.status,200);
    const before={participants:(await local.db.prepare('SELECT * FROM participants').all()).results,sessions:(await local.db.prepare('SELECT * FROM sessions').all()).results,entries:(await local.db.prepare('SELECT * FROM participant_entries').all()).results};
    await local.db.prepare("CREATE TRIGGER synthetic_session_failure BEFORE INSERT ON sessions WHEN NEW.role='participant' BEGIN SELECT RAISE(ABORT,'synthetic_failure'); END").run();
    assert.equal((await person('/api/session','POST',{name:'Must not appear'})).status,500);
    assert.deepEqual((await local.db.prepare('SELECT * FROM participants').all()).results,before.participants);
    assert.deepEqual((await local.db.prepare('SELECT * FROM sessions').all()).results,before.sessions);
    assert.deepEqual((await local.db.prepare('SELECT * FROM participant_entries').all()).results,before.entries);
    assert.equal((await person('/api/bootstrap')).body.participant.id,joined.body.participant.id);
    await local.db.prepare('DROP TRIGGER synthetic_session_failure').run();
    assert.equal((await person('/api/session','POST',{name:'Now joined'})).status,200);
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM participant_entries').first()).n,2);
  }finally{await local.mf.dispose();}
});

test('additive migration identifies surviving legacy join evidence without rewriting rosters, restricted settings or other activities',async()=>{
  const migration=await readFile(new URL('../migrations/0006_participant_entries.sql',import.meta.url),'utf8');
  assert.equal(await readFile(new URL('../migrations-existing/0017_participant_entries.sql',import.meta.url),'utf8'),migration);
  const local=await createApp({legacy:true});
  try{
    const admin=client(local.mf);await login(admin);const wine=await addWine(admin);
    await local.db.prepare('DROP TRIGGER participant_session_entry').run();await local.db.prepare('DROP TABLE participant_entries').run();
    const oldToken='3'.repeat(64);
    await local.db.batch([
      ...['never','expired','voted','other','old-cookie'].map(id=>local.db.prepare('INSERT INTO participants VALUES(?,?,?)').bind(id,`Legacy ${id}`,`legacy ${id}`)),
      local.db.prepare("INSERT INTO sessions VALUES('expired-session','participant','expired',0,NULL)"),
      local.db.prepare("INSERT INTO sessions VALUES(?,'participant','old-cookie',?,NULL)").bind(digest(oldToken),Date.now()+3600000),
      local.db.prepare("UPDATE event SET participation_mode='restricted'"),
      local.db.prepare("UPDATE activities SET status='open',started_at='legacy-start' WHERE id='byob'"),
      local.db.prepare("INSERT INTO answers VALUES('byob','voted',?,'legacy-time')").bind(JSON.stringify({ranking:[wine]})),
      local.db.prepare("UPDATE activities SET status='open',started_at='legacy-start',actual=100 WHERE id='price'"),
      local.db.prepare("INSERT INTO answers VALUES('price','other','{\"price\":100}','legacy-time')")
    ]);
    const tables=['participants','sessions','answers','event','activities','candidates','vote_history'];
    const dump=async()=>Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await local.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));
    const before=await dump();
    for(const statement of migration.split(/;\s*(?:\r?\n|$)/).map(value=>value.trim()).filter(Boolean))await local.db.prepare(statement).run();
    assert.deepEqual(await dump(),before);
    assert.deepEqual((await local.db.prepare('SELECT participant_id FROM participant_entries ORDER BY participant_id').all()).results.map(row=>row.participant_id),['expired','old-cookie','voted']);
    let current=await state(admin);assert.equal(current.event.participationMode,'open');assert.equal(current.submittedCount,1);assertHostPrivacy(current);
    assert.deepEqual(new Set(current.participants.map(person=>person.id)),new Set(['expired','old-cookie','voted']));
    assert.equal(current.participants.find(person=>person.id==='voted').submitted.byob,true);
    assert.equal((await client(local.mf,`__Host-byob_participant=${oldToken}`)('/api/bootstrap')).body.participant.id,'old-cookie');
    const newcomer=client(local.mf);assert.equal((await newcomer('/api/session','POST',{name:'Not preregistered'})).status,200);
    assert.equal((await newcomer('/api/session','POST',{name:'Legacy never'})).body.participant.id,'never');
    current=await state(admin);assert.equal(current.participants.length,5);assert(!current.participants.some(person=>person.id==='other'));
    assert.equal((await local.db.prepare('SELECT participation_mode FROM event').first()).participation_mode,'restricted');
    assert.deepEqual((await local.db.prepare("SELECT * FROM answers WHERE activity_id<>'byob'").all()).results,before.answers.filter(row=>row.activity_id!=='byob'));
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await local.mf.dispose();}
});

for(const legacy of [false,true])test(`a participant renames in place and keeps the same ballot, session and roster entry (${legacy?'legacy':'fresh'})`,async()=>{
  const local=await createApp({legacy});
  try{
    const admin=client(local.mf),person=client(local.mf),other=client(local.mf),anon=client(local.mf);
    await login(admin);const wine=await addWine(admin);
    const joined=await person('/api/session','POST',{name:'Old name'});assert.equal(joined.status,200);const id=joined.body.participant.id;
    assert.equal((await other('/api/session','POST',{name:'Taken name'})).status,200);
    assert.equal((await admin('/api/admin/activities/byob/state','POST',{action:'open',revision:0})).status,200);
    assert.equal((await person('/api/activities/byob/answer','PUT',{ranking:[wine],revision:0})).status,200);
    const tables=['participants','sessions','participant_entries','participant_round_entries','answers'];
    const dump=async()=>Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await local.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));
    const before=await state(admin),stored=await dump();
    const unauthenticated=await anon('/api/session','PATCH',{name:'No session'});assert.equal(unauthenticated.status,401);assert.equal(unauthenticated.body.code,'unauthorized');
    assert.equal((await person('/api/session','PATCH',{name:'Cross site'},{headers:{Origin:'https://evil.test'}})).status,403);
    for(const name of ['','   ','x'.repeat(81),5,undefined])assert.equal((await person('/api/session','PATCH',{name})).status,400);
    const taken=await person('/api/session','PATCH',{name:'  taken   NAME '});
    assert.equal(taken.status,409);assert.deepEqual(taken.body,{error:'이미 있는 이름입니다. 그 이름으로 참여하려면 로그아웃한 뒤 다시 입장해 주세요.',code:'name_taken'});
    assert.deepEqual(await state(admin),before);assert.deepEqual(await dump(),stored);
    // A form that was showing another participant renames nobody; the participant the screen names is renamed as before.
    const otherId=(await other('/api/bootstrap')).body.participant.id;
    const stale=await person('/api/session','PATCH',{name:'Wrong target',expectedParticipantId:otherId});
    assert.equal(stale.status,409);assert.equal(stale.body.code,'participant_changed');assert.deepEqual(await dump(),stored);
    assert.equal((await person('/api/session','PATCH',{name:'Wrong target',expectedParticipantId:5})).status,400);assert.deepEqual(await dump(),stored);
    const renamed=await person('/api/session','PATCH',{name:'  New   name ',expectedParticipantId:id});
    assert.equal(renamed.status,200);assert.deepEqual(renamed.body,{participant:{id,name:'New name'}});assert.equal(renamed.headers.get('set-cookie'),null);
    const after=await state(admin);
    assert.equal(after.submittedCount,1);assert.deepEqual(after.byobResults,before.byobResults);assert.deepEqual(after.answers,before.answers);
    assert.deepEqual(after.participants.map(row=>row.name).sort(),['New name','Taken name']);
    assert.deepEqual(after.participants.find(row=>row.id===id),{id,name:'New name',submitted:{byob:true}});
    assert.deepEqual(await dump(),{...stored,participants:stored.participants.map(row=>row.id===id?{...row,name:'New name',name_key:'new name'}:row)});
    const {draftSessionKey,detailVersion,ballotVersion,...bootstrapped}=(await person('/api/bootstrap')).body.participant;
    assert.match(ballotVersion,/^[a-f0-9]{64}$/);
    assert.match(detailVersion,/^[a-f0-9]{64}$/);
    assert.match(draftSessionKey,/^[a-f0-9]{64}$/);assert.deepEqual(bootstrapped,{id,name:'New name',submitted:{byob:true},appliedSubmissionId:null,sessionSubmission:null});
    assert.deepEqual((await person('/api/activities/byob')).body.mine,{ranking:[wine]});
    // The same normalized name only updates how it is written.
    const recased=await person('/api/session','PATCH',{name:'NEW name'});assert.equal(recased.status,200);assert.deepEqual(recased.body,{participant:{id,name:'NEW name'}});
    assert.equal((await state(admin)).participants.length,2);
    // Another device still shares the participant by entering the current name.
    assert.equal((await client(local.mf)('/api/session','POST',{name:'new name'})).body.participant.id,id);
    assert.equal((await admin('/api/admin/activities/byob/state','POST',{action:'close',revision:0,expectedResultVisibility:'private'})).status,200);
    assert.equal((await person('/api/session','PATCH',{name:'After close'})).status,200);
    const closed=await state(admin);assert.equal(closed.submittedCount,1);assert.deepEqual(closed.byobResults,before.byobResults);
    // After closing, only people who entered this round may act, exactly as when entering a name.
    await local.db.prepare('DELETE FROM participant_round_entries WHERE participant_id=?').bind(id).run();
    const outsider=await person('/api/session','PATCH',{name:'Not entered'});
    assert.equal(outsider.status,403);assert.deepEqual(outsider.body,{error:'이 투표에 참여한 이름으로 입장해 주세요.',code:'participant_not_entered'});
    assert.equal((await local.db.prepare('SELECT name FROM participants WHERE id=?').bind(id).first()).name,'After close');
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM participants').first()).n,2);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await local.mf.dispose();}
});

for(const mode of ['fresh','legacy','member poll'])test(`renaming to a name an earlier round left behind continues as that participant instead of adding a second ballot (${mode})`,async()=>{
  const member=mode==='member poll',local=await createApp(member?{bindings:{SUPERADMIN_EMAIL:'owner@example.test'}}:{legacy:mode==='legacy'});
  try{
    let admin=client(local.mf),base='/api',prefix='';
    if(member){
      const api=admin;let csrf='';
      admin=async(path,method='GET',data,options={})=>{
        const response=await api(path,method,data,{...options,headers:{...(csrf?{'X-Member-CSRF':csrf}:{}),...options.headers}});
        if(response.body && 'csrfToken' in response.body)csrf=response.body.csrfToken;
        return response;
      };
      assert.equal((await admin('/api/members/login','POST',{email:'owner@example.test',password:TEST_PASSWORD})).status,200);
      const poll=(await admin('/api/members/polls','POST',{title:'Reused poll',requestId:'reused-poll-1'})).body.poll;
      base=`/v/${poll.slug}/api`;prefix=`m_${poll.slug}_`;
    }else await login(admin);
    const host=(path,method,data)=>admin(base+'/admin'+path,method,data);
    const roster=async()=>{const response=await host('/state');assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
    const rows=async(table,where='1=1')=>(await local.db.prepare(`SELECT * FROM ${prefix}${table} WHERE ${where} ORDER BY rowid`).all()).results;
    const enter=async name=>{const api=client(local.mf),response=await api(base+'/session','POST',{name});assert.equal(response.status,200,JSON.stringify(response.body));return {api,id:response.body.participant.id};};
    const rename=(person,name)=>person.api(base+'/session','PATCH',{name});
    const act=async(action,revision)=>assert.equal((await host('/activities/byob/state','POST',{action,revision,expectedResultVisibility:'private'})).status,200);
    const addWine=async revision=>{const response=await host('/candidates','POST',{name:'Wine',requestId:`wine-request-${revision}`,revision});assert.equal(response.status,200,JSON.stringify(response.body));return response.body.candidate.id;};
    const vote=(person,wine,expectedParticipantId)=>person.api(base+'/activities/byob/answer','PUT',{ranking:[wine],revision:2,...(expectedParticipantId?{expectedParticipantId}:{})});
    const held=async id=>Object.fromEntries(await Promise.all(['sessions','participant_entries','participant_round_entries','answers'].map(async table=>[table,(await rows(table,`participant_id='${id}'`)).length])));

    // Earlier rounds: the names enter, a wine reset keeps their revision 0 entries, then a round is voted, closed and its records reset.
    await addWine(0);
    const minsu=await enter('Minsu'),typo=await enter('Minsyu'),spare=await enter('Spare');
    assert.equal((await host('/candidates/reset','POST',{confirm:'reset-wines',revision:0,expectedCandidateCount:1,expectedCandidateVersion:(await roster()).candidateVersion})).status,200);
    const wine=await addWine(1);await act('open',1);
    assert.equal((await minsu.api(base+'/activities/byob/answer','PUT',{ranking:[wine],revision:1})).status,200);
    await act('close',1);
    assert.equal((await host('/activities/byob/reset','POST',{confirm:'reset',expectedRevision:1,expectedRosterRevision:(await roster()).rosterRevision,expectedSubmittedCount:1})).status,200);
    assert.deepEqual((await roster()).participants,[]);

    // This round the same person enters with a typo on two devices, votes, and corrects the name.
    const guest=await enter('Minsyu'),tablet=await enter('minsyu'),active=await enter('Active');
    assert.equal(guest.id,typo.id);assert.equal(tablet.id,typo.id);
    await act('open',2);
    assert.equal((await vote(guest,wine)).status,200);assert.equal((await vote(active,wine)).status,200);
    const earlierRecords=async()=>({entries:await rows('participant_round_entries','revision<2'),archive:await rows('vote_history')});
    const before=await roster(),kept=await earlierRecords();
    const draftKeys=await Promise.all([guest,tablet].map(async device=>(await device.api(base+'/bootstrap')).body.participant.draftSessionKey));
    assert.notEqual(draftKeys[0],draftKeys[1]);
    assert.equal(kept.entries.length,3);
    assert.deepEqual(before.participants.map(row=>row.name),['Active','Minsyu']);assert.equal(before.submittedCount,2);
    // A name someone uses in this round is still refused.
    const taken=await rename(guest,'active');assert.equal(taken.status,409);assert.equal(taken.body.code,'name_taken');
    const merged=await rename(guest,' MINSU ');
    assert.equal(merged.status,200,JSON.stringify(merged.body));assert.deepEqual(merged.body,{participant:{id:minsu.id,name:'MINSU'}});assert.equal(merged.headers.get('set-cookie'),null);
    const after=await roster();
    assert.deepEqual(after.participants,[{id:active.id,name:'Active',submitted:{byob:true}},{id:minsu.id,name:'MINSU',submitted:{byob:true}}]);
    assert.equal(after.submittedCount,2);assert.deepEqual(after.byobResults,before.byobResults);assert(after.rosterRevision>before.rosterRevision);
    assert.deepEqual(await earlierRecords(),kept);
    // The typo row stays with only its earlier entry; this round's entry, ballot and both devices' sessions moved.
    assert.deepEqual(await rows('participants',`id='${typo.id}'`),[{id:typo.id,name:'Minsyu',name_key:'minsyu'}]);
    assert.deepEqual(await held(typo.id),{sessions:0,participant_entries:0,participant_round_entries:1,answers:0});
    assert.deepEqual(await held(minsu.id),{sessions:2,participant_entries:1,participant_round_entries:2,answers:1});
    for(const [index,device] of [guest,tablet].entries()){
      const {draftSessionKey,detailVersion,ballotVersion,...bootstrapped}=(await device.api(base+'/bootstrap')).body.participant;
      assert.equal((await device.api(base+'/activities/byob')).body.ballotVersion,ballotVersion);
      assert.match(detailVersion,/^[a-f0-9]{64}$/);
      assert.match(draftSessionKey,/^[a-f0-9]{64}$/);assert.equal(draftSessionKey,draftKeys[index]);
      assert.deepEqual(bootstrapped,{id:minsu.id,name:'MINSU',submitted:{byob:true},appliedSubmissionId:null,sessionSubmission:null});
    }
    assert.deepEqual((await guest.api(base+'/activities/byob')).body.mine,{ranking:[wine]});
    assert.equal((await vote(tablet,wine,typo.id)).body.code,'participant_changed');
    assert.equal((await vote(tablet,wine,minsu.id)).status,200);
    // Entering the corrected name again is the same participant, so no second ballot can appear.
    const again=await enter('minsu');assert.equal(again.id,minsu.id);assert.equal((await vote(again,wine)).status,200);
    const revoted=await roster();assert.equal(revoted.submittedCount,2);assert.deepEqual(revoted.byobResults,before.byobResults);assert.equal(revoted.participants.length,2);

    // After closing a ballot can no longer change hands, so a voter is refused; someone without a ballot still continues.
    const idle=await enter('Idle');await act('close',2);
    const stored=async()=>Object.fromEntries(await Promise.all(['participants','sessions','participant_entries','participant_round_entries','answers'].map(async table=>[table,await rows(table)])));
    const closed=await stored(),refused=await rename(active,'spare');
    assert.equal(refused.status,409);assert.equal(refused.body.code,'rename_closed');assert.deepEqual(await stored(),closed);
    assert.deepEqual((await rename(idle,'spare')).body,{participant:{id:spare.id,name:'spare'}});
    const final=await roster();
    assert.deepEqual(final.participants.map(row=>row.name),['Active','MINSU','spare']);assert.equal(final.submittedCount,2);assert.deepEqual(final.byobResults,before.byobResults);
    assert.deepEqual(await earlierRecords(),kept);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await local.mf.dispose();}
});

test('after closing, a voter asking for a name an earlier round left behind is told it cannot be done, while a name in use is still taken',async()=>{
  const local=await createApp();
  try{
    const admin=client(local.mf);await login(admin);const wine=await addWine(admin);
    const act=async(action,revision)=>assert.equal((await admin('/api/admin/activities/byob/state','POST',{action,revision,expectedResultVisibility:'private'})).status,200);
    const enter=async name=>{const api=client(local.mf);assert.equal((await api('/api/session','POST',{name})).status,200);return api;};
    await enter('Earlier');await act('open',0);await act('close',0);
    assert.equal((await admin('/api/admin/activities/byob/reset','POST',{confirm:'reset',expectedRevision:0,expectedRosterRevision:1,expectedSubmittedCount:0})).status,200);
    const voter=await enter('Voter');await enter('Present');await act('open',1);
    assert.equal((await voter('/api/activities/byob/answer','PUT',{ranking:[wine],revision:1})).status,200);
    await act('close',1);
    const dump=async()=>Object.fromEntries(await Promise.all(['participants','sessions','participant_entries','participant_round_entries','answers'].map(async table=>[table,(await local.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));
    const stored=await dump(),refused=await voter('/api/session','PATCH',{name:'earlier'});
    assert.equal(refused.status,409);assert.deepEqual(refused.body,{error:'마감된 투표에서는 이전 회차에 쓰던 이름으로 바꿀 수 없습니다.',code:'rename_closed'});
    const taken=await voter('/api/session','PATCH',{name:'present'});assert.equal(taken.status,409);assert.equal(taken.body.code,'name_taken');
    assert.deepEqual(await dump(),stored);
    // Entering under that name is refused as well, which is why this voter is not told to sign out and enter again.
    assert.equal((await client(local.mf)('/api/session','POST',{name:'earlier'})).body.code,'participant_not_entered');
  }finally{await local.mf.dispose();}
});
