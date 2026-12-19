'use strict';
// electron-builder afterPack hook.
// macOS refuses to run unsigned Apple Silicon apps ("damaged" error). Without a Developer ID
// certificate we ad-hoc sign the app so it runs after the user clears the download quarantine.
// When a real certificate is configured (CSC_LINK / CSC_NAME), electron-builder signs instead.
const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK || process.env.CSC_NAME) return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  console.log('  • ad-hoc signing', app);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
