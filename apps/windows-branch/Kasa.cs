using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("İşletme Kontrol · Kasa")]
[assembly: AssemblyVersion("1.0.0.0")]

internal sealed class Kasa : Form
{
    private readonly WebView2 view = new WebView2();
    private readonly Label message = new Label {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        Text = "Test kasası açılıyor…", ForeColor = Color.White, Font = new Font("Segoe UI", 14)
    };

    private readonly Button expand = ActionButton("Tam ekran", 142);
    private Rectangle normalBounds;
    private bool maximized;
    private bool full;

    private static Button ActionButton(string text, int width)
    {
        var b = new Button {
            Dock = DockStyle.Right, Width = width, Text = text, AccessibleName = text,
            BackColor = Color.FromArgb(17,19,20), ForeColor = Color.FromArgb(0,245,184),
            Font = new Font("Segoe UI", 11, FontStyle.Bold), FlatStyle = FlatStyle.Flat,
            UseVisualStyleBackColor = false, Cursor = Cursors.Hand
        };
        b.FlatAppearance.BorderSize = 0;
        b.FlatAppearance.MouseOverBackColor = Color.FromArgb(37,44,48);
        b.FlatAppearance.MouseDownBackColor = Color.FromArgb(23,58,50);
        return b;
    }

    // Only change the bounds of this window. No system shortcuts, shell or desktop settings.
    private void ToggleSize()
    {
        SuspendLayout();
        if (!full) {
            maximized = WindowState == FormWindowState.Maximized;
            normalBounds = maximized ? RestoreBounds : Bounds;
            var monitor = Screen.FromControl(this);
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = monitor.Bounds;
        } else {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = normalBounds;
            if (maximized) WindowState = FormWindowState.Maximized;
        }
        full = !full;
        try { new Notes(Path.Combine(Path.GetDirectoryName(DataFolder), "pencere.txt")).Set("tam-ekran", full ? "1" : null); } catch (Exception) { }
        expand.Text = expand.AccessibleName = full ? "Pencereye dön" : "Tam ekran";
        ResumeLayout();
        view.Focus();
    }

    private readonly Policy site;
    private readonly Button retry = ActionButton("Yenile", 120);
    private readonly Button printers = ActionButton("Yazıcılar", 132);
    private readonly System.Windows.Forms.Timer keyTimer = new System.Windows.Forms.Timer { Interval = 5000 };
    private readonly System.Windows.Forms.Timer localTimer = new System.Windows.Forms.Timer { Interval = 1000 };
    private bool printingLocal;
    private bool ready;
    private bool navigating;

    // The till prints by itself: it joins the panel as this terminal's device bridge.
    private Bridge bridge;
    private PanelLink link;
    private CancellationTokenSource bridgeStop;
    private string bridgeKey;
    private PrintModes modes;

    // Keeps the screen and the PC awake while the till is open. Applies to this program only.
    [DllImport("kernel32.dll")]
    private static extern uint SetThreadExecutionState(uint state);
    private const uint KeepAwake = 0x80000000 | 0x00000001 | 0x00000002;
    private EventWaitHandle wake;
    private bool readingKey;

    private string DataFolder
    {
        get {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "IsletmeKontrol", "BranchTest", site.Profile, "Yazdirma");
        }
    }

    private void Log(string line)
    {
        try {
            var path = Path.Combine(DataFolder, "gunluk.log");
            Directory.CreateDirectory(DataFolder);
            lock (keyTimer) {
                var file = new FileInfo(path);
                if (file.Exists && file.Length > 1000000) {
                    File.Delete(path + ".eski");
                    File.Move(path, path + ".eski");
                }
                File.AppendAllText(path, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + line + Environment.NewLine);
            }
        } catch (Exception) { }
    }

    private void StopBridge()
    {
        if (bridgeStop != null) bridgeStop.Cancel();
        if (link != null) link.Dispose();
        bridge = null;
        link = null;
        bridgeStop = null;
        bridgeKey = null;
    }

    /// <summary>The terminal key is created when the operator pairs the till in the page.
    /// It is read from this site's own storage and kept in memory only.</summary>
    private async void ReadKey(object sender, EventArgs args)
    {
        if (readingKey || !ready || navigating || IsDisposed) return;
        readingKey = true;
        try {
            var core = view.CoreWebView2;
            if (core == null || !site.Screen(core.Source)) return;
            var key = Json.Parse(await core.ExecuteScriptAsync("localStorage.getItem('ik.pos.terminal')")) as string;
            if (IsDisposed || !site.Screen(core.Source)) return;
            if (key != null && !Regex.IsMatch(key, @"\Aipt_[A-Za-z0-9._~+/=-]{16,400}\z")) key = null;
            if (key == bridgeKey) return;
            StopBridge();
            if (key != null) {
                bridgeKey = key;
                bridgeStop = new CancellationTokenSource();
                link = new PanelLink(site.Origin, key);
                bridge = new Bridge(link, new WindowsPorts(), DataFolder, Log, () => System.Media.SystemSounds.Exclamation.Play());
                bridge.Drawing = (modes ?? (modes = new PrintModes(DataFolder))).For;
                bridge.Changed += () => { try { if (!IsDisposed) BeginInvoke(new Action(ShowPrinters)); } catch (Exception) { } };
                var running = bridge.Run(bridgeStop.Token);
                Log("Kasa eşlendi; yazıcı köprüsü başlatıldı.");
            }
            ShowPrinters();
        } catch (Exception) {
        } finally {
            readingKey = false;
        }
    }

    // The sale screen cannot reach a printer and this window accepts no messages from the page.
    // So the page leaves receipts it built while the server was unreachable in its own storage;
    // the till reads them here, prints, and writes the outcome back. The mark tells the page a till is present.
    private const string LocalRead =
        "(function(){try{localStorage.setItem('ik.pos.till',JSON.stringify({at:Date.now()}));" +
        "var q=JSON.parse(localStorage.getItem('ik.pos.lp.q')||'[]');if(!q.length)return '';" +
        "localStorage.setItem('ik.pos.lp.q','[]');return JSON.stringify({now:Date.now(),jobs:q});}catch(e){return '';}})()";

    private async void PrintLocal(object sender, EventArgs args)
    {
        if (printingLocal || !ready || navigating || IsDisposed) return;
        var b = bridge;
        if (b == null) return;
        printingLocal = true;
        try {
            var core = view.CoreWebView2;
            if (core == null || !site.Screen(core.Source)) return;
            var taken = Json.Parse(await core.ExecuteScriptAsync(LocalRead)) as string;
            if (string.IsNullOrEmpty(taken) || taken.Length > 4000000) return;
            var batch = Json.Parse(taken);
            var now = Json.Number(batch, "now") ?? 0;
            foreach (var job in Json.Array(Json.Get(batch, "jobs")) ?? new List<object>()) {
                var id = Json.Text(job, "id");
                if (string.IsNullOrEmpty(id)) continue;
                Dictionary<string, object> result;
                // A receipt left by a page that has since gone away is not printed late.
                if (Math.Abs(now - (Json.Number(job, "at") ?? 0)) > 60000)
                    result = new Dictionary<string, object> { { "ok", false }, { "code", "TIMEOUT" }, { "error", "Fiş zamanında alınamadı." } };
                else
                    result = await b.PrintLocal(job);
                if (IsDisposed || view.CoreWebView2 == null || !site.Screen(view.CoreWebView2.Source)) return;
                await view.CoreWebView2.ExecuteScriptAsync(
                    "(function(id,res){try{res.at=Date.now();var r=JSON.parse(localStorage.getItem('ik.pos.lp.r')||'{}');r[id]=res;" +
                    "localStorage.setItem('ik.pos.lp.r',JSON.stringify(r));}catch(e){}})(" + Json.Write(id) + "," + Json.Write(result) + ")");
            }
        } catch (Exception e) {
            Log("Yerel fiş okunamadı: " + e.Message);
        } finally {
            printingLocal = false;
        }
    }

    private void ShowPrinters()
    {
        var b = bridge;
        var good = b != null && b.Connected && !b.Blocked && b.Printers.Count > 0 && b.Printers.All(p => p.Problem == null && p.Offline == null);
        var bad = b != null && (b.Blocked || !b.Connected || b.Printers.Any(p => p.Problem != null || p.Offline != null));
        printers.ForeColor = good ? Color.FromArgb(0, 245, 184) : bad ? Color.FromArgb(255, 176, 64) : Color.White;
        printers.Text = printers.AccessibleName = bad ? "Yazıcılar !" : "Yazıcılar";
    }
    private Kasa(Policy policy)
    {
        site = policy;
        Text = "İşletme Kontrol · Kasa · " + site.Origin;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(560, 420);
        StartPosition = FormStartPosition.Manual;
        Load += (_, e) => {
            // Size after initial DPI scaling, staying within the operator's work area.
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize = new Size(Math.Min(MinimumSize.Width, area.Width), Math.Min(MinimumSize.Height, area.Height));
            Size = new Size(Math.Min(1280 * DeviceDpi / 96, area.Width * 9 / 10),
                Math.Min(900 * DeviceDpi / 96, area.Height * 9 / 10));
            Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
        };
        BackColor = Color.FromArgb(17, 19, 20);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.CreationProperties = new CoreWebView2CreationProperties {
            UserDataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "IsletmeKontrol", "BranchTest", site.Profile, "WebView2"),
            IsInPrivateModeEnabled = false
        };
        var controls = new Panel { Dock = DockStyle.Top, Height = 48, BackColor = BackColor };
        var minimize = ActionButton("Küçült", 92);
        var close = ActionButton("Kapat", 86);
        close.ForeColor = Color.White;
        controls.Controls.Add(new Label {
            Text = "Test  ·  " + site.Origin, Font = new Font("Segoe UI", 11, FontStyle.Bold),
            Padding = new Padding(12, 0, 0, 0), TextAlign = ContentAlignment.MiddleLeft,
            Dock = DockStyle.Fill, ForeColor = Color.White, AutoEllipsis = true
        });
        controls.Controls.Add(printers);
        printers.ForeColor = Color.White;
        printers.Click += (_, e) => { using (var window = new Printers(() => bridge, modes ?? (modes = new PrintModes(DataFolder)), DataFolder, site.Origin)) window.ShowDialog(this); };
        keyTimer.Tick += ReadKey;
        localTimer.Tick += PrintLocal;
        controls.Controls.Add(retry);
        retry.Enabled = false;
        retry.Click += (_, e) => Reconnect();
        controls.Controls.Add(expand);
        controls.Controls.Add(minimize);
        controls.Controls.Add(close);
        expand.Click += (_, e) => ToggleSize();
        minimize.Click += (_, e) => WindowState = FormWindowState.Minimized;
        close.Click += (_, e) => Close();
        FormClosed += (_, e) => {
            keyTimer.Stop();
            localTimer.Stop();
            StopBridge();
            try { SetThreadExecutionState(0x80000000); } catch (Exception) { }
            try { File.Delete(Path.Combine(DataFolder, "acik.txt")); } catch (Exception) { }
        };
        KeyPreview = true;
        KeyDown += (_, e) => { if (e.KeyCode == Keys.F11) { e.Handled = true; ToggleSize(); } };
        view.KeyDown += (_, e) => { if (e.KeyCode == Keys.F11) { e.Handled = true; ToggleSize(); } };
        FormClosing += (_, e) => {
            if (ready && e.CloseReason == CloseReason.UserClosing)
                e.Cancel = MessageBox.Show(this, "Ödeme ve eşitleme tamamlandıysa kasayı kapatabilirsiniz. Kapatılsın mı?",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes;
        };
        var content = new Panel { Dock = DockStyle.Fill };
        content.Controls.Add(view);
        content.Controls.Add(message);
        message.BringToFront();
        Controls.Add(content);
        Controls.Add(controls);
        Shown += Start;
    }

    /// <summary>A second start of the till brings this window to the front.</summary>
    private void Listen(EventWaitHandle signal)
    {
        wake = signal;
        ThreadPool.RegisterWaitForSingleObject(signal, (_, timedOut) => {
            try {
                if (IsDisposed) return;
                BeginInvoke(new Action(() => {
                    if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                    Activate();
                }));
            } catch (Exception) { }
        }, null, Timeout.Infinite, false);
    }

    private async void Start(object sender, EventArgs args)
    {
        try
        {
            try {
                // The same preference as last time; a till normally runs full screen.
                if (!full && new Notes(Path.Combine(Path.GetDirectoryName(DataFolder), "pencere.txt")).Get("tam-ekran") == "1") ToggleSize();
                var open = Path.Combine(DataFolder, "acik.txt");
                if (File.Exists(open)) Log("Önceki oturum düzgün kapanmamış (elektrik kesintisi ya da çökme olabilir).");
                Directory.CreateDirectory(DataFolder);
                File.WriteAllText(open, DateTime.Now.ToString("o"));
                SetThreadExecutionState(KeepAwake);
            } catch (Exception) { }
            await view.EnsureCoreWebView2Async();
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            view.AllowExternalDrop = false;
            var settings = core.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.IsWebMessageEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false;
            core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.DownloadStarting += (_, e) => e.Cancel = true;
            settings.IsBuiltInErrorPageEnabled = false;
            core.BasicAuthenticationRequested += (_, e) => e.Cancel = true;
            core.ClientCertificateRequested += (_, e) => e.Cancel = true;
            core.ServerCertificateErrorDetected += (_, e) => e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
            core.FrameNavigationStarting += (_, e) => e.Cancel = true;
            core.NewWindowRequested += (_, e) => {
                e.Handled = true;
                if (!e.IsUserInitiated) return;
                var address = e.Uri;
                BeginInvoke(new Action(() => {
                    if (site.Screen(address)) Navigate(address);
                    else MessageBox.Show(this, "Bu bağlantıyı yönetim cihazınızdan açın.", Text);
                }));
            };
            core.WebResourceRequested += (_, e) => {
                if (!site.Request(e.Request.Uri, e.Request.Method))
                    e.Response = core.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "Cache-Control: no-store");
            };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            core.NavigationStarting += (_, e) => {
                // An update or restored network must never restart an active till silently.
                if (!site.CanNavigate(e.Uri, core.Source, ready, navigating)) {
                    e.Cancel = true;
                    if (ready) retry.Text = "Yenile *";
                    return;
                }
                navigating = true;
                retry.Enabled = false;
            };
            core.NavigationCompleted += (_, e) => {
                if (!navigating) return;
                navigating = false;
                retry.Enabled = true;
                ready = e.IsSuccess && e.HttpStatusCode < 400 && site.Screen(core.Source);
                retry.Text = ready ? "Yenile" : "Tekrar dene";
                message.Visible = !ready;
                if (ready) { keyTimer.Start(); localTimer.Start(); ReadKey(null, EventArgs.Empty); }
                if (!ready) {
                    message.Text = "Test kasası açılamadı. Ağı, sertifikayı ve sunucuyu kontrol edin.\nBağlantı geri gelince Tekrar dene’ye dokunun.";
                    message.BringToFront();
                }
            };
            core.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited &&
                    e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
                Log("Kasa ekranı durdu: " + e.ProcessFailedKind + ".");
                // Only the page stopped: it can be opened again without restarting the till.
                var page = e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited;
                ready = false;
                navigating = false;
                retry.Enabled = page;
                retry.Text = "Tekrar dene";
                message.Text = page
                    ? "Kasa ekranı durdu. Tekrar dene’ye dokunun. Son ödeme sonucunu kontrol etmeden tekrar işlem yapmayın."
                    : "Kasa durdu. Uygulamayı kapatıp açın. Son ödeme sonucunu kontrol etmeden tekrar işlem yapmayın.";
                message.Show();
                message.BringToFront();
            };
            Navigate(site.Origin + "/satis");
        }
        catch (Exception) {
            if (!IsDisposed) message.Text = "Kasa açılamadı. Microsoft Edge WebView2 Runtime’ı güncelleyin ve uygulamayı yeniden açın.";
        }
    }

    private void Reconnect()
    {
        Navigate(site.Origin + "/satis");
    }

    private void Navigate(string address)
    {
        if (navigating || !site.Screen(address)) return;
        if (ready && MessageBox.Show(this, "Ekran değişecek. Ödeme ve eşitleme bitti mi? Kaydedilmemiş bilgiler kaybolabilir.",
            Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        navigating = true;
        retry.Enabled = false;
        retry.Text = "Açılıyor";
        view.CoreWebView2.Navigate(address);
    }

    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            if (Setup.Elevated()) {
                Setup.Configure();
                return;
            }
            var site = Setup.Read();
            if (site == null) {
                MessageBox.Show("Test adresi tanımlı değil veya geçersiz. KasaSube.exe dosyasına sağ tıklayıp Yönetici olarak çalıştır seçeneğiyle test adresini kaydedin.");
                return;
            }
            bool created;
            using (var single = new System.Threading.Mutex(false, @"Local\IsletmeKontrolKasa-" + site.Profile, out created))
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\IsletmeKontrolKasaOne-" + site.Profile)) {
                if (!created) {
                    // Already open: show that window instead of a second one.
                    signal.Set();
                    return;
                }
                CoreWebView2Environment.SetLoaderDllFolderPath(AppDomain.CurrentDomain.BaseDirectory);
                var till = new Kasa(site);
                till.Listen(signal);
                Application.Run(till);
            }
        } catch (Exception) {
            MessageBox.Show("Başlatılamadı. Kurulum dosyalarını, WebView2 Runtime sürümünü ve Windows izinlerini kontrol edin.");
        }
    }
}
