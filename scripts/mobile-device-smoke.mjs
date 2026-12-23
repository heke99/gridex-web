import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}

// Verify an already installed release on an explicitly selected test phone.
// Do not install, reset, sign in, submit orders or record device IDs in reports.
export async function smokeDevice(platform, env = process.env, execute = execFileSync, pause = sleep) {
  requireCheck(['ios', 'android'].includes(platform), 'Choose android or ios');
  const android = platform === 'android';
  const id = android ? env.GRIDEX_ANDROID_APPLICATION_ID : env.GRIDEX_IOS_BUNDLE_IDENTIFIER;
  const version = env.GRIDEX_APP_VERSION;
  const build = android ? env.GRIDEX_ANDROID_VERSION_CODE : env.GRIDEX_IOS_BUILD_NUMBER;
  const device = env.GRIDEX_TEST_DEVICE_ID;
  requireCheck(/^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/.test(device ?? ''), 'Set GRIDEX_TEST_DEVICE_ID');
  requireCheck(/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+$/.test(id ?? '') && id !== 'se.gridex.el.dev',
    'Provide the distribution application ID');
  requireCheck(/^\d+\.\d+\.\d+$/.test(version ?? '') &&
    (android ? /^[1-9]\d*$/ : /^[1-9]\d*(?:\.\d+){0,2}$/).test(build ?? ''), 'Set the expected version and assigned build number');
  const temp = mkdtempSync(join(tmpdir(), 'mobile-smoke-'));
  function run(tool, args) {
    try {
      return execute(tool, args, { encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:60000, maxBuffer:16*1024*1024 }).trim();
    } catch {
      throw new Error(`${tool} failed. Check the installed tools, connection and device authorization`);
    }
  }

  try {
    if (android) {
      const pin = env.GRIDEX_ANDROID_SIGNER_SHA256?.replaceAll(':','').toLowerCase();
      requireCheck(/^[a-f0-9]{64}$/.test(pin ?? ''), 'Set GRIDEX_ANDROID_SIGNER_SHA256 from the approved app signer');
      const adb = (...args) => run('adb', ['-s', device, ...args]);
      const shell = (...args) => adb('shell', ...args);
      requireCheck(/^usb:\S+$/.test(adb('get-devpath')) && shell('getprop', 'ro.kernel.qemu') !== '1' &&
        shell('getprop', 'ro.boot.qemu') !== '1', 'A physical USB Android test phone is required');
      const pkg = shell('dumpsys', 'package', id);
      requireCheck(pkg.match(/^\s*versionName=(\S+)/m)?.[1] === version &&
        pkg.match(/^\s*versionCode=(\d+)\b/m)?.[1] === build && !/\bDEBUGGABLE\b/.test(pkg),
        'Installed Android version, build or debug flag does not match');
      const path = shell('pm', 'path', id).split(/\r?\n/).find(line => /^package:\/data\/app\/\S+\/base\.apk$/.test(line));
      requireCheck(path, 'Cannot locate installed base APK');
      const apk = join(temp, 'base.apk');
      adb('pull', path.slice('package:'.length), apk);
      const report = run('apksigner', ['verify', '--print-certs', apk]);
      requireCheck(!/^Signer #\d+ certificate DN: .*CN\s*=\s*Android Debug\b/im.test(report),
        'Android Debug certificates cannot qualify a distribution');
      const signers = [...report.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gim)];
      requireCheck(signers.length === 1 && signers[0][1].toLowerCase() === pin, 'Installed APK signer does not match');
      const launch = shell('am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', id);
      requireCheck(/^Status: ok\s*$/m.test(launch), 'Android did not start the app');
      await pause(5000);
      const activities = shell('dumpsys', 'activity', 'activities');
      requireCheck(activities.split('\n').some(line => /(?:mResumedActivity|topResumedActivity|ResumedActivity)[:=]/.test(line) &&
        line.includes(' ' + id + '/')), 'Expected Android app is not in the foreground');
    } else {
      let call = 0;
      function apple(...args) {
        const path = join(temp, String(++call) + '.json');
        run('xcrun', ['devicectl', ...args, '--json-output', path]);
        try {
          const data = JSON.parse(readFileSync(path, 'utf8'));
          if (data.info?.outcome === 'success' && data.result) return data.result;
        } catch { /* Never echo raw device output. */ }
        throw new Error('Invalid devicectl result');
      }
      const phone = apple('list','devices').devices?.find(d => d.identifier === device || d.hardwareProperties?.udid === device);
      const hardware = phone?.hardwareProperties;
      requireCheck(hardware?.reality === 'physical' && hardware.platform === 'iOS' && hardware.productType?.startsWith('iPhone'),
        'A physical iPhone test device is required');
      const info = kind => apple('device','info',kind,'--device',device);
      const app = info('apps').apps?.find(a => a.bundleIdentifier === id);
      requireCheck(app?.version === version && app.bundleVersion === build, 'Installed iPhone version or build does not match');
      const pid = apple('device','process','launch','--device',device,id).process?.processIdentifier;
      requireCheck(Number.isInteger(pid) && pid > 0, 'iPhone did not start the app');
      await pause(5000);
      requireCheck(info('processes').runningProcesses?.some(p => p.processIdentifier === pid), 'iPhone app process exited');
    }
    return { platform, applicationId:id, version, build, launchVerified:true, apkSignerVerified:android,
      customerJourneyVerified:false, measuredAt:new Date().toISOString() };
  } finally {
    rmSync(temp, { recursive:true, force:true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await smokeDevice(process.argv[2])));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
