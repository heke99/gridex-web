import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { smokeDevice } from '../scripts/mobile-device-smoke.mjs';

const env = {
  GRIDEX_TEST_DEVICE_ID:'physical-test-id',
  GRIDEX_ANDROID_APPLICATION_ID:'org.sample.energy',
  GRIDEX_IOS_BUNDLE_IDENTIFIER:'org.sample.energy',
  GRIDEX_APP_VERSION:'1.4.0',
  GRIDEX_ANDROID_VERSION_CODE:'37',
  GRIDEX_IOS_BUILD_NUMBER:'37',
  GRIDEX_ANDROID_SIGNER_SHA256:'ab'.repeat(32),
};
const pause = async ms => assert.equal(ms,5000);
const responses = {
  'get-devpath':'usb:2-1',
  'shell getprop ro.kernel.qemu':'',
  'shell getprop ro.boot.qemu':'',
  'shell dumpsys package org.sample.energy':'    versionName=1.4.0\n   versionCode=37 minSdk=24',
  'shell pm path org.sample.energy':'package:/data/app/test/base.apk\npackage:/data/app/test/split-1.apk',
  signer:'Signer #1 certificate SHA-256 digest: '+env.GRIDEX_ANDROID_SIGNER_SHA256,
  'shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -p org.sample.energy':'Status: ok',
  'shell dumpsys activity activities':'topResumedActivity=ActivityRecord{abc u0 org.sample.energy/.MainActivity t1}',
};
function android(patch={}) {
  const values = { ...responses,...patch };
  return (tool,args) => {
    if (tool === 'apksigner') {
      assert.deepEqual(args.slice(0,2),['verify','--print-certs']);
      return values.signer;
    }
    assert.equal(tool,'adb');
    assert.deepEqual(args.slice(0,2),['-s',env.GRIDEX_TEST_DEVICE_ID]);
    if (args[2] === 'pull') {
      assert.equal(args[3],'/data/app/test/base.apk');
      return '';
    }
    return values[args.slice(2).join(' ')];
  };
}
function iphone(patch={}) {
  const values = {
    'list devices':{devices:[{identifier:env.GRIDEX_TEST_DEVICE_ID,
      hardwareProperties:{reality:'physical',platform:'iOS',productType:'iPhone15,2'}}]},
    'device info apps':{apps:[{bundleIdentifier:'org.sample.energy',version:'1.4.0',bundleVersion:'37'}]},
    'device process launch':{process:{processIdentifier:123}},
    'device info processes':{runningProcesses:[{processIdentifier:123}]},
    ...patch,
  };
  return (tool,args) => {
    assert.equal(tool,'xcrun');
    assert.equal(args[0],'devicectl');
    assert.equal(args.at(-2),'--json-output');
    const cmd=args.slice(1,args[1]==='list'?3:4).join(' ');
    if (args[1]==='device') assert.deepEqual(args.slice(4,6),['--device',env.GRIDEX_TEST_DEVICE_ID]);
    if (cmd==='device process launch') assert.equal(args[6],env.GRIDEX_IOS_BUNDLE_IDENTIFIER);
    writeFileSync(args.at(-1),JSON.stringify({info:{outcome:'success'},result:values[cmd]}));
    return '';
  };
}

test('simulated tool responses check explicit phone, version and sustained launch without recording device details', async () => {
  for (const [platform,fixture] of [['android',android()],['ios',iphone()]]) {
    let dir;
    const result = await smokeDevice(platform,env,(tool,args)=>{
      if(tool==='xcrun'||tool==='apksigner') dir=dirname(args.at(-1));
      return fixture(tool,args);
    },pause);
    assert.equal(result.apkSignerVerified,platform==='android');
    assert.equal(result.customerJourneyVerified,false);
    assert.equal(result.launchVerified,true);
    assert.ok(!JSON.stringify(result).includes(env.GRIDEX_TEST_DEVICE_ID));
    assert.ok(dir && !existsSync(dir));
  }
});

test('rejects simulator, debug package, wrong build, signer and app leaving foreground', async () => {
  for (const [data,reason] of [
    [{'get-devpath':'unknown'},/physical/],
    [{'shell getprop ro.kernel.qemu':'1'},/physical/],
    [{'shell dumpsys package org.sample.energy':'versionName=1.4.0\nversionCode=37\nflags=[DEBUGGABLE]'},/debug/],
    [{'shell dumpsys package org.sample.energy':'versionName=1.4.0\nversionCode=370'},/build/],
    [{signer:'Signer #1 certificate DN: CN=Android Debug, O=Android, C=US\n'+responses.signer},/Android Debug/],
    [{signer:'Signer #1 certificate SHA-256 digest: '+'c'.repeat(64)},/signer/],
    [{'shell dumpsys activity activities':'topResumedActivity=ActivityRecord{abc u0 org.other.energy/.MainActivity t1}'},/foreground/],
  ]) await assert.rejects(smokeDevice('android',env,android(data),pause),reason);
  for (const [data,reason] of [
    [{'list devices':{devices:[{identifier:env.GRIDEX_TEST_DEVICE_ID,hardwareProperties:{reality:'simulated',platform:'iOS',productType:'iPhone16,1'}}]}},/physical/],
    [{'device info apps':{apps:[{bundleIdentifier:'org.sample.energy',version:'1.4.0',bundleVersion:'36'}]}},/build/],
    [{'device info processes':{runningProcesses:[{processIdentifier:124}]}},/exited/],
  ]) await assert.rejects(smokeDevice('ios',env,iphone(data),pause),reason);
});

test('missing configuration, development ID and untrusted command errors fail without leaking device output',async()=>{
  await assert.rejects(smokeDevice('ios',{}),/GRIDEX_TEST_DEVICE_ID/);
  await assert.rejects(smokeDevice('ios',{...env,GRIDEX_IOS_BUNDLE_IDENTIFIER:'se.gridex.el.dev'}),/distribution/);
  await assert.rejects(smokeDevice('android',env,()=>{throw new Error('device-private')}),
    e=>e.message.startsWith('adb failed')&&!e.message.includes('device-private'));
});
