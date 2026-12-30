package com.parkeunbin.frame;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * EUNIVers v2.2.4 자동 업데이트 플러그인.
 * GitHub 릴리즈 APK를 캐시 폴더에 다운로드(진행률 이벤트)한 뒤 패키지 설치 화면을 연다.
 * 설치 권한(알 수 없는 앱 설치)이 없으면 권한 설정 화면으로 보내고 status=permission을 돌려준다.
 */
@CapacitorPlugin(name = "EuniUpdate")
public class EuniUpdatePlugin extends Plugin {

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String url = call.getString("url");
        String name = call.getString("name");
        if (url == null || !url.startsWith("https://")) {
            call.reject("bad url");
            return;
        }
        if (name == null || !name.toLowerCase().endsWith(".apk")) {
            name = "EUNIVers-update.apk";
        }
        final String fileName = new File(name).getName();
        new Thread(() -> {
            try {
                Context ctx = getContext();
                File dir = new File(ctx.getCacheDir(), "update");
                if (!dir.exists()) dir.mkdirs();
                File out = new File(dir, fileName);
                download(url, out);
                JSObject ret = new JSObject();
                if (Build.VERSION.SDK_INT >= 26
                        && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + ctx.getPackageName()));
                    perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(perm);
                    ret.put("status", "permission");
                    call.resolve(ret);
                    return;
                }
                Uri uri = FileProvider.getUriForFile(
                        ctx, ctx.getPackageName() + ".fileprovider", out);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(install);
                ret.put("status", "installing");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("update download failed: " + e.getMessage(), e);
            }
        }).start();
    }

    private void download(String url, File out) throws Exception {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "EUNIVers");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                current = loc;
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("http " + code);
            }
            long total = conn.getContentLengthLong();
            long received = 0;
            long lastNotify = 0;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream fos = new FileOutputStream(out)) {
                byte[] buf = new byte[262144];
                int n;
                while ((n = in.read(buf)) != -1) {
                    fos.write(buf, 0, n);
                    received += n;
                    long now = System.currentTimeMillis();
                    if (now - lastNotify > 400) {
                        lastNotify = now;
                        JSObject p = new JSObject();
                        p.put("received", received);
                        p.put("total", total);
                        notifyListeners("progress", p);
                    }
                }
            } finally {
                conn.disconnect();
            }
            if (total > 0 && received != total) {
                throw new Exception("incomplete download " + received + "/" + total);
            }
            JSObject p = new JSObject();
            p.put("received", received);
            p.put("total", total > 0 ? total : received);
            notifyListeners("progress", p);
            return;
        }
        throw new Exception("too many redirects");
    }
}
