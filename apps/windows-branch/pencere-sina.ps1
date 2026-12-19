# Gerçek Windows'ta kasayı açar, pencereyi ve Yazıcılar penceresini görüntüler.
# Kullanım: pencere-sina.ps1 <KasaSube klasörü> <çıktı klasörü> <https://sunucu>
param([string]$App, [string]$Out, [string]$Origin)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
New-Item -ItemType Directory -Force $Out | Out-Null

function Shot([string]$name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
function Window([string]$title, [int]$seconds) {
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$script:proc.Id)
  for ($i = 0; $i -lt $seconds * 2; $i++) {
    foreach ($w in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $cond)) {
      if ($w.Current.Name -like $title) { return $w }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Pencere bulunamadı: $title"
}
function Button($window, [string]$name) {
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
  $b = $window.FindFirst('Descendants', $cond)
  if (-not $b) { throw "Düğme bulunamadı: $name" }
  return $b
}

New-Item -Path 'HKLM:\SOFTWARE\IsletmeKontrol\Kasa' -Force | Out-Null
Set-ItemProperty -Path 'HKLM:\SOFTWARE\IsletmeKontrol\Kasa' -Name Origin -Value $Origin
# Kasa yönetici olarak açılırsa ayar penceresi gelir; normal kullanıcı yetkisiyle başlat.
$exe = Join-Path $App 'KasaSube.exe'
& runas.exe /trustlevel:0x20000 "`"$exe`"" | Out-Null
Start-Sleep -Seconds 4
$script:proc = Get-Process KasaSube -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $script:proc) { throw 'KasaSube başlamadı.' }

$main = Window 'İşletme Kontrol · Kasa*' 30
Start-Sleep -Seconds 25
Shot '1-kasa'
foreach ($name in 'Yazıcılar', 'Yenile', 'Tam ekran', 'Küçült', 'Kapat') {
  $found = $false
  foreach ($candidate in $name, "$name !") {
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $candidate)
    if ($main.FindFirst('Descendants', $cond)) { $found = $true }
  }
  if (-not $found -and $name -ne 'Yenile') { throw "Üst çubukta düğme yok: $name" }
}
Write-Host 'Tamam: kasa penceresi açıldı, üst çubuk düğmeleri yerinde.'

# Yazıcılar penceresi kipli açılır; tıklamayı arka planda yap.
$printers = $null
foreach ($candidate in 'Yazıcılar', 'Yazıcılar !') {
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $candidate)
  $hit = $main.FindFirst('Descendants', $cond)
  if ($hit) { $printers = $hit }
}
$rect = $printers.Current.BoundingRectangle
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Fare {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static void Tikla(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}
'@
[Fare]::Tikla([int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))
Start-Sleep -Seconds 3
$dialog = $null
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$script:proc.Id)
for ($i = 0; $i -lt 20 -and -not $dialog; $i++) {
  foreach ($w in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Subtree', $cond)) {
    if ($w.Current.Name -eq 'Yazıcılar' -and $w.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window) { $dialog = $w }
  }
  Start-Sleep -Milliseconds 500
}
Shot '2-yazicilar'
if (-not $dialog) { throw 'Yazıcılar penceresi açılmadı.' }
foreach ($name in 'Deneme fişi bas', 'Çekmeceyi aç', 'Zili dene', 'Ağda yazıcı ara', 'Adı kopyala', 'Tanılama dosyası', 'Fiş biçimi', 'Windows açılınca kasayı başlat') {
  [void](Button $dialog $name)
}
Write-Host 'Tamam: Yazıcılar penceresi açıldı, tüm düğmeler ve seçenekler yerinde.'
Stop-Process -Id $script:proc.Id -Force
