package com.keylens;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.lang.reflect.Method;

/**
 * 取应用显示名与图标的旁路工具。
 *
 * <p>KeyLens 的 core 是静态 musl 的 Rust 程序，读不到 PackageManager；WebView 里也没有
 * 包管理 API。所以由 core 用 app_process 跑这个类：拿系统上下文里的 PackageManager，
 * 把包名换成「显示名 + 64px WebP 图标」，以 JSON 打到 stdout。
 *
 * <pre>
 *   app_process -Djava.class.path=/data/adb/modules/keylens/bin/klapps.dex /system \
 *       com.keylens.KlApps com.tencent.mm com.android.vending
 *   → [{"pkg":"com.tencent.mm","label":"微信","icon":"UklGR..."}]
 * </pre>
 *
 * icon 是 WebP（无前缀的 base64，空串表示取不到）；取不到时 label 回落到包名。
 */
public final class KlApps {
    private static final int ICON_PX = 144;

    private KlApps() {}

    public static void main(String[] args) {
        if (args.length == 0) {
            System.out.println("[]");
            return;
        }
        /* --labels：只给名字，不画图标。首屏先要名字，图标等滚到眼前再按批取。 */
        boolean labelsOnly = args[0].equals("--labels");
        int first = labelsOnly ? 1 : 0;
        try {
            // ActivityThread.systemMain() 会 new Handler，主线程必须先备好 Looper。
            android.os.Looper.prepareMainLooper();
            PackageManager pm = packageManager();
            StringBuilder out = new StringBuilder("[");
            for (int i = first; i < args.length; i++) {
                if (i > first) {
                    out.append(',');
                }
                out.append(entry(pm, args[i], labelsOnly));
            }
            out.append(']');
            System.out.println(out);
        } catch (Throwable t) {
            System.err.println("klapps: " + t);
            Throwable c = t;
            while (c.getCause() != null && c.getCause() != c) {
                c = c.getCause();
                System.err.println("klapps cause: " + c);
            }
            c.printStackTrace();
            System.exit(3);
        }
    }

    /** app_process 没有 Application，只能从 ActivityThread 的系统上下文里拿 PM。 */
    private static PackageManager packageManager() throws Exception {
        Class<?> at = Class.forName("android.app.ActivityThread");
        Object app = at.getMethod("systemMain").invoke(null);
        Object ctx = at.getMethod("getSystemContext").invoke(app);
        return (PackageManager) Context.class.getMethod("getPackageManager").invoke(ctx);
    }

    private static String entry(PackageManager pm, String pkg, boolean labelsOnly) {
        ApplicationInfo ai;
        try {
            ai = pm.getApplicationInfo(pkg, 0);
        } catch (Throwable t) {
            return "{\"pkg\":" + json(pkg) + ",\"label\":" + json(pkg) + ",\"icon\":\"\"}";
        }
        String label = pkg;
        try {
            CharSequence cs = pm.getApplicationLabel(ai);
            if (cs != null && cs.length() > 0) {
                label = cs.toString();
            }
        } catch (Throwable ignored) {
            // 标签读不到不算错，回落到包名。
        }
        String ic = labelsOnly ? "" : icon(pm, pkg);
        return "{\"pkg\":" + json(pkg) + ",\"label\":" + json(label) + ",\"icon\":\"" + ic + "\"}";
    }

    private static String icon(PackageManager pm, String pkg) {
        try {
            Drawable d = pm.getApplicationIcon(pkg);
            Bitmap bmp = draw(d);
            if (bmp == null) {
                return "";
            }
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (!bmp.compress(Bitmap.CompressFormat.WEBP_LOSSY, 80, buf)) {
                return "";
            }
            return Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable t) {
            return "";
        }
    }

    private static Bitmap draw(Drawable d) {
        Bitmap bmp = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        d.setBounds(0, 0, ICON_PX, ICON_PX);
        d.draw(c);
        return bmp;
    }

    private static String json(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            switch (ch) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (ch < 0x20) {
                        b.append(String.format("\\u%04x", (int) ch));
                    } else {
                        b.append(ch);
                    }
            }
        }
        return b.append('"').toString();
    }
}
