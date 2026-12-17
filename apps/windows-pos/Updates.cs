using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Kasa
{
    private readonly Button update = ActionButton("Sürüm 1.0", 118);
    private static readonly string folder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DenemeKasa", "PilotUI");
    private static readonly string staged = Path.Combine(folder, "next.bin");
    private static readonly string installed = Path.Combine(folder, "verified.bin");
    private UiBundle active;
    private UiBundle candidate;
    private bool checkedOnce, activating, trialReady, trialError;
    private string status = "Güncellemeler denetleniyor.";

    private void Report(string text)
    {
        status = text;
        update.Text = update.AccessibleName = candidate == null
            ? "Sürüm " + (active == null ? "1.0" : active.Version)
            : "Yeni " + candidate.Version;
    }

    private async Task<bool> Flag(string script)
    {
        if (IsDisposed || view.IsDisposed || view.CoreWebView2.Source != Policy.Setup) return false;
        var read = view.CoreWebView2.ExecuteScriptAsync(script);
        return await Task.WhenAny(read, Task.Delay(1200)) == read && await read == "true" &&
            !IsDisposed && !view.IsDisposed && view.CoreWebView2.Source == Policy.Setup;
    }

    private async Task<bool> SafeWizard()
    {
        return await Flag("typeof window.karaaliCanUpdate === 'function' && window.karaaliCanUpdate() === true");
    }

    private async Task Activate(UiBundle next, string fromDisk)
    {
        // Always re-check after consent. Disable input during the final guard and trial.
        view.Enabled = false;
        try
        {
            if (!await SafeWizard())
            {
                if (fromDisk == null) candidate = next;
                Report("Şu an kurulum uygun değil. Açık ekran korunuyor.");
                return;
            }
            // Consume before the trial. A crash cannot cause a loop at the next launch.
            if (fromDisk != null) File.Delete(fromDisk);
            activating = true;
            trialReady = trialError = false;
            active = next;
            message.Text = "Arayüz denetleniyor…";
            message.Show();
            message.BringToFront();
            view.CoreWebView2.Navigate(Policy.Setup);
            var clock = System.Diagnostics.Stopwatch.StartNew();
            while (!IsDisposed && !trialError && clock.Elapsed < TimeSpan.FromSeconds(15))
            {
                await Task.Delay(200);
                if (trialReady && !trialError && await Flag("window.karaaliHealthy === true && document.documentElement.dataset.pilotVersion === '" + next.Version + "'"))
                {
                    if (trialError || IsDisposed) break;
                    next.Stage(installed);
                    activating = false;
                    message.Hide();
                    Report("Sürüm " + next.Version + " açılış kontrolünü geçti.");
                    return;
                }
            }
            throw new InvalidDataException();
        }
        catch (Exception)
        {
            if (IsDisposed) return;
            if (!activating) {
                Report("Güncelleme güvenle başlatılamadı. Açık ekran korunuyor.");
                return;
            }
            activating = false;
            active = null;
            Report("Açılış kontrolü başarısız. Gömülü sürüme dönüldü.");
            try { view.CoreWebView2.Navigate(Policy.Setup); }
            catch (Exception) { ShowError("Gömülü kasaya dönmek için uygulamayı kapatıp açın."); }
        }
        finally { if (!IsDisposed) { view.Enabled = true; view.Focus(); } }
    }

    private async void BeginUpdates()
    {
        checkedOnce = true;
        update.Enabled = false;
        try
        {
            // An approved copy can be used offline. Neither file is trusted just because it is local.
            var current = File.Exists(installed) ? await Task.Run(() => UiBundle.Read(installed)) : null;
            var queued = File.Exists(staged) ? await Task.Run(() => UiBundle.Read(staged)) : null;
            if (IsDisposed) return;
            bool useQueued = queued != null && (current == null || queued.Revision > current.Revision);
            var chosen = useQueued ? queued : current;
            if (chosen != null) {
                // The React effect may install the safety hooks just after NavigationCompleted.
                // Only wait for the first render, never for a busy register to become free.
                for (int i = 0; i < 12 && await Flag("typeof window.karaaliCanUpdate !== 'function'"); ++i)
                    await Task.Delay(100);
                if (IsDisposed) return;
                await Activate(chosen, useQueued ? staged : installed);
                if (IsDisposed || active == null) return;
            }
            await CheckOnline();
        }
        catch (Exception)
        {
            if (!IsDisposed) Report("Yerel paket doğrulanamadı. Gömülü kasa açıldı.");
        }
        finally { if (!IsDisposed) update.Enabled = true; }
    }

    private async Task CheckOnline()
    {
        try
        {
            var next = await Task.Run(() => UiBundle.Download());
            if (IsDisposed) return;
            if (active != null && next.Revision <= active.Revision)
            {
                Report("Arayüz güncel.");
                return;
            }
            candidate = next;
            Report("İmzalı güncelleme hazır.");
        }
        catch (Exception)
        {
            if (!IsDisposed) Report("Yeni paket alınamadı veya imzası geçersiz. Mevcut sürüm korunuyor.");
        }
    }

    private async void ReviewUpdate()
    {
        if (!update.Enabled) return;
        update.Enabled = false;
        try
        {
            if (candidate == null)
            {
                if (MessageBox.Show(this, status + "\n\nGüncelleme yeniden denetlensin mi?", "Karaali · Arayüz",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                await CheckOnline();
                if (IsDisposed || candidate == null) return;
            }
            var next = candidate;
            var safe = await SafeWizard();
            if (IsDisposed) return;
            var prompt = "İmzalı örnek arayüz " + next.Version + "\n\n" +
                (safe ? "Evet · Kurulum ekranını şimdi yenile. Kaydedilmemiş girişler silinebilir.\nHayır · Sonraki açılış seçeneğine geç.\nİptal · Değişiklik yapma."
                      : "Bu ekran yenilenmeyecek. Güncellemeyi sonraki açılışta uygulamak ister misiniz?");
            var answer = MessageBox.Show(this, prompt, "Karaali · Güncelleme",
                safe ? MessageBoxButtons.YesNoCancel : MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                safe ? MessageBoxDefaultButton.Button3 : MessageBoxDefaultButton.Button2);
            if (answer == DialogResult.Cancel || (!safe && answer == DialogResult.No)) return;
            if (safe && answer == DialogResult.No &&
                MessageBox.Show(this, "Güncellemeyi sonraki açılış için kaydetmek istiyor musunuz?",
                    "Karaali · Sonraki açılış", MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            candidate = null;
            if (safe && answer == DialogResult.Yes) await Activate(next, null);
            else {
                next.Stage(staged);
                Report("Güncelleme sonraki açılışta uygulanacak.");
            }
        }
        catch (Exception)
        {
            if (!IsDisposed) Report("Paket hazırlanamadı. Kaydetme izinlerini denetleyin.");
        }
        finally { if (!IsDisposed) update.Enabled = true; }
    }
}
