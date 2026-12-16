import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,mutate,InputError,mergeShippedReleases} from '../lib/domain.js';
import {authenticate,sessionToken,verify,cookie,configured} from '../lib/auth.js';
const member={name:'Pessoa de teste',role:'member'};
const admin={name:'Admin de teste',role:'admin'};
const issue={action:'ticket.create',title:'Teste de formulário',module:'Demandas',kind:'Bug',priority:'Média',description:'Relato fictício para teste local.',steps:'Abrir',version:'1.3.1'};
test('report, status and comment are attributed to session name',()=>{
 let s=mutate(initialState(),issue,member);assert.equal(s.tickets.length,1);assert.equal(s.tickets[0].status,'Aberto');assert.equal(s.tickets[0].author,member.name);
 const id=s.tickets[0].id;s=mutate(s,{action:'ticket.status',id,status:'Em análise'},admin);s=mutate(s,{action:'ticket.comment',id,text:'Teste validado'},member);assert.equal(s.tickets[0].status,'Em análise');assert.equal(s.tickets[0].comments.length,2);assert.equal(s.revision,3);
});
test('member can add note but cannot publish releases or links',()=>{
 const s=mutate(initialState(),{action:'note.create',title:'Nota de teste',body:'Conteúdo fictício',module:'Outro'},member);assert.equal(s.notes.length,1);
 for(const action of ['release.create','file.create','file.remove'])assert.throws(()=>mutate(s,{action},member),e=>e.status===403);
});
test('admin can publish release, validate downloads and remove unsafe links',()=>{
 let s=mutate(initialState(),{action:'release.create',version:'1.3.3',title:'Teste',summary:'Notas fictícias'},admin);assert.equal(s.releases[0].version,'1.3.3');
 const base={action:'file.create',title:'Documento',category:'Documento',description:'Teste',source:'Exemplo',reviewed:true};
 assert.throws(()=>mutate(s,{...base,url:'javascript:alert(1)'},admin),InputError);assert.throws(()=>mutate(s,{...base,url:'https://example.com/a',reviewed:false},admin),InputError);
 s=mutate(s,{...base,url:'https://example.com/a'},admin);assert.equal(s.files.length,1);s=mutate(s,{action:'file.remove',id:s.files[0].id},admin);assert.equal(s.files.length,0);
});
test('invalid requests rejected without mutating state',()=>{const s=initialState();assert.throws(()=>mutate(s,{...issue,status:'X',priority:'X'},member),InputError);assert.equal(s.tickets.length,0);assert.throws(()=>mutate(s,{...issue,title:' '},member),InputError);});
test('access configuration and signed sessions, expiry, tampering, roles',()=>{
 process.env.GHOST_SESSION_SECRET='test-only-secret-with-more-than-32-characters';
 process.env.GHOST_TEAM_CODE='test-only-team-code-long';process.env.GHOST_ADMIN_CODE='test-only-admin-code-long';
 assert(configured());assert.equal(authenticate(' Pessoa ','test-only-team-code-long').role,'member');assert.equal(authenticate('Admin','test-only-admin-code-long').role,'admin');
 assert.throws(()=>authenticate('Nome','senha inválida'),e=>e.status===401);
 const token=sessionToken(member,1000);assert.deepEqual(verify(token,1001),member);assert.equal(verify(token+'x',1001),null);assert.equal(verify(token,1000+43200001),null);assert.match(cookie(token),/HttpOnly; Secure; SameSite=Strict/);
 delete process.env.GHOST_SESSION_SECRET;assert(!configured());assert.equal(verify(token,1001),null);
});

test('only admin can delete a report, including its comments and attachment references',()=>{
 let s=mutate(initialState(),{...issue,attachments:[{id:'image-1',name:'print.jpg'}]},member);
 const id=s.tickets[0].id;
 s=mutate(s,{action:'ticket.comment',id,text:'Comentário de teste'},member);
 assert.throws(()=>mutate(s,{action:'ticket.delete',id},member),e=>e.status===403);
 assert.equal(s.tickets[0].attachments.length,1);
 const next=mutate(s,{action:'ticket.delete',id},admin);
 assert.equal(next.tickets.length,0);
 assert.equal(s.tickets.length,1);
 assert.throws(()=>mutate(next,{action:'ticket.delete',id},admin),e=>e.status===404);
});

test('official 1.4.0 and 1.3.2 releases is visible in new and preexisting workspaces without overwriting tickets or duplicating notes',()=>{
 const fresh=initialState();assert.equal(fresh.releases[0].version,'1.4.0');
 const before={...fresh,revision:12,releases:fresh.releases.filter(r=>!['1.4.0','1.3.2'].includes(r.version)),tickets:[{id:'existing-report'}],notes:[{id:'existing-note'}]};
 const merged=mergeShippedReleases(before);
 assert.equal(merged.releases[0].version,'1.4.0');assert.equal(merged.revision,12);assert.deepEqual(merged.tickets,before.tickets);assert.deepEqual(merged.notes,before.notes);assert.equal(mergeShippedReleases(merged),merged);assert.equal(before.releases.length,2);
});
