using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Deneme Kasası · Windows Final Test")]
[assembly: AssemblyVersion("10.0.0.0")]

internal sealed class Kasa : Form
{
    private readonly WebView2 view = new WebView2();
    private readonly Label message = new Label {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        Text = "Örnek kasa açılıyor…", ForeColor = Color.White, Font = new Font("Segoe UI", 14)
    };

    private Kasa()
    {
        Text = "Deneme Kasası · Windows Final Test · Örnek veriler";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        WindowState = FormWindowState.Maximized;
        MinimumSize = new Size(760, 540);
        BackColor = Color.FromArgb(20, 44, 38);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.CreationProperties = new CoreWebView2CreationProperties {
            UserDataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DenemeKasa", "WebView2"),
            IsInPrivateModeEnabled = true
        };
        Controls.Add(view);
        Controls.Add(message);
        message.BringToFront();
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
                if (e.IsSuccess) {
                    message.Hide();
                    view.Focus();
                } else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) {
                    ShowError("Kasa yüklenemedi. Paketi yeniden çıkarıp uygulamayı açın.");
                }
            };
            core.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    ShowError("Kasa oturumu kapandı. Yeniden başlatmak için uygulamayı kapatıp açın.");
            };
            core.Navigate(Policy.Home);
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
        var stream = mime == null ? null : Assembly.GetExecutingAssembly().GetManifestResourceStream(path);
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
