import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const androidDir = path.resolve(here, '..', 'android');
const mode = (process.argv[2] || 'debug').toLowerCase();
const task = mode === 'release' ? 'assembleRelease' : 'assembleDebug';
const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';

if (!fs.existsSync(path.join(androidDir, gradlew))) {
  console.error(`未找到 Android Gradle Wrapper：${androidDir}\\${gradlew}`);
  console.error('请先在 apps/mobile 运行 `npx cap add android`。');
  process.exit(1);
}

const env = { ...process.env };
if (!env.JAVA_HOME && process.platform === 'win32') {
  const candidate = 'C:\\Program Files\\Microsoft\\jdk-17.0.6.10-hotspot';
  if (fs.existsSync(candidate)) env.JAVA_HOME = candidate;
}
if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
  const candidate = process.platform === 'win32'
    ? path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk')
    : path.join(env.HOME || '', 'Android', 'Sdk');
  if (fs.existsSync(candidate)) env.ANDROID_HOME = candidate;
}

console.log(`运行 ${gradlew} ${task}（${androidDir}）`);
const result = spawnSync(gradlew, [task], {
  cwd: androidDir,
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
process.exit(result.status === null ? 1 : result.status);
