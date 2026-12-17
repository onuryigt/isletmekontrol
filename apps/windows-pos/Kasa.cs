using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Karaali · Windows Pilot")]
[assembly: AssemblyVersion("11.0.0.0")]

internal sealed partial class Kasa : Form
{
    private readonly WebView2 view = new WebView2();
    private readonly Label message = new Label {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        Text = "Örnek kasa açılıyor…", ForeColor = Color.White, Font = new Font("Segoe UI", 14)
    };

    private readonly Button expand = ActionButton("Tam ekran", 142);
    private Rectangle normalBounds;
    private bool maximized;
    private bool full;

    private static Button ActionButton(string text, int width)
    {
        var b = new Button {
            Dock = DockStyle.Right, Width = width, Text = text, AccessibleName = text,
            BackColor = Color.FromArgb(20,44,38), ForeColor = Color.FromArgb(114,255,211),
            Font = new Font("Segoe UI", 11, FontStyle.Bold), FlatStyle = FlatStyle.Flat,
            UseVisualStyleBackColor = false, Cursor = Cursors.Hand
        };
        b.FlatAppearance.BorderSize = 0;
        b.FlatAppearance.MouseOverBackColor = Color.FromArgb(38,76,65);
        b.FlatAppearance.MouseDownBackColor = Color.FromArgb(56,97,85);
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
        expand.Text = expand.AccessibleName = full ? "Pencereye dön" : "Tam ekran";
        ResumeLayout();
        view.Focus();
    }

    private Kasa()
    {
        Text = "Karaali · Windows Pilot · Örnek veriler";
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
        BackColor = Color.FromArgb(20, 44, 38);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.CreationProperties = new CoreWebView2CreationProperties {
            UserDataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DenemeKasa", "WebView2"),
            IsInPrivateModeEnabled = true
        };
        var controls = new Panel { Dock = DockStyle.Top, Height = 48, BackColor = BackColor };
        var minimize = ActionButton("Küçült", 92);
        var close = ActionButton("Kapat", 86);
        close.ForeColor = Color.White;
        controls.Controls.Add(new Label {
            Text = "Karaali  ·  Yerel deneme", Font = new Font("Segoe UI", 11, FontStyle.Bold),
            Padding = new Padding(12, 0, 0, 0), TextAlign = ContentAlignment.MiddleLeft,
            Dock = DockStyle.Fill, ForeColor = Color.White, AutoEllipsis = true
        });
        controls.Controls.Add(update);
        update.Click += (_, e) => ReviewUpdate();
        controls.Controls.Add(expand);
        controls.Controls.Add(minimize);
        controls.Controls.Add(close);
        expand.Click += (_, e) => ToggleSize();
        minimize.Click += (_, e) => WindowState = FormWindowState.Minimized;
        close.Click += (_, e) => Close();
        var content = new Panel { Dock = DockStyle.Fill };
        content.Controls.Add(view);
        content.Controls.Add(message);
        message.BringToFront();
        Controls.Add(content);
        Controls.Add(controls);
        Shown += Start;
    }

    private async void Start(object sender, EventArgs args)
    {
        try
        {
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
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.DownloadStarting += (_, e) => e.Cancel = true;
            core.FrameNavigationStarting += (_, e) => e.Cancel = true;
            core.NavigationStarting += (_, e) => e.Cancel = Policy.Resource(e.Uri, "GET", true) == null;
            core.WebResourceRequested += Serve;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            core.NavigationCompleted += (_, e) => {
                if (activating) {
                    trialReady = e.IsSuccess;
                    if (!e.IsSuccess) trialError = true;
                    return;
                }
                if (e.IsSuccess) {
                    message.Hide();
                    view.Focus();
                    if (!checkedOnce) BeginUpdates();
                } else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) {
                    ShowError("Kasa yüklenemedi. Paketi yeniden çıkarıp uygulamayı açın.");
                }
            };
            core.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) {
                    trialError = true;
                    ShowError("Kasa oturumu kapandı. Yeniden başlatmak için uygulamayı kapatıp açın.");
                }
            };
            core.Navigate(Policy.Setup);
        }
        catch (Exception)
        {
            if (!IsDisposed)
                ShowError("Kasa başlatılamadı. ZIP dosyasının tamamını çıkarın.\n" +
                    "Microsoft Edge WebView2 Runtime ve .NET Framework 4.8 sürümlerini kontrol edin.");
        }
    }

    private void ShowError(string text)
    {
        message.Text = text;
        message.Show();
        message.BringToFront();
    }

    private void Serve(object sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var env = view.CoreWebView2.Environment;
        var path = Policy.Resource(e.Request.Uri, e.Request.Method,
            e.ResourceContext == CoreWebView2WebResourceContext.Document);
        var mime = path == null ? null : Policy.Mime(path);
        var stream = mime == null ? null : active != null ? active.Open(path)
            : Assembly.GetExecutingAssembly().GetManifestResourceStream(path);
        e.Response = stream == null
            ? env.CreateWebResourceResponse(null, 403, "Forbidden", Policy.Headers)
            : env.CreateWebResourceResponse(stream, 200, "OK", Policy.Headers + "Content-Type: " + mime + "\r\n");
    }

    [STAThread]
    private static void Main()
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(AppDomain.CurrentDomain.BaseDirectory);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Kasa());
    }
}
