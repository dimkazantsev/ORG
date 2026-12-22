import assert from 'node:assert/strict';
import {test} from 'node:test';
import {externalPilotProfile,externalProviderWindow,launchProviderProbe} from './ingress.mjs';

const now=1_900_000_000;
const setup=()=>({
  PORT:'8080', QWIZ_PILOT_ORIGIN:'https://test-host.b4a.run',
  QWIZ_PILOT_EXPIRES_AT:String(now+600),
  QWIZ_PILOT_INVITE_HOST:'a'.repeat(43),QWIZ_PILOT_INVITE_PLAYER:'b'.repeat(43),
  QWIZ_PILOT_INVITE_PROJECTOR:'c'.repeat(43)
});

test('hosted profile requires an explicit canonical HTTPS authority',()=>{
  assert.equal(externalPilotProfile(setup(),now).origin,'https://test-host.b4a.run');
  for(const candidate of [undefined,'http://test-host.b4a.run','https://test-host.b4a.run/',
    'https://test-host.b4a.run.?q=1','https://operator@evil.invalid','https://test-host.b4a.run/path']){
    assert.throws(()=>externalPilotProfile({...setup(),QWIZ_PILOT_ORIGIN:candidate},now),/canonical/);
  }
  assert.throws(()=>externalPilotProfile({...setup(),QWIZ_PILOT_INVITE_PLAYER:setup().QWIZ_PILOT_INVITE_HOST},now),/unique/);
});

test('hosted profile stops at an absolute deadline, even after restart',()=>{
  assert.deepEqual(externalProviderWindow(setup(),now),{port:8080,expiresAt:now+600});
  for(const candidate of [undefined,now-1,now,now+3601,'not a time']){
    assert.throws(()=>externalProviderWindow({...setup(),QWIZ_PILOT_EXPIRES_AT:candidate},now),/deadline/);
  }
  assert.throws(()=>externalProviderWindow({...setup(),PORT:'80'},now),/private ingress port/);
});

test('unallocated origin probe serves only a bodyless constant even when forwarding headers are forged',async()=>{
  const edge=await launchProviderProbe({host:'127.0.0.1',port:0});
  const base='http://127.0.0.1:'+edge.address().port;
  const probes=['/next/','/pilot/access','/pilot/session','/stand/room-events/ws','/__pilot_ready'];
  try{
    const health=await fetch(base+'/__pilot_provider_health',{headers:{'x-forwarded-host':'foreign.invalid'}});
    assert.equal(health.status,204);
    assert.equal(await health.text(),'');
    assert.equal(health.headers.get('set-cookie'),null);
    assert.equal(health.headers.get('x-qwiz-pilot-role'),null);
    assert.equal(health.headers.get('cache-control'),'no-store');
    for(const path of probes){
      const response=await fetch(base+path,{headers:{'x-forwarded-host':'test-host.b4a.run'}});
      assert.equal(response.status,503,path);
      assert.equal(await response.text(),'');
    }
    assert.equal((await fetch(base+'/__pilot_provider_health',{method:'POST'})).status,503);
  }finally{edge.close();}
});
