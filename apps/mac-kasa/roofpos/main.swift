// Roof POS · Mac kasası. Satış ekranını kendi penceresinde açar ve şubenin yazıcı köprüsü olur
// (Windows kasasının Mac karşılığı). İki çalışma biçimi vardır:
//   deneme  bu Mac'te örnek işletme: kendi sunucusu ve veritabanı, internet istemez
//   canli   pos.roofpos.com ve app.roofpos.com
import AppKit
import CryptoKit
import WebKit

enum Bicim: String { case deneme, canli }

/// Yardımcı süreç: satır başına bir JSON alır ve verir. Girdisi kapanınca düzgün kapanır.
final class Surec {
    private let p = Process(), girdi = Pipe(), cikti = Pipe()
    private var artik = Data()
    var satir: (([String: Any]) -> Void)?
    var bitti: (() -> Void)?

    init(_ betik: String, _ ortam: [String: String]) {
        let kok = Bundle.main.resourceURL!.appendingPathComponent("sunucu")
        p.executableURL = kok.appendingPathComponent("node")
        p.arguments = [kok.appendingPathComponent("apps/mac-kasa/sunucu/" + betik).path]
        p.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "TMPDIR": NSTemporaryDirectory(), "LANG": "en_US.UTF-8"].merging(ortam) { $1 }
        p.standardInput = girdi; p.standardOutput = cikti; p.standardError = FileHandle.nullDevice
        cikti.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.oku(d) }
        }
        p.terminationHandler = { [weak self] _ in DispatchQueue.main.async { self?.bitti?() } }
    }
    func basla() throws { try p.run() }
    var calisiyor: Bool { p.isRunning }
    private func oku(_ d: Data) {
        artik.append(d)
        while let n = artik.firstIndex(of: 0x0a) {
            let s = artik[artik.startIndex..<n]
            artik = Data(artik[(n + 1)...])
            if let o = try? JSONSerialization.jsonObject(with: s) as? [String: Any] { satir?(o) }
        }
    }
    func yaz(_ o: [String: Any]) {
        guard p.isRunning, let d = try? JSONSerialization.data(withJSONObject: o) else { return }
        try? girdi.fileHandleForWriting.write(contentsOf: d + Data([0x0a]))
    }
    /// Girdiyi kapatır; süre dolarsa durdurur. `sonra` ana kuyrukta bir kez çağrılır.
    func kapat(_ sonra: @escaping () -> Void) {
        guard p.isRunning else { return sonra() }
        var tamam = false
        let bir = { if !tamam { tamam = true; sonra() } }
        bitti = bir
        try? girdi.fileHandleForWriting.close()
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [p] in if p.isRunning { p.terminate() }; DispatchQueue.main.asyncAfter(deadline: .now() + 2) { bir() } }
    }
}

final class Uygulama: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    let pencere = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1366, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    let ust = NSStackView(), govde = NSView(), bilgi = NSTextField(labelWithString: "")
    let bekleme = NSStackView(), cark = NSProgressIndicator(), adim = NSTextField(wrappingLabelWithString: ""), tekrar = NSButton()
    let sekme = NSSegmentedControl(labels: ["Kasa", "Yönetim paneli"], trackingMode: .selectOne, target: nil, action: nil)
    let yazicilarDugme = NSButton(title: "Yazıcılar", target: nil, action: nil)
    var kasa: WKWebView!, panel: WKWebView!, secim: NSView?
    var bicim: Bicim?, sunucu: Surec?, kopru: Surec?, hazir: [String: Any]?
    var anahtar: String?, zaman: Timer?, kapaniyor = false, uyanik: NSObjectProtocol?
    var ekler: [NSWindow] = [], indirmeler: [WKDownload: URL] = [:]
    var yaziciDurumu: [String: Any] = [:], denemeSonucu: [String: String] = [:]
    let yaziciPencere = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 640, height: 320), styleMask: [.titled, .closable, .resizable, .utilityWindow], backing: .buffered, defer: false)
    let yaziciListe = NSStackView()
    let destek = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Roof POS", isDirectory: true)

    var kasaKok: String { bicim == .canli ? "https://pos.roofpos.com" : "http://127.0.0.1:34190" }
    var panelKok: String { bicim == .canli ? "https://app.roofpos.com" : "http://127.0.0.1:34190" }

    // MARK: açılış ve kapanış

    func applicationDidFinishLaunching(_ n: Notification) {
        menu(); kur()
        pencere.center(); pencere.setFrameAutosaveName("kasa"); pencere.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if let b = Bicim(rawValue: UserDefaults.standard.string(forKey: "bicim") ?? "") { basla(b) } else { secimGoster() }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        if kapaniyor { return .terminateLater }
        kapaniyor = true
        durdur { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    private func menu() {
        let ana = NSMenu()
        func ekle(_ baslik: String, _ oge: [NSMenuItem]) { let i = NSMenuItem(), m = NSMenu(title: baslik); oge.forEach(m.addItem); i.submenu = m; ana.addItem(i) }
        func oge(_ t: String, _ s: Selector, _ k: String = "") -> NSMenuItem { NSMenuItem(title: t, action: s, keyEquivalent: k) }
        let tam = oge("Tam Ekran", #selector(NSWindow.toggleFullScreen(_:)), "f"); tam.keyEquivalentModifierMask = [.command, .control]
        ekle("Roof POS", [oge("Roof POS Hakkında", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
                          oge("Roof POS'u Gizle", #selector(NSApplication.hide(_:)), "h"), .separator(), oge("Roof POS'tan Çık", #selector(NSApplication.terminate(_:)), "q")])
        ekle("İşletme", [oge("Deneme işletmesini aç", #selector(denemeAc)), oge("roofpos.com hesabını aç", #selector(canliAc)), .separator(),
                         oge("Deneme verisini sıfırla…", #selector(sifirla)), oge("Kayıt klasörünü göster", #selector(klasorGoster))])
        let ileri = oge("Yinele", Selector(("redo:")), "Z")
        ekle("Düzen", [oge("Geri Al", Selector(("undo:")), "z"), ileri, .separator(), oge("Kes", #selector(NSText.cut(_:)), "x"), oge("Kopyala", #selector(NSText.copy(_:)), "c"),
                       oge("Yapıştır", #selector(NSText.paste(_:)), "v"), oge("Tümünü Seç", #selector(NSText.selectAll(_:)), "a")])
        ekle("Görünüm", [oge("Yenile", #selector(yenile), "r"), oge("Yazıcılar", #selector(yazicilarGoster), "y"), .separator(), tam])
        ekle("Pencere", [oge("Pencereyi Kapat", #selector(NSWindow.performClose(_:)), "w"), oge("Küçült", #selector(NSWindow.performMiniaturize(_:)), "m")])
        NSApp.mainMenu = ana
    }

    private func kur() {
        pencere.title = "Roof POS"
        pencere.minSize = NSSize(width: 900, height: 600)
        pencere.isReleasedWhenClosed = false
        sekme.selectedSegment = 0; sekme.target = self; sekme.action = #selector(sekmeDegisti)
        yazicilarDugme.target = self; yazicilarDugme.action = #selector(yazicilarGoster)
        let yenileDugme = NSButton(title: "Yenile", target: self, action: #selector(yenile))
        bilgi.textColor = .secondaryLabelColor; bilgi.isSelectable = true
        let ara = NSView(); ara.setContentHuggingPriority(.init(1), for: .horizontal)
        ust.setViews([sekme, yazicilarDugme, yenileDugme, ara, bilgi], in: .leading)
        ust.spacing = 10; ust.edgeInsets = NSEdgeInsets(top: 6, left: 12, bottom: 6, right: 12); ust.isHidden = true
        ust.distribution = .fill

        adim.alignment = .center; adim.font = .systemFont(ofSize: 15)
        adim.widthAnchor.constraint(lessThanOrEqualToConstant: 520).isActive = true
        cark.style = .spinning; cark.controlSize = .regular
        tekrar.title = "Tekrar dene"; tekrar.bezelStyle = .rounded; tekrar.target = self; tekrar.action = #selector(tekrarDene); tekrar.isHidden = true
        bekleme.setViews([cark, adim, tekrar], in: .center); bekleme.orientation = .vertical; bekleme.spacing = 16; bekleme.isHidden = true

        kasa = web(WKWebViewConfiguration()); panel = web(WKWebViewConfiguration())
        let icerik = pencere.contentView!
        for v in [ust, govde] { v.translatesAutoresizingMaskIntoConstraints = false; icerik.addSubview(v) }
        for v in [kasa!, panel!] { v.translatesAutoresizingMaskIntoConstraints = false; v.isHidden = true; govde.addSubview(v); sar(v, govde) }
        bekleme.translatesAutoresizingMaskIntoConstraints = false; govde.addSubview(bekleme)
        NSLayoutConstraint.activate([
            ust.topAnchor.constraint(equalTo: icerik.topAnchor), ust.leadingAnchor.constraint(equalTo: icerik.leadingAnchor), ust.trailingAnchor.constraint(equalTo: icerik.trailingAnchor),
            ust.heightAnchor.constraint(equalToConstant: 40),
            govde.topAnchor.constraint(equalTo: ust.bottomAnchor), govde.leadingAnchor.constraint(equalTo: icerik.leadingAnchor),
            govde.trailingAnchor.constraint(equalTo: icerik.trailingAnchor), govde.bottomAnchor.constraint(equalTo: icerik.bottomAnchor),
            bekleme.centerXAnchor.constraint(equalTo: govde.centerXAnchor), bekleme.centerYAnchor.constraint(equalTo: govde.centerYAnchor),
        ])
        yaziciPencere.title = "Yazıcılar"; yaziciPencere.isReleasedWhenClosed = false; yaziciPencere.hidesOnDeactivate = false
        yaziciListe.orientation = .vertical; yaziciListe.alignment = .leading; yaziciListe.spacing = 12
        yaziciListe.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        yaziciListe.translatesAutoresizingMaskIntoConstraints = false
        yaziciPencere.contentView!.addSubview(yaziciListe)
        NSLayoutConstraint.activate([yaziciListe.topAnchor.constraint(equalTo: yaziciPencere.contentView!.topAnchor),
                                     yaziciListe.leadingAnchor.constraint(equalTo: yaziciPencere.contentView!.leadingAnchor),
                                     yaziciListe.trailingAnchor.constraint(equalTo: yaziciPencere.contentView!.trailingAnchor)])
    }
    private func sar(_ v: NSView, _ d: NSView) {
        NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo: d.topAnchor), v.bottomAnchor.constraint(equalTo: d.bottomAnchor),
                                     v.leadingAnchor.constraint(equalTo: d.leadingAnchor), v.trailingAnchor.constraint(equalTo: d.trailingAnchor)])
    }
    private func web(_ c: WKWebViewConfiguration) -> WKWebView {
        // WKWebView'da window.print yoktur; sayfanın yazdırma isteği Mac'in yazdırma penceresini açar.
        if c.userContentController.userScripts.isEmpty {
            c.userContentController.addUserScript(WKUserScript(source: "window.print=function(){window.webkit.messageHandlers.yazdir.postMessage(1)}", injectionTime: .atDocumentStart, forMainFrameOnly: true))
            c.userContentController.add(self, name: "yazdir")
        }
        let w = WKWebView(frame: .zero, configuration: c)
        w.navigationDelegate = self; w.uiDelegate = self; w.allowsBackForwardNavigationGestures = false
        return w
    }

    private func secimGoster() {
        ust.isHidden = true; bekleme.isHidden = true
        let baslik = NSTextField(labelWithString: "Roof POS"); baslik.font = .boldSystemFont(ofSize: 30)
        func kart(_ t: String, _ a: String, _ s: Selector) -> NSView {
            let b = NSButton(title: t, target: self, action: s); b.bezelStyle = .rounded; b.controlSize = .large; b.font = .systemFont(ofSize: 16, weight: .semibold)
            b.widthAnchor.constraint(equalToConstant: 340).isActive = true
            let y = NSTextField(wrappingLabelWithString: a); y.alignment = .center; y.textColor = .secondaryLabelColor
            y.widthAnchor.constraint(equalToConstant: 420).isActive = true
            let k = NSStackView(views: [b, y]); k.orientation = .vertical; k.spacing = 8
            return k
        }
        let s = NSStackView(views: [baslik,
            kart("Deneme işletmesi", "Bu Mac'te hazır örnek bir lokanta açılır. İnternet ve hesap istemez, gerçek satış ve ödeme yapılmaz.", #selector(denemeAc)),
            kart("roofpos.com hesabım", "Kendi işletmenizin kasası açılır. İnternet ve eşleme kodu gerekir.", #selector(canliAc))])
        s.orientation = .vertical; s.spacing = 30; s.translatesAutoresizingMaskIntoConstraints = false
        govde.addSubview(s)
        NSLayoutConstraint.activate([s.centerXAnchor.constraint(equalTo: govde.centerXAnchor), s.centerYAnchor.constraint(equalTo: govde.centerYAnchor)])
        secim = s
    }

    @objc private func denemeAc() { degis(.deneme) }
    @objc private func canliAc() { degis(.canli) }
    private func degis(_ b: Bicim) {
        if bicim == b && hazir != nil { return }
        UserDefaults.standard.set(b.rawValue, forKey: "bicim")
        bekle("Kapatılıyor…")
        durdur { [weak self] in self?.basla(b) }
    }
    private func bekle(_ s: String, hata: Bool = false) {
        secim?.removeFromSuperview(); secim = nil
        kasa.isHidden = true; panel.isHidden = true; ust.isHidden = true
        bekleme.isHidden = false; adim.stringValue = s; tekrar.isHidden = !hata; cark.isHidden = hata
        if hata { cark.stopAnimation(nil) } else { cark.startAnimation(nil) }
    }
    @objc private func tekrarDene() { if let b = bicim { bekle("Açılıyor…"); durdur { [weak self] in self?.basla(b) } } else { secimGoster() } }

    private func durdur(_ sonra: @escaping () -> Void) {
        zaman?.invalidate(); zaman = nil; anahtar = nil; hazir = nil; yaziciDurumu = [:]; denemeSonucu = [:]
        for v in [kasa!, panel!] { v.stopLoading(); v.loadHTMLString("", baseURL: nil) }
        ekler.forEach { $0.close() }; ekler = []
        let k = kopru, s = sunucu
        kopru = nil; sunucu = nil
        k?.satir = nil; s?.satir = nil; s?.bitti = nil
        let ikinci = { if let s { s.kapat(sonra) } else { sonra() } }
        if let k { k.kapat(ikinci) } else { ikinci() }
    }

    private func basla(_ b: Bicim) {
        bicim = b
        uyanik = uyanik ?? ProcessInfo.processInfo.beginActivity(options: [.idleDisplaySleepDisabled, .userInitiated], reason: "Kasa açık")
        if b == .canli { hazir = [:]; return ekranAc() }
        bekle("Deneme işletmesi açılıyor…")
        let s = Surec("baslat.mjs", ["ROOF_VERI": destek.appendingPathComponent("deneme").path])
        s.satir = { [weak self] o in
            guard let self else { return }
            if let t = o["adim"] as? String { self.adim.stringValue = t }
            if let h = o["hazir"] as? [String: Any] { self.hazir = h; self.ekranAc() }
            if let h = o["hata"] as? String { self.durduHata(h) }
        }
        s.bitti = { [weak self] in self?.durduHata("Deneme sunucusu kapandı.") }
        sunucu = s
        do { try s.basla() } catch { durduHata("Deneme sunucusu başlatılamadı: \(error.localizedDescription)") }
    }
    private func durduHata(_ h: String) {
        if kapaniyor || !tekrar.isHidden { return }
        hazir = nil; zaman?.invalidate()
        bekle(h + "\nAyrıntı: İşletme menüsünde Kayıt klasörünü göster.", hata: true)
    }

    private func ekranAc() {
        bekleme.isHidden = true; cark.stopAnimation(nil); secim?.removeFromSuperview(); secim = nil
        ust.isHidden = false; sekme.selectedSegment = 0; sekmeDegisti()
        if bicim == .deneme, let h = hazir {
            bilgi.stringValue = "Deneme işletmesi   Kasa PIN \(h["pin"] as? String ?? "")   Garson PIN \(h["garsonPin"] as? String ?? "-")"
        } else { bilgi.stringValue = "pos.roofpos.com" }
        pencere.title = bicim == .deneme ? "Roof POS · Deneme işletmesi" : "Roof POS"
        kasa.load(URLRequest(url: URL(string: kasaKok + (bicim == .deneme ? "/deneme" : "/satis"))!))
        panel.load(URLRequest(url: URL(string: panelKok + (bicim == .deneme ? "/deneme-panel" : "/panel"))!))
        kopruAc()
        zaman = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.anahtarOku() }
    }

    // MARK: yazıcı köprüsü

    private func kopruAc() {
        // Her sunucunun baskı geçmişi ayrıdır.
        let ad = SHA256.hash(data: Data(kasaKok.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        let k = Surec("kopru.mjs", ["ROOF_VERI": destek.appendingPathComponent("yazdirma/" + ad).path, "ROOF_SUNUCU": kasaKok + "/api"])
        k.satir = { [weak self] o in
            guard let self else { return }
            if let d = o["durum"] as? [String: Any] { self.yaziciDurumu = d; self.yazicilariCiz() }
            if let d = o["deneme"] as? [String: Any], let id = d["id"] as? String {
                self.denemeSonucu[id] = (d["hata"] as? String) ?? "Deneme fişi gönderildi."
                self.yazicilariCiz()
            }
        }
        k.bitti = { [weak self, weak k] in
            // Beklenmedik kapanışta köprü yeniden açılır.
            guard let self, !self.kapaniyor, self.kopru === k else { return }
            self.kopru = nil; self.anahtar = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if self.hazir != nil && self.kopru == nil && !self.kapaniyor { self.kopruAc() } }
        }
        kopru = k
        try? k.basla()
    }
    /// Terminal anahtarı kasa sayfada eşlenince oluşur; sitenin kendi deposundan okunur, diske yazılmaz.
    private func anahtarOku() {
        // `isLoading` sorulmaz: kasanın sunucuyla açık tuttuğu canlı bağlantı onu hep açık gösterebilir.
        guard let u = kasa.url, u.absoluteString.hasPrefix(kasaKok + "/") else { return }
        kasa.evaluateJavaScript("localStorage.getItem('ik.pos.terminal')") { [weak self] v, hata in
            guard let self, hata == nil, let k = self.kopru, k.calisiyor else { return }
            var a = v as? String
            if let s = a, s.range(of: #"^ipt_[A-Za-z0-9._~+/=-]{16,400}$"#, options: .regularExpression) == nil { a = nil }
            if a == self.anahtar { return }
            self.anahtar = a
            k.yaz(["anahtar": a ?? NSNull()])
        }
    }
    private func yazicilariCiz() {
        let hepsi = yaziciDurumu["yazicilar"] as? [[String: Any]] ?? []
        let bagli = yaziciDurumu["bagli"] as? Bool ?? false, engelli = yaziciDurumu["engelli"] as? Bool ?? false
        let sorunlu = engelli || !bagli || hepsi.contains { $0["sorun"] is String }
        yazicilarDugme.title = anahtar == nil ? "Yazıcılar" : sorunlu ? "Yazıcılar !" : hepsi.isEmpty ? "Yazıcılar" : "Yazıcılar ✓"
        for v in yaziciListe.arrangedSubviews { v.removeFromSuperview() }
        func yazi(_ s: String, _ r: NSColor = .labelColor, kalin: Bool = false) -> NSTextField {
            let t = NSTextField(wrappingLabelWithString: s); t.textColor = r; if kalin { t.font = .boldSystemFont(ofSize: 13) }
            return t
        }
        yaziciListe.addArrangedSubview(yazi(engelli ? "Baskı geçmişi okunamadı. Çift fiş basmamak için yazdırma durdu." : bagli ? "Yazıcı köprüsü bağlı." : anahtar == nil ? "Kasa henüz eşlenmedi." : "Yazıcı köprüsü bağlanıyor…", sorunlu ? .systemOrange : .secondaryLabelColor))
        if hepsi.isEmpty { yaziciListe.addArrangedSubview(yazi("Yazıcı yok. Yönetim panelinde Mutfak ve yazıcılar › Yazıcılar sayfasından ekleyin.")) }
        for p in hepsi {
            let id = p["id"] as? String ?? ""
            let b = NSButton(title: "Deneme fişi", target: self, action: #selector(denemeFisi(_:))); b.identifier = .init(id)
            let ad = yazi(p["ad"] as? String ?? "", kalin: true); ad.widthAnchor.constraint(equalToConstant: 130).isActive = true
            let adres = yazi(p["adres"] as? String ?? ""); adres.widthAnchor.constraint(equalToConstant: 150).isActive = true
            let sorun = p["sorun"] as? String
            let durum = yazi(sorun ?? denemeSonucu[id] ?? "Hazır", sorun == nil ? .secondaryLabelColor : .systemOrange)
            durum.widthAnchor.constraint(equalToConstant: 190).isActive = true
            let s = NSStackView(views: [ad, adres, durum, b]); s.spacing = 10
            yaziciListe.addArrangedSubview(s)
        }
    }
    @objc private func denemeFisi(_ b: NSButton) { kopru?.yaz(["dene": b.identifier?.rawValue ?? ""]) }
    @objc private func yazicilarGoster() {
        kopru?.yaz(["yenile": true]); yazicilariCiz()
        if !yaziciPencere.isVisible { yaziciPencere.center() }
        yaziciPencere.makeKeyAndOrderFront(nil)
    }

    // MARK: menü işlemleri

    @objc private func sekmeDegisti() {
        kasa.isHidden = sekme.selectedSegment != 0; panel.isHidden = sekme.selectedSegment != 1
        pencere.makeFirstResponder(sekme.selectedSegment == 0 ? kasa : panel)
    }
    @objc private func yenile() {
        guard hazir != nil else { return }
        let w: WKWebView = sekme.selectedSegment == 0 ? kasa : panel
        if w.url == nil || w.url?.absoluteString == "about:blank" { ekranYukle(w) } else { w.reload() }
    }
    private func ekranYukle(_ w: WKWebView) {
        let deneme = bicim == .deneme
        w.load(URLRequest(url: URL(string: w === kasa ? kasaKok + (deneme ? "/deneme" : "/satis") : panelKok + (deneme ? "/deneme-panel" : "/panel"))!))
    }
    @objc private func sifirla() {
        let u = NSAlert(); u.alertStyle = .warning
        u.messageText = "Deneme verisi sıfırlansın mı?"
        u.informativeText = "Deneme işletmesindeki satışlar, yazıcılar ve ayarlar silinir, örnek işletme baştan kurulur. roofpos.com hesabınız etkilenmez."
        u.addButton(withTitle: "Sıfırla"); u.addButton(withTitle: "Vazgeç")
        guard u.runModal() == .alertFirstButtonReturn else { return }
        bekle("Deneme verisi sıfırlanıyor…")
        UserDefaults.standard.set(Bicim.deneme.rawValue, forKey: "bicim")
        durdur { [weak self] in
            guard let self else { return }
            let yer = self.destek.appendingPathComponent("deneme")
            do { if FileManager.default.fileExists(atPath: yer.path) { try FileManager.default.removeItem(at: yer) } }
            catch { self.bicim = .deneme; return self.durduHata("Deneme verisi silinemedi: \(error.localizedDescription)") }
            self.basla(.deneme)
        }
    }
    @objc private func klasorGoster() {
        try? FileManager.default.createDirectory(at: destek, withIntermediateDirectories: true)
        NSWorkspace.shared.open(destek)
    }

    // MARK: sayfa istekleri

    private func izinli(_ u: URL?) -> Bool {
        guard let u else { return false }
        if ["about", "blob", "data"].contains(u.scheme ?? "") { return true }
        if bicim == .canli { return u.scheme == "https" && (u.host == "roofpos.com" || (u.host ?? "").hasSuffix(".roofpos.com")) }
        return u.scheme == "http" && u.host == "127.0.0.1" && u.port == 34190
    }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload { return decisionHandler(.download) }
        if a.targetFrame?.isMainFrame == false || izinli(a.request.url) { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        if let u = a.request.url, ["http", "https", "mailto", "tel"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) }
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let ek = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decisionHandler(ek || !r.canShowMIMEType ? .download : .allow)
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let h = e as NSError
        if h.code == NSURLErrorCancelled || h.domain == "WebKitErrorDomain" || hazir == nil { return }
        w.loadHTMLString("<meta charset=utf-8><body style='font:16px -apple-system;display:grid;place-items:center;height:90vh;text-align:center'><div><b>Sayfa açılamadı</b><p>İnternet bağlantısını kontrol edip üstteki Yenile düğmesine basın.</p></div>", baseURL: nil)
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { ekranYukle(w) }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        let u = a.request.url
        if let u, !(u.absoluteString.isEmpty), !izinli(u) { NSWorkspace.shared.open(u); return nil }
        let p = NSWindow(contentRect: NSRect(x: 0, y: 0, width: f.width?.doubleValue ?? 1100, height: f.height?.doubleValue ?? 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        p.isReleasedWhenClosed = false; p.title = "Roof POS"
        let y = web(c)
        p.contentView = y; p.center(); p.makeKeyAndOrderFront(nil)
        ekler.removeAll { !$0.isVisible }; ekler.append(p)
        return y
    }
    func webViewDidClose(_ w: WKWebView) { ekler.first { $0.contentView === w }?.close() }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let w = m.webView, let p = w.window else { return }
        let i = w.printOperation(with: NSPrintInfo.shared)
        i.view?.frame = NSRect(x: 0, y: 0, width: 800, height: 1100)
        i.runModal(for: p, delegate: nil, didRun: nil, contextInfo: nil)
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let u = NSAlert(); u.messageText = m; u.addButton(withTitle: "Tamam"); u.runModal(); completionHandler()
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let u = NSAlert(); u.messageText = m; u.addButton(withTitle: "Tamam"); u.addButton(withTitle: "Vazgeç"); completionHandler(u.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText d: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let u = NSAlert(); u.messageText = p; u.addButton(withTitle: "Tamam"); u.addButton(withTitle: "Vazgeç")
        let a = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24)); a.stringValue = d ?? ""; u.accessoryView = a
        completionHandler(u.runModal() == .alertFirstButtonReturn ? a.stringValue : nil)
    }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories
        completionHandler(o.runModal() == .OK ? o.urls : nil)
    }

    func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename ad: String, completionHandler: @escaping (URL?) -> Void) {
        let k = NSSavePanel(); k.nameFieldStringValue = ad
        guard k.runModal() == .OK, let u = k.url else { return completionHandler(nil) }
        // Üzerine yazmayı kaydetme penceresi zaten sordu; WebKit var olan dosyaya yazmaz.
        try? FileManager.default.removeItem(at: u)
        indirmeler[d] = u; completionHandler(u)
    }
    func downloadDidFinish(_ d: WKDownload) { if let u = indirmeler.removeValue(forKey: d) { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
        guard indirmeler.removeValue(forKey: d) != nil else { return }
        let u = NSAlert(); u.messageText = "Dosya indirilemedi."; u.informativeText = e.localizedDescription; u.runModal()
    }
}

signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
let uygulama = Uygulama()
app.delegate = uygulama
app.setActivationPolicy(.regular)
app.run()
