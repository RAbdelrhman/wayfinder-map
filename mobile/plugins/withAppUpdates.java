package com.abdelrhr.wayfinder;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.*;
import com.facebook.react.uimanager.ViewManager;
import java.io.*;
import java.net.URI;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.ZipFile;
import okhttp3.*;

public final class AppUpdatesPackage implements ReactPackage {
  public static final class Provider extends FileProvider {}

  @Override public List<ViewManager> createViewManagers(ReactApplicationContext context) {
    return Collections.emptyList();
  }

  @Override public List<NativeModule> createNativeModules(ReactApplicationContext context) {
    return Collections.singletonList(new Updates(context));
  }

  public static final class Updates extends ReactContextBaseJavaModule {
    private static final String APP = "com.abdelrhr.wayfinder";
    private static final String REPO = "RAbdelrhman/wayfinder-map";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    // Separate client: no session cookies, GitHub credentials or implicit redirects.
    private final OkHttpClient http = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).callTimeout(5, TimeUnit.MINUTES).build();
    private final PackageManager pm;
    private final ReactApplicationContext context;

    Updates(ReactApplicationContext context) {
      super(context);
      this.context = context;
      pm = context.getPackageManager();
    }

    @Override public String getName() { return "WayfinderUpdates"; }

    @Override public Map<String, Object> getConstants() {
      Map<String, Object> values = new HashMap<>();
      values.put("version", BuildConfig.VERSION_NAME);
      values.put("supported", Build.VERSION.SDK_INT >= 28 &&
          Arrays.asList(Build.SUPPORTED_ABIS).contains("arm64-v8a") && APP.equals(context.getPackageName()));
      return values;
    }

    private Response get(String url) throws IOException {
      return http.newCall(new Request.Builder().url(url).header("User-Agent", "Wayfinder-Android").build()).execute();
    }

    @ReactMethod public void releases(int page, Promise promise) {
      IO.execute(() -> {
        try (Response response = get("https://api.github.com/repos/" + REPO + "/releases?per_page=100&page=" + page)) {
          if (response.code() != 200) throw new IOException();
          promise.resolve(response.body().string());
        } catch (Exception e) {
          promise.reject("CHECK", "Cannot read releases");
        }
      });
    }

    private Response download(String url) throws IOException {
      String origin = "https://github.com/" + REPO + "/releases/download/";
      if (!url.startsWith(origin) || !url.substring(origin.length()).matches(
          "mobile-v[0-9.]+-[a-f0-9]{7,40}/Wayfinder-[0-9.]+-[a-f0-9]{8}-[a-f0-9]{32}-arm64[.]apk"))
        throw new IOException();
      Response response = get(url);
      if (!response.isRedirect()) return response;
      try (Response redirect = response) {
        URI target = URI.create(redirect.header("Location"));
        if (!"https".equals(target.getScheme()) || !"release-assets.githubusercontent.com".equals(target.getRawAuthority()) ||
            !target.getPath().startsWith("/github-production-release-asset/")) throw new IOException();
        return get(target.toString());
      }
    }

    private void verify(File file, String version) throws Exception {
      PackageInfo installed = pm.getPackageInfo(APP, PackageManager.GET_SIGNING_CERTIFICATES);
      PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
      if (apk == null || !APP.equals(apk.packageName) || !version.equals(apk.versionName) ||
          apk.getLongVersionCode() <= installed.getLongVersionCode() ||
          apk.applicationInfo == null || apk.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT)
        throw new SecurityException();
      int comparison = 0;
      String[] next = version.split("[.]");
      String[] current = installed.versionName.split("[.]");
      for (int i = 0; i < 3 && comparison == 0; i++)
        comparison = Integer.compare(Integer.parseInt(next[i]), Integer.parseInt(current[i]));
      Signature[] trusted = installed.signingInfo.getApkContentsSigners();
      if (comparison <= 0 || trusted.length == 0 ||
          !Arrays.equals(trusted, apk.signingInfo.getApkContentsSigners())) throw new SecurityException();
      try (ZipFile zip = new ZipFile(file)) {
        if (zip.stream().noneMatch(entry -> entry.getName().startsWith("lib/arm64-v8a/")))
          throw new SecurityException();
      }
    }

    @ReactMethod public void install(String url, String digest, String version, Promise promise) {
      IO.execute(() -> {
        File file = null;
        try {
          if (Build.VERSION.SDK_INT < 28) throw new SecurityException();
          if (!pm.canRequestPackageInstalls()) {
            launch(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + APP)), "permission", promise);
            return;
          }
          File dir = new File(context.getCacheDir(), "updates");
          dir.mkdirs();
          File[] previous = dir.listFiles();
          if (previous != null) for (File old : previous)
            if (old.lastModified() < System.currentTimeMillis() - 86400000L) old.delete();
          file = File.createTempFile("wayfinder", ".apk", dir);
          MessageDigest hash = MessageDigest.getInstance("SHA-256");
          try (Response response = download(url)) {
            if (response.code() != 200) throw new IOException();
            try (InputStream in = response.body().byteStream(); OutputStream out = new FileOutputStream(file)) {
              byte[] buffer = new byte[65536];
              long size = 0;
              for (int count; (count = in.read(buffer)) != -1;) {
                size += count;
                if (size > 300L * 1024 * 1024) throw new IOException();
                hash.update(buffer, 0, count);
                out.write(buffer, 0, count);
              }
            }
          }
          String actual = String.format(Locale.ROOT, "%064x", new java.math.BigInteger(1, hash.digest()));
          if (!actual.equals(digest)) throw new SecurityException();
          verify(file, version);
          Uri uri = FileProvider.getUriForFile(context, APP + ".updates", file);
          launch(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "installer", promise);
        } catch (Exception e) {
          if (file != null) file.delete();
          promise.reject("UPDATE", "Cannot prepare update");
        }
      });
    }

    private void launch(Intent intent, String result, Promise promise) {
      context.runOnUiQueueThread(() -> {
        try {
          Activity activity = context.getCurrentActivity();
          if (activity == null || !activity.hasWindowFocus()) throw new IllegalStateException();
          activity.startActivity(intent);
          promise.resolve(result);
        } catch (Exception e) {
          promise.reject("OPEN", "Cannot open Android settings or installer");
        }
      });
    }
  }
}
