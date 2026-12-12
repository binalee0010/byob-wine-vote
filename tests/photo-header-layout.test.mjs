import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({ stdin: { contents: `export {default as CandidatePhoto,candidatePhotoClass} from './CandidatePhoto';export {AdminHeader} from './SiteChrome';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'node' });
const { CandidatePhoto, candidatePhotoClass, AdminHeader } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
const candidate = { id: 'wine', number: 7, name: '긴 와인명 2019', description: '', photoUrl: null };

test('compact missing photos reserve an empty slot without repeating the wine number and descriptions stay actionable', () => {
  const empty = CandidatePhoto({ candidate, compact: true, onPhoto() {} });
  assert.equal(empty.type, 'span'); assert.equal(empty.props['aria-hidden'], true); assert.equal(empty.props.children, false);
  assert.equal(candidatePhotoClass(candidate, true), ' candidate-empty-photo');
  assert.equal(candidatePhotoClass(candidate, false), ' candidate-no-photo');
  let opened;
  const described = { ...candidate, description: '설명' };
  const description = CandidatePhoto({ candidate: described, compact: true, onPhoto: value => { opened = value; } });
  assert.equal(description.type, 'button'); assert.equal(description.props['aria-label'], candidate.name + ' 설명 보기');
  assert.equal(nodes(description).filter(node => node.props?.className === 'photo-number-label').length, 0);
  assert.ok(nodes(description).some(node => node.type === 'small' && node.props.children === '설명 보기'));
  description.props.onClick(); assert.equal(opened, described);
  const full = CandidatePhoto({ candidate: described, onPhoto() {} });
  assert.ok(nodes(full).some(node => node.props?.className === 'photo-number-label'), 'candidate cards keep their number label');
  const photographed = { ...candidate, photoUrl: '/photo.jpg' };
  const photo = CandidatePhoto({ candidate: photographed, compact: true, onPhoto: value => { opened = value; } });
  assert.equal(photo.props['aria-label'], candidate.name + ' 사진 확대'); photo.props.onClick(); assert.equal(opened, photographed);
});

test('member detail keeps account settings beside the title and a responsive logout shortcut, while legacy logout stays visible', () => {
  let settings = 0, logout = 0;
  const props = { title: '아주 긴 투표 제목', pollListUrl: '/admin', participantUrl: '/v/poll', onLogout: () => { logout++; } };
  const member = AdminHeader({ ...props, onSettings: () => { settings++; } });
  const children = member.props.children;
  assert.equal(children[0].type, 'h1'); assert.equal(children[1].type, 'button');
  assert.equal(children[1].props['aria-haspopup'], 'dialog'); children[1].props.onClick(); assert.equal(settings, 1);
  const desktopLogout = nodes(member).find(node => node.type === 'button' && node.props.children === '로그아웃');
  assert.equal(desktopLogout.props.className, 'member-detail-logout'); desktopLogout.props.onClick(); assert.equal(logout, 1);
  const actions = nodes(member).find(node => node.props?.className === 'admin-header-actions');
  assert.deepEqual(nodes(actions).filter(node => node.type === 'a').map(node => node.props.href), ['/admin', '/v/poll']);
  const legacy = AdminHeader(props);
  const legacyLogout = nodes(legacy).find(node => node.type === 'button' && node.props.children === '로그아웃');
  assert.equal(legacyLogout.props.className, undefined); legacyLogout.props.onClick(); assert.equal(logout, 2);
});
