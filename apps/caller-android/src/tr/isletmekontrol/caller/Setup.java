package tr.isletmekontrol.caller;

import android.app.Activity;
import android.app.job.JobScheduler;
import android.app.role.RoleManager;
import android.content.res.ColorStateList;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.UUID;
import org.json.JSONObject;

public final class Setup extends Activity {
    private LinearLayout panel;
    private TextView status;
    private boolean busy;
    private static final int NIGHT = 0xff0c0c0c, PRIMARY = 0xfffafafa, INK = 0xff111111;
    private static final int SURFACE = 0xff191919, BORDER = 0xff969696, PALE = 0xffbfbfbf, TEXT = 0xfffafafa;
    private static final int[] FOCUSED = {android.R.attr.state_focused};

    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(NIGHT);
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24), dp(40), dp(24), dp(40));
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(0, insets.getSystemWindowInsetTop(), 0, insets.getSystemWindowInsetBottom());
            return insets;
        });
        scroll.addView(panel);
        setContentView(scroll);
    }

    @Override protected void onResume() {
        super.onResume();
        if (!busy) draw();
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private <T extends View> T add(T v) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(12);
        panel.addView(v, lp);
        return v;
    }
    private TextView text(String value, int size, int color) {
        TextView t = add(new TextView(this));
        t.setText(value); t.setTextSize(size); t.setTextColor(color);
        return t;
    }
    private GradientDrawable surface(int fill, int border, int thickness, int radius) {
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(radius));
        bg.setColor(fill);
        bg.setStroke(dp(thickness), border);
        return bg;
    }
    private StateListDrawable control(int fill, int border, int radius) {
        StateListDrawable states = new StateListDrawable();
        states.addState(FOCUSED, surface(fill, fill == PRIMARY ? INK : 0xff93c5fd, 2, radius));
        states.addState(new int[0], surface(fill, border, 1, radius));
        return states;
    }
    private EditText input(String hint, int type, int max) {
        EditText e = add(new EditText(this));
        e.setHint(hint); e.setSingleLine(true); e.setInputType(type);
        e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});
        e.setBackground(control(SURFACE, BORDER, 10));
        e.setPadding(dp(14), dp(12), dp(14), dp(12));
        e.setMinHeight(dp(54)); e.setTextSize(16); e.setTextColor(TEXT); e.setHintTextColor(PALE);
        e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        return e;
    }
    private Button button(String title, boolean main, Runnable action) {
        Button b = add(new Button(this));
        b.setText(title); b.setAllCaps(false); b.setTextSize(16); b.setMinHeight(dp(54));
        b.setTextColor(main ? INK : TEXT);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(main ? 0x33111111 : 0x33ffffff),
            control(main ? PRIMARY : SURFACE, main ? PRIMARY : BORDER, 1000), null));
        b.setPadding(dp(16), dp(12), dp(16), dp(12));
        b.setOnClickListener(v -> { if (!busy) action.run(); });
        return b;
    }
    private void draw() {
        panel.removeAllViews();
        text("Kasa Telefonu · Pilot", 15, PRIMARY);
        JSONObject session;
        try { session = Store.session(this); }
        catch (Exception e) {
            text("Cihaz anahtarı okunamadı", 24, TEXT);
            text("Panelden eski bağlantıyı kaldırın, ardından bu telefondaki eşlemeyi silin.", 16, PALE);
            button("Yerel eşlemeyi sil", true, () -> { clear(); draw(); });
            return;
        }
        if (session == null) {
            text("Telefonu eşle", 28, TEXT);
            text("İşletmeye ait telefonda, paneldeki sunucu adresini ve tek kullanımlık kodu girin. Eşleme çağrı aktarımını açmaz.", 16, PALE);
            EditText url = input("https://sunucu.adresi", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, 240);
            EditText name = input("Cihaz adı", InputType.TYPE_CLASS_TEXT, 64);
            name.setText("Paket telefonu");
            EditText code = input("8 haneli eşleme kodu", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD, 8);
            button("Şubeyle eşle", true, () -> {
                String origin;
                try { origin = Policy.origin(url.getText().toString()); }
                catch (Exception e) { status.setText("Yalnızca https:// ile başlayan sunucu adresini girin."); return; }
                String pin = code.getText().toString(), label = name.getText().toString().trim();
                if (!pin.matches("[0-9]{8}") || label.isEmpty()) {
                    status.setText("Cihaz adını ve 8 haneli kodu kontrol edin."); return;
                }
                code.setText("");
                background("Eşleniyor…", () -> {
                    JSONObject paired = Api.pair(origin, pin, label);
                    try { Store.pair(this, paired); }
                    catch (Exception e) { Api.deliver(paired, null); throw e; }
                    return "Şubeyi kontrol edin. Aktarım henüz kapalı.";
                }, "Eşleme yapılamadı. Adresi, bağlantıyı ve kodun süresini kontrol edin.");
            });
        } else {
            boolean role = Store.role(this);
            if (!role) pause();
            boolean enabled = Store.active(this);
            text(session.optString("branchName"), 28, TEXT);
            text(session.optString("origin"), 15, PALE);
            text(enabled ? "Aktarım açık" : "Aktarım kapalı", 20, enabled ? 0xff86db8c : PALE);
            text("Yalnız işletme hattı içindir. Gelen Türkiye cep numarası, çağrı zamanı ve olay kimliği bu şubeye iletilir. Görüşme dinlenmez. Rehber ve arama geçmişi okunmaz.", 16, PALE);
            text("Android, rehberdeki kişilerin çağrılarını iletmeyebilir. Gizli ve sabit numaralar için kasada elle sipariş alın.", 15, PALE);
            if (enabled) {
                button("Aktarımı durdur", true, () -> { pause(); draw(); });
            } else if (!role) {
                RoleManager roles = getSystemService(RoleManager.class);
                if (roles != null && roles.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING)) {
                    text("Android’de arayan kimliği uygulaması olarak Kasa Telefonu’nu seçin. Bu işlem önceki uygulamanın yerini alır.", 15, PALE);
                    button("Arayan kimliği uygulamasını seç", true,
                        () -> startActivityForResult(roles.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING), 1));
                } else text("Bu cihaz arayan kimliği rolünü desteklemiyor.", 16, PALE);
            } else {
                CheckBox consent = add(new CheckBox(this));
                consent.setText("Bu işletme hattındaki çağrı bilgilerinin yukarıdaki şubeye iletilmesini onaylıyorum.");
                consent.setTextSize(16);
                consent.setMinHeight(dp(48));
                consent.setTextColor(TEXT);
                consent.setButtonTintList(new ColorStateList(
                    new int[][] {{android.R.attr.state_checked}, new int[0]}, new int[] {PRIMARY, PALE}));
                button("Aktarımı başlat", true, () -> {
                    if (!consent.isChecked() || !Store.role(this)) {
                        status.setText("Aktarımı açmak için rol ve onay gerekiyor."); return;
                    }
                    Store.prefs(this).edit().putBoolean("enabled", true).putString("epoch", UUID.randomUUID().toString())
                        .remove("last").apply();
                    draw();
                });
            }
            button("Bağlantıyı kontrol et", false, () -> background("Şube kontrol ediliyor…", () -> {
                try {
                    String branch = Api.status(session);
                    return "Sunucu bağlantısı doğrulandı. Şube: " + branch + ". Test çağrısı gönderilmedi.";
                } catch (Api.Failure e) {
                    if (e.status == 401) return "Eşleme geçersiz. Eski bağlantıyı kaldırıp tekrar eşleyin.";
                    if (e.status == 403) return "Şube veya telefon siparişleri kapalı. Paneli kontrol edin.";
                    if (e.status == 404) return "Sunucu bağlantı kontrolünü desteklemiyor. API sürümünü kontrol edin.";
                    if (e.status == 429) return "Çok sık kontrol edildi. Bir dakika sonra tekrar deneyin.";
                    throw e;
                }
            }, "Bağlantı doğrulanamadı. İnterneti ve sunucu adresini kontrol edin."));
            button("Eşlemeyi kaldır", false, () -> new android.app.AlertDialog.Builder(this)
                .setTitle("Şube bağlantısı kaldırılsın mı?")
                .setMessage("Aktarım durur ve bekleyen çağrılar silinir. Android ayarlarından önceki arayan kimliği uygulamanızı yeniden seçebilirsiniz.")
                .setNegativeButton("Vazgeç", null)
                .setPositiveButton("Kaldır", (d, id) -> {
                    clear();
                    background("Bağlantı kaldırılıyor…", () -> {
                        Api.deliver(session, null);
                        return "Eşleme kaldırıldı.";
                    }, "Telefon bağlantısı silindi. Panelden de bu cihazı kaldırın.");
                }).show());
        }
        status = text(Store.prefs(this).getString("last", ""), 15, PALE);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    private void pause() {
        Store.prefs(this).edit().putBoolean("enabled", false).remove("epoch").remove("last").commit();
        getSystemService(JobScheduler.class).cancelAll();
    }
    private void clear() {
        pause();
        Store.prefs(this).edit().clear().commit();
    }
    interface Action { String run() throws Exception; }
    private void background(String progress, Action action, String error) {
        busy = true;
        status.setText(progress);
        new Thread(() -> {
            String msg;
            try { msg = action.run(); }
            catch (Exception e) { msg = error; }
            String result = msg;
            runOnUiThread(() -> {
                busy = false;
                if (!isDestroyed() && !isFinishing()) {
                    draw(); status.setText(result);
                }
            });
        }).start();
    }
}
