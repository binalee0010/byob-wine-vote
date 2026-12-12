import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { client, createApp, TEST_PASSWORD, photo, PNG } from './harness.mjs';

const bindings={SUPERADMIN_EMAIL:'owner@example.test'};
function memberClient(mf){const request=client(mf);let csrf='';return async(path,method='GET',data,options={})=>{const response=await request(path,method,data,{...options,headers:{'x-member-csrf':csrf,...options.headers}});if(response.body?.csrfToken)csrf=response.body.csrfToken;return response;};}
const login=owner=>owner('/api/members/login','POST',{email:bindings.SUPERADMIN_EMAIL,password:TEST_PASSWORD});
async function workerModule(){const bundle=await build({entryPoints:['worker/index.ts'],bundle:true,write:false,format:'esm',platform:'node',external:['node:*'],loader:{'.sql':'text'}});return (await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)).default;}

test('route errors preserve known statuses and only log safe categories for unexpected failures', async () => {
  const worker = await workerModule();
  const request = new Request('https://vote.test/v/' + 'a'.repeat(32) + '/api/bootstrap?email=private@example.test');
  const logs = [], previous = console.error;
  console.error = (...args) => logs.push(args);
  try {
    const missing = await worker.fetch(request, { ...bindings, DB: { prepare: () => ({ first: async () => null }) } });
    assert.equal(missing.status, 503);
    assert.equal((await missing.json()).code, 'members_unconfigured');
    const failed = await worker.fetch(request, { ...bindings, DB: { prepare() { throw Error('D1_ERROR: private@example.test'); } } });
    assert.equal(failed.status, 500);
    assert.equal((await failed.json()).code, 'server_error');
    assert.deepEqual(logs, [['request_failed', { route: '/api/bootstrap', kind: 'database' }]]);
  } finally { console.error = previous; }
});

test('owner public mapping is additive, random per install and preserves all internal identities and tombstones',async()=>{
  const sql=await readFile(new URL('../migrations/0010_owner_poll_link.sql',import.meta.url),'utf8');
  assert.equal(sql,await readFile(new URL('../migrations-existing/0021_owner_poll_link.sql',import.meta.url),'utf8'));
  const slugs=[];
  for(let index=0;index<2;index++){
    const db=new DatabaseSync(':memory:');
    try{
      for(const name of ['0001_initial.sql','0002_members.sql','0005_member_polls.sql','0007_poll_deletion.sql'])db.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
      db.exec("INSERT INTO members(id,email,role,status,workspace_slug,created_at) VALUES('owner','owner@example.test','owner','approved','owner',1); INSERT INTO member_polls(slug,member_id,creation_title,initialized,created_at,deleted_at) VALUES('owner','owner','Preserved',1,1,42)");
      const before=db.prepare('SELECT * FROM member_polls').get(),member=db.prepare('SELECT * FROM members').get();
      const schema=db.prepare("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all();
      db.exec(sql);const slug=db.prepare('SELECT slug FROM owner_poll_link WHERE id=1').get().slug;slugs.push(slug);
      assert.match(slug,/^[a-f0-9]{32}$/);assert.deepEqual(db.prepare('SELECT * FROM member_polls').get(),before);assert.deepEqual(db.prepare('SELECT * FROM members').get(),member);
      const oldNames=new Set(schema.map(row=>row.name));assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all().filter(row=>oldNames.has(row.name)),schema);
      assert.throws(()=>db.prepare("UPDATE members SET workspace_slug=? WHERE id='owner'").run(slug),/CHECK/);
      assert.throws(()=>db.exec("INSERT INTO owner_poll_link VALUES(2,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"),/CHECK/);
    }finally{db.close();}
  }
  assert.notEqual(slugs[0],slugs[1]);
});

test('short public link migration adds only its table and preserves existing identities, values and tombstones',async()=>{
  const sql=await readFile(new URL('../migrations/0012_poll_public_links.sql',import.meta.url),'utf8');
  assert.equal(sql,await readFile(new URL('../migrations-existing/0023_poll_public_links.sql',import.meta.url),'utf8'));
  const db=new DatabaseSync(':memory:');
  try{
    for(const file of ['0001_initial.sql','0002_members.sql','0005_member_polls.sql','0007_poll_deletion.sql','0010_owner_poll_link.sql'])db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
    db.exec("INSERT INTO members(id,email,role,status,workspace_slug,created_at) VALUES('owner','owner@example.test','owner','approved','owner',1); INSERT INTO member_polls(slug,member_id,creation_title,initialized,created_at,deleted_at) VALUES('owner','owner','Preserved',1,1,42)");
    db.exec("INSERT INTO participants VALUES('person','Preserved person','preserved person'); INSERT INTO candidates VALUES('wine',1,'Preserved wine','candidates/old-photo','image/png','old-upload'); INSERT INTO sessions VALUES('old-token','participant','person',9999999999999,NULL); UPDATE activities SET status='open',started_at='old-round'; INSERT INTO answers VALUES('byob','person','{\"ranking\":[\"wine\"]}','old-date'); UPDATE activities SET status='closed'");
    const tables=['event','activities','members','member_polls','owner_poll_link','participants','sessions','candidates','answers'];const before=tables.map(table=>db.prepare('SELECT * FROM '+table).all());
    const schema=db.prepare("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all();
    db.exec(sql);assert.deepEqual(tables.map(table=>db.prepare('SELECT * FROM '+table).all()),before);
    const names=new Set(schema.map(row=>row.name));assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all().filter(row=>names.has(row.name)),schema);
    assert.equal(db.prepare('SELECT count(*) AS n FROM poll_public_links').get().n,0);
    db.prepare('INSERT INTO poll_public_links VALUES(?,?)').run('owner','a2bc3def');
    assert.throws(()=>db.prepare('INSERT INTO poll_public_links VALUES(?,?)').run('b'.repeat(32),'a2bc3def'),/UNIQUE/);
    assert.throws(()=>db.prepare('INSERT INTO poll_public_links VALUES(?,?)').run(null,'abcdefgh'),/NOT NULL/);
    assert.throws(()=>db.prepare('INSERT INTO poll_public_links VALUES(?,?)').run('b'.repeat(32),'long-address'),/CHECK/);
  }finally{db.close();}
});

test('short public link allocation retries unique collisions, stays bounded and converges for the same poll',async()=>{
  const local=await createApp({bindings});const original=crypto.getRandomValues;
  try{
    const bundle=await build({entryPoints:['worker/public-links.ts'],bundle:true,write:false,format:'esm',platform:'node'});
    const {ensurePublicPollLink}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
    await local.db.prepare('INSERT INTO poll_public_links VALUES(?,?)').bind('a'.repeat(32),'22222222').run();
    let draws=0;crypto.getRandomValues=bytes=>{bytes.fill(draws++===0?0:1);return bytes;};
    assert.equal(await ensurePublicPollLink({DB:local.db},{slug:'b'.repeat(32)}),'33333333');assert.equal(draws,2);
    draws=0;crypto.getRandomValues=bytes=>{draws++;bytes.fill(0);return bytes;};
    await assert.rejects(ensurePublicPollLink({DB:local.db},{slug:'c'.repeat(32)}),/Unable to allocate/);assert.equal(draws,16);
    assert.equal(await local.db.prepare('SELECT alias FROM poll_public_links WHERE poll_slug=?').bind('c'.repeat(32)).first(),null);
    crypto.getRandomValues=original;
    const aliases=await Promise.all(Array.from({length:4},()=>ensurePublicPollLink({DB:local.db},{slug:'d'.repeat(32)})));
    assert.equal(new Set(aliases).size,1);assert.match(aliases[0],/^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/);
    assert.equal((await local.db.prepare('SELECT count(*) AS n FROM poll_public_links WHERE poll_slug=?').bind('d'.repeat(32)).first()).n,1);
    assert.equal((await local.db.prepare('SELECT alias FROM poll_public_links WHERE poll_slug=?').bind('a'.repeat(32)).first()).alias,'22222222');
  }finally{crypto.getRandomValues=original;await local.mf.dispose();}
});

test('opaque owner address is stable for sessions, poll lists, photos, ballots and name reconnection while old public routes reveal nothing',async()=>{
  const local=await createApp({bindings,publicOrigin:'https://canonical.example.test'});
  try{
    const slug=(await local.db.prepare('SELECT slug FROM owner_poll_link WHERE id=1').first()).slug,base=`/v/${slug}/api`;
    const owner=memberClient(local.mf),person=client(local.mf),anon=client(local.mf),other=memberClient(local.mf);
    assert.equal(await local.db.prepare("SELECT id FROM members WHERE id='owner'").first(),null);
    assert.equal((await anon(base+'/bootstrap')).status,200);
    assert.equal((await login(owner)).body.member.workspaceSlug,slug);
    assert.equal((await owner('/api/members/session')).body.member.workspaceSlug,slug);
    const added=await owner(base+'/admin/candidates','POST',photo('Preserved wine'));assert.equal(added.status,200);const wine=added.body.candidate;
    assert.equal(wine.photoUrl,base+'/photos/'+wine.id);
    assert.equal((await owner(base+'/admin/settings','PATCH',{event:{title:'Existing owner gathering'},activities:[{id:'byob',revision:0,votingMethod:'winner',resultVisibility:'public',expectedStatus:'waiting',expectedResultVisibility:'private'}]})).status,200);
    assert.equal((await owner(base+'/admin/activities/byob/state','POST',{action:'open',revision:0})).status,200);
    const joined=await person(base+'/session','POST',{name:'Original person'});assert.equal(joined.status,200);const id=joined.body.participant.id;
    assert.equal((await person(base+'/activities/byob/answer','PUT',{ranking:[wine.id],revision:0})).status,200);
    assert.equal((await owner(base+'/admin/activities/byob/state','POST',{action:'close',revision:0,expectedResultVisibility:'public'})).status,200);
    const before=(await local.db.prepare('SELECT * FROM answers').all()).results;
    const listed=await owner('/api/members/polls');assert.deepEqual(listed.body.polls,[{slug,title:'Existing owner gathering',status:'closed'}]);
    const internal=await local.db.prepare("SELECT * FROM member_polls WHERE slug='owner'").first();assert.equal(internal.namespace,null);assert.equal(internal.member_id,'owner');
    assert.equal((await person(base+'/bootstrap')).body.participant.submitted.byob,true);
    const reconnected=await client(local.mf)(base+'/session','POST',{name:'Original person'});assert.equal(reconnected.body.participant.id,id);
    assert.equal((await person(wine.photoUrl)).status,200);
    assert.deepEqual(Buffer.from(await (await (await local.mf.getR2Bucket('PHOTOS')).get((await local.db.prepare('SELECT object_key FROM candidates').first()).object_key)).arrayBuffer()),PNG);
    const adminState=(await owner(base+'/admin/state')).body;assert.match(adminState.participantUrl,/^https:\/\/canonical\.example\.test\/v\/[23456789abcdefghjkmnpqrstuvwxyz]{8}$/);assert.equal(adminState.submittedCount,1);
    const shortBase=new URL(adminState.participantUrl).pathname+'/api';
    assert.equal((await person(shortBase+'/bootstrap')).body.participant.id,id);
    assert.equal((await person(shortBase+'/bootstrap')).body.participant.submitted.byob,true);
    assert.equal((await anon(shortBase+'/results/byob')).status,200);assert.equal((await anon(shortBase+'/photos/'+wine.id)).status,200);
    assert.equal((await owner('/api/admin/state')).body.participantUrl,adminState.participantUrl);
    await other('/api/members/signup','POST',{email:'other@example.test',password:'Member-8'});
    const otherId=(await other('/api/members/session')).body.member.id;await owner(`/api/members/requests/${otherId}/approve`,'POST',{});await other('/api/members/session');
    assert.equal((await other(base+'/admin/state')).status,403);assert.equal((await anon(base+'/admin/state')).status,401);
    assert.equal((await other(shortBase+'/admin/state')).status,403);assert.equal((await anon(shortBase+'/admin/state')).status,401);
    for(const api of [anon,person,owner,other])for(const path of ['/v/owner','/v/owner/','/v/owner/api/bootstrap','/v/owner/api/photos/'+wine.id,'/v/owner/api/results/byob','/api/bootstrap','/api/photos/'+wine.id,'/api/results/byob','/api/activities/byob']){
      const response=await api(path);assert.equal(response.status,404,path);assert.equal(response.headers.get('location'),null);assert(!JSON.stringify(response.body).includes(slug),path);
    }
    for(const path of ['/api/session','/v/owner/api/session'])assert.equal((await person(path,'POST',{name:'Blocked'})).status,404);
    assert.deepEqual((await local.db.prepare('SELECT * FROM answers').all()).results,before);
    assert.equal((await local.db.prepare('SELECT slug FROM owner_poll_link WHERE id=1').first()).slug,slug);
    assert.equal((await anon('/api/mode')).body.ownerUrl,undefined);assert(!JSON.stringify((await anon('/api/members/session')).body).includes(slug));
    const credentials=await local.db.prepare('SELECT * FROM admin_credentials').first();
    const removed=await owner('/api/members/polls/'+slug,'DELETE',{confirm:'delete-poll',expectedRevision:0,expectedStatus:'closed'});assert.deepEqual(removed.body,{ok:true,slug});
    assert.equal((await owner('/api/members/polls/'+slug,'DELETE',{confirm:'delete-poll'})).status,200);
    assert.equal((await owner(base+'/admin/state')).status,404);assert.equal((await person(base+'/bootstrap')).status,404);assert.equal((await owner('/api/admin/state')).status,404);
    assert.equal((await person(shortBase+'/bootstrap')).status,404);assert.equal((await owner(shortBase+'/admin/state')).status,404);
    assert.deepEqual((await owner('/api/members/polls')).body.polls,[]);assert.equal((await owner('/api/members/session')).body.authenticated,true);
    assert.deepEqual(await local.db.prepare('SELECT * FROM admin_credentials').first(),credentials);assert.deepEqual((await local.db.prepare('SELECT * FROM answers').all()).results,before);
    assert((await local.db.prepare("SELECT deleted_at FROM member_polls WHERE slug='owner'").first()).deleted_at>0);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  }finally{await local.mf.dispose();}
});

test('short opaque HTML routes work and old admin bookmarks return only to the authenticated list flow',async()=>{
  const local=await createApp({bindings});
  try{
    const slug=(await local.db.prepare('SELECT slug FROM owner_poll_link WHERE id=1').first()).slug,worker=await workerModule();
    const owner=memberClient(local.mf);await login(owner);const shortPath=new URL((await owner('/api/admin/state')).body.participantUrl).pathname;
    const env={...bindings,DB:local.db,PHOTOS:await local.mf.getR2Bucket('PHOTOS'),ASSETS:{fetch:async()=>new Response('<!doctype html><title>Vote</title>',{headers:{'Content-Type':'text/html'}})}};
    for(const path of [`/v/${slug}`,`/v/${slug}/`,`/admin/p/${slug}`,shortPath,shortPath+'/']){const response=await worker.fetch(new Request('https://vote.test'+path),env);assert.equal(response.status,200,path);assert.match(await response.text(),/<title>Vote/);}
    for(const path of ['/admin/p/owner','/admin/p/owner/']){const response=await worker.fetch(new Request('https://vote.test'+path),env);assert.equal(response.status,302);assert.equal(response.headers.get('location'),'https://vote.test/admin');assert(!(await response.text()).includes(slug));}
    for(const path of ['/v/owner','/v/owner/api/bootstrap'])assert.equal((await worker.fetch(new Request('https://vote.test'+path),env)).status,404);
  }finally{await local.mf.dispose();}
});

test('missing and deleted poll addresses open the app shell with 404 while API calls keep the JSON error',async()=>{
  const local=await createApp({bindings});
  try{
    const worker=await workerModule(),owner=memberClient(local.mf);await login(owner);
    const poll=(await owner('/api/members/polls','POST',{title:'Soon deleted',requestId:'soon-deleted-poll'})).body.poll;
    const alias=new URL((await owner(`/v/${poll.slug}/api/admin/state`)).body.participantUrl).pathname;
    const shell={fetch:async()=>new Response('<!doctype html><title>Vote</title>',{headers:{'Content-Type':'text/html',ETag:'shell'}})};
    const env={...bindings,DB:local.db,PHOTOS:await local.mf.getR2Bucket('PHOTOS'),ASSETS:shell};
    const open=(path,init,assets=shell)=>worker.fetch(new Request('https://vote.test'+path,init),{...env,ASSETS:assets});
    const live=await open(alias);assert.equal(live.status,200);assert.match(await live.text(),/<title>Vote/);
    assert.equal((await owner('/api/members/polls/'+poll.slug,'DELETE',{confirm:'delete-poll',expectedRevision:0,expectedStatus:'waiting'})).status,200);
    const missing={error:'투표 주소가 없습니다.',code:'not_found'};
    for(const path of [alias,alias+'/',`/v/${poll.slug}`,'/v/'+'a'.repeat(32),'/v/2345abcd','/v/owner','/v/Not-A-Poll','/v/2345abcd/extra']){
      const response=await open(path);assert.equal(response.status,404,path);
      assert.match(response.headers.get('Content-Type'),/^text\/html/,path);assert.match(await response.text(),/<title>Vote/,path);
      for(const header of ['Content-Security-Policy','X-Frame-Options','X-Content-Type-Options','Referrer-Policy','Permissions-Policy','Strict-Transport-Security','Cache-Control','Pragma','ETag'])
        assert.equal(response.headers.get(header),live.headers.get(header),`${path} ${header}`);
      assert.equal(response.headers.get('Cache-Control'),'no-store');
    }
    assert.equal((await open(alias,{method:'HEAD'})).status,404);
    for(const path of [alias+'/api/bootstrap',`/v/${poll.slug}/api/bootstrap`,'/v/2345abcd/api/bootstrap','/v/Not-A-Poll/api/bootstrap','/v/2345abcd/api']){
      const response=await open(path);assert.equal(response.status,404,path);assert.deepEqual(await response.json(),missing,path);
    }
    const posted=await open(alias,{method:'POST',headers:{Origin:'https://vote.test'}});assert.equal(posted.status,404);assert.deepEqual(await posted.json(),missing);
    // Without a usable shell the previous JSON answer remains.
    for(const assets of [{fetch:async()=>new Response('missing',{status:404,headers:{'Content-Type':'text/html'}})},{fetch:async()=>{throw new Error('assets unavailable');}},null]){
      const response=await open('/v/2345abcd',undefined,assets);assert.equal(response.status,404);assert.deepEqual(await response.json(),missing);
    }
  }finally{await local.mf.dispose();}
});
