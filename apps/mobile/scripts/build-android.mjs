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

function javaMajor(javaHome) {
  try {
    const releaseFile = path.join(javaHome, 'release');
    if (!fs.existsSync(releaseFile)) return undefined;
    const match = /JAVA_VERSION="([^"]+)"/.exec(fs.readFileSync(releaseFile, 'utf8'));
    return match ? Number(match[1].split('.')[0]) : undefined;
  } catch { return undefined; }
}

function findJdk21() {
  const roots = [];
  if (process.platform === 'win32') {
    if (env.ProgramFiles) roots.push(env.ProgramFiles);
    if (env['ProgramFiles(x86)']) roots.push(env['ProgramFiles(x86)']);
    if (env.LOCALAPPDATA) roots.push(path.join(env.LOCALAPPDATA, 'Programs', 'Eclipse Adoptium'));
    if (env.USERPROFILE) roots.push(path.join(env.USERPROFILE, '.jdks'), path.join(env.USERPROFILE, 'tools'));
  } else {
    roots.push('/usr/lib/jvm', '/Library/Java/JavaVirtualMachines');
  }
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!/(jdk[-_]?21|java-21|temurin-21|microsoft-jdk-21)/i.test(entry)) continue;
        const candidate = path.join(root, entry);
        if (fs.existsSync(path.join(candidate, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'))) return candidate;
      }
    } catch { /* ignore */ }
  }
  return '';
}

if (env.JAVA_HOME && javaMajor(env.JAVA_HOME) !== undefined && javaMajor(env.JAVA_HOME) < 21) {
  const jdk21 = findJdk21();
  if (jdk21) {
    console.log(`JAVA_HOME 为 Java ${javaMajor(env.JAVA_HOME)}，Capacitor 7.6 插件需要 Java 21；改用 ${jdk21}`);
    env.JAVA_HOME = jdk21;
  } else {
    console.error(`当前 JAVA_HOME 为 Java ${javaMajor(env.JAVA_HOME)}，但 Capacitor 7.6 插件需要 Java 21。请安装 JDK 21 并设置 JAVA_HOME。`);
    process.exit(1);
  }
}
if (!env.JAVA_HOME) {
  const jdk21 = findJdk21();
  if (jdk21) env.JAVA_HOME = jdk21;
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
