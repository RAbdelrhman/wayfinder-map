const { withAndroidManifest, withMainApplication, withDangerousMod, AndroidConfig } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

function register(source) {
  const anchor = 'PackageList(this).packages.apply {';
  if (source.includes('add(AppUpdatesPackage())')) return source;
  if (!source.includes(anchor)) throw new Error('Cannot register Wayfinder updates in MainApplication');
  return source.replace(anchor, anchor + '\n          add(AppUpdatesPackage())');
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = function withAppUpdates(config) {
  config = withMainApplication(config, mod => {
    mod.modResults.contents = register(mod.modResults.contents);
    return mod;
  });
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults;
    const permission = 'android.permission.REQUEST_INSTALL_PACKAGES';
    if (!manifest.manifest['uses-permission']?.some(entry => entry.$['android:name'] === permission)) {
      AndroidConfig.Permissions.addPermission(manifest, permission);
    }
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const authority = 'com.abdelrhr.wayfinder.updates';
    app.provider ??= [];
    if (!app.provider.some(provider => provider.$['android:authorities'] === authority)) {
      app.provider.push({
        $: {
          'android:name': 'com.abdelrhr.wayfinder.AppUpdatesPackage$Provider',
          'android:authorities': authority,
          'android:exported': 'false',
          'android:grantUriPermissions': 'true',
        },
        'meta-data': [{
          $: { 'android:name': 'android.support.FILE_PROVIDER_PATHS', 'android:resource': '@xml/update_paths' },
        }],
      });
    }
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const main = path.join(mod.modRequest.platformProjectRoot, 'app/src/main');
    const java = path.join(main, 'java/com/abdelrhr/wayfinder');
    await fs.mkdir(java, { recursive: true });
    await fs.mkdir(path.join(main, 'res/xml'), { recursive: true });
    await fs.copyFile(path.join(__dirname, 'withAppUpdates.java'), path.join(java, 'AppUpdatesPackage.java'));
    await fs.writeFile(path.join(main, 'res/xml/update_paths.xml'),
      '<paths><cache-path name="updates" path="updates/" /></paths>');
    return mod;
  }]);
};
module.exports.register = register;
