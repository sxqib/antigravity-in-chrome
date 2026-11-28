#!/usr/bin/env node
/**
 * Registers the `com.antigravity.browser_extension` Chrome Native Messaging Host
 * on Windows, macOS, or Linux.
 *
 * Usage:
 *   node native-host/install-native-host.mjs --extension-id <32-char-chrome-extension-id>
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const HOST_NAME = 'com.antigravity.browser_extension';

function parseArgs() {
  const args = process.argv.slice(2);
  let extensionId = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--extension-id' && args[i + 1]) {
      extensionId = args[i + 1].trim();
      i++;
    }
  }
  return { extensionId };
}

async function main() {
  const { extensionId } = parseArgs();
  if (!extensionId || !/^[a-p]{32}$/.test(extensionId)) {
    console.error(
      'Usage: node native-host/install-native-host.mjs --extension-id <32-char-extension-id>'
    );
    console.error('Find your Extension ID at chrome://extensions after loading `extension/`.');
    process.exit(1);
  }

  const rootDir = path.resolve(import.meta.dirname, '..');
  const hostScript = path.join(rootDir, 'native-host', 'host.mjs');
  const installDir = path.join(os.homedir(), '.antigravity-in-chrome');
  await fs.mkdir(installDir, { recursive: true });

  let executablePath;
  let manifestPath;

  if (process.platform === 'win32') {
    executablePath = path.join(installDir, 'antigravity-native-host.cmd');
    await fs.writeFile(
      executablePath,
      `@echo off\r\n"${process.execPath}" "${hostScript}" %*\r\n`,
      'utf8'
    );
    manifestPath = path.join(installDir, `${HOST_NAME}.json`);
  } else {
    executablePath = path.join(installDir, 'antigravity-native-host.sh');
    await fs.writeFile(
      executablePath,
      `#!/usr/bin/env bash\nexec "${process.execPath}" "${hostScript}" "$@"\n`,
      { mode: 0o755 }
    );
    const chromeDir =
      process.platform === 'darwin'
        ? path.join(
            os.homedir(),
            'Library',
            'Application Support',
            'Google',
            'Chrome',
            'NativeMessagingHosts'
          )
        : path.join(os.homedir(), '.config', 'google-chrome', 'NativeMessagingHosts');
    await fs.mkdir(chromeDir, { recursive: true });
    manifestPath = path.join(chromeDir, `${HOST_NAME}.json`);
  }

  const manifest = {
    name: HOST_NAME,
    description: 'Antigravity in Chrome Native Messaging Host',
    path: executablePath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };

  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  if (process.platform === 'win32') {
    const regKey = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`;
    execFileSync('reg.exe', ['add', regKey, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], {
      stdio: 'inherit',
    });
  }

  console.log('Successfully installed Native Messaging Host!');
  console.log('Manifest:', manifestPath);
  console.log('Launcher:', executablePath);
  console.log('Switch Transport Mode to "Chrome Native Messaging Host" in the extension Settings tab.');
}

main().catch((err) => {
  console.error('Failed to install native host:', err);
  process.exit(1);
});
