// Sanal Yazıcı: ağ fişi yazıcısı gibi davranır, kâğıda basmak yerine her yazdırmada bir PDF oluşturur.
// Kasadan bağımsızdır; panelde sıradan Ethernet yazıcısı gibi eklenir (IP 127.0.0.1 ve buradaki kapı).
//
//   SanalYazici --cevir girdi.bin cikti.pdf [58|80]     tek dosyayı çevirir (sınama)
import AppKit
import Network
import PDFKit

struct Yazici: Codable {
    var id = UUID().uuidString
    var ad: String
    var kapi: UInt16
    var kagit = 80
}
enum Hal: Int { case acik, kagitBitti, kapakAcik, kapali
    static let adlar = ["Açık", "Kâğıt bitti", "Kapak açık", "Kapalı"]
}

/// Bir yazıcının kapısı. Yalnız bu Mac'ten bağlanılır.
final class Kapi {
    let kapi: UInt16
    var hal = Hal.acik
    var geldi: ((Data) -> Void)?
    var durum: ((String?) -> Void)?
    private var dinleyici: NWListener?

    init(_ kapi: UInt16) { self.kapi = kapi }

    func ac() {
        kapat()
        let p = NWParameters.tcp
        p.allowLocalEndpointReuse = true
        p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: kapi)!)
        guard let d = try? NWListener(using: p) else { durum?("Kapı açılamadı."); return }
        d.stateUpdateHandler = { [weak self] s in
            switch s {
            case .ready: self?.durum?(nil)
            case .failed, .waiting: self?.durum?("\(self?.kapi ?? 0) numaralı kapıyı başka bir program kullanıyor.")
            default: break
            }
        }
        d.newConnectionHandler = { [weak self] b in self?.al(b) }
        d.start(queue: .main)
        dinleyici = d
    }
    func kapat() { dinleyici?.cancel(); dinleyici = nil }

    private func al(_ b: NWConnection) {
        var veri = Data(), sorulan = 0
        func bitir() {
            b.cancel()
            // Yalnız durum sorusu ya da boş bağlantı fiş değildir.
            if veri.count > sorulan { geldi?(veri) }
        }
        func oku() {
            b.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] d, _, son, hata in
                guard let self else { return b.cancel() }
                if let d {
                    veri.append(d)
                    if veri.count > 32_000_000 { return b.cancel() }
                    // Durum sorusu (DLE EOT n) yalnız fiş başlamadan önce yanıtlanır; resim verisi soru sanılmasın.
                    while veri.count >= sorulan + 3, veri[sorulan] == 0x10, veri[sorulan + 1] == 0x04 {
                        b.send(content: Data([self.yanit(veri[sorulan + 2])]), completion: .idempotent)
                        sorulan += 3
                    }
                }
                if son || hata != nil { return bitir() }
                oku()
            }
        }
        b.start(queue: .main)
        oku()
    }
    private func yanit(_ n: UInt8) -> UInt8 {
        switch (n, hal) {
        case (2, .kagitBitti): return 0x32
        case (4, .kagitBitti): return 0x72
        case (2, .kapakAcik): return 0x16
        case (1, .kagitBitti), (1, .kapakAcik): return 0x1a
        default: return 0x12
        }
    }
}

final class Uygulama: NSObject, NSApplicationDelegate, NSTableViewDataSource, NSTableViewDelegate, NSTextFieldDelegate {
    struct Kayit { let yazici: String, saat: Date, dosya: URL }
    var yazicilar: [Yazici] = [], kapilar: [String: Kapi] = [:], sorunlar: [String: String] = [:], hareket: [String: String] = [:]
    var kayitlar: [Kayit] = []
    let pencere = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1040, height: 680), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    let liste = NSStackView(), fisler = NSTableView(), onizleme = PDFView()
    let ad = NSTextField(), kapi = NSTextField(), uyari = NSTextField(wrappingLabelWithString: "")
    let kagit = NSPopUpButton()
    let acsin = NSButton(checkboxWithTitle: "Her yeni PDF'i kendiliğinden aç", target: nil, action: nil)
    let saat: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "tr_TR"); f.dateFormat = "HH:mm:ss"; return f }()
    let dosyaSaati: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH.mm.ss"; return f }()
    lazy var klasor = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Sanal Yazıcı", isDirectory: true)

    func applicationDidFinishLaunching(_ n: Notification) {
        if let d = UserDefaults.standard.data(forKey: "yazicilar"), let y = try? JSONDecoder().decode([Yazici].self, from: d) { yazicilar = y }
        menu(); kur()
        for y in yazicilar { baslat(y) }
        yenile()
        pencere.center(); pencere.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        // Pencere arkadayken de fiş gelsin.
        _ = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Yazıcı kapıları açık")
    }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows f: Bool) -> Bool { pencere.makeKeyAndOrderFront(nil); return true }

    private func menu() {
        let ana = NSMenu()
        func ekle(_ baslik: String, _ oge: [NSMenuItem]) { let i = NSMenuItem(), m = NSMenu(title: baslik); oge.forEach(m.addItem); i.submenu = m; ana.addItem(i) }
        ekle("Sanal Yazıcı", [NSMenuItem(title: "Sanal Yazıcı Hakkında", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: ""), .separator(),
                              NSMenuItem(title: "Sanal Yazıcı'dan Çık", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")])
        ekle("Düzen", [NSMenuItem(title: "Kes", action: #selector(NSText.cut(_:)), keyEquivalent: "x"), NSMenuItem(title: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c"),
                       NSMenuItem(title: "Yapıştır", action: #selector(NSText.paste(_:)), keyEquivalent: "v"), NSMenuItem(title: "Tümünü Seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")])
        ekle("Pencere", [NSMenuItem(title: "Pencereyi Kapat", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"), NSMenuItem(title: "Küçült", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")])
        NSApp.mainMenu = ana
    }

    private func kur() {
        pencere.title = "Sanal Yazıcı"
        pencere.isReleasedWhenClosed = false
        pencere.minSize = NSSize(width: 860, height: 480)
        let aciklama = NSTextField(wrappingLabelWithString: "Yazıcı ekleyin, sonra panelde Yazıcılar sayfasında aynı kapıyla tanımlayın: Bağlantı Ethernet, IP 127.0.0.1. Her yazdırma burada bir PDF olur.")
        aciklama.textColor = .secondaryLabelColor
        ad.placeholderString = "Yazıcı adı (ör. Mutfak)"; ad.delegate = self
        kagit.addItems(withTitles: ["80 mm", "58 mm"])
        kapi.placeholderString = "Kapı"
        let ekle = NSButton(title: "Yazıcı ekle", target: self, action: #selector(yaziciEkle)); ekle.keyEquivalent = "\r"
        let form = NSStackView(views: [ad, NSTextField(labelWithString: "Kapı"), kapi, kagit, ekle]); form.spacing = 8
        ad.widthAnchor.constraint(greaterThanOrEqualToConstant: 180).isActive = true
        kapi.widthAnchor.constraint(equalToConstant: 70).isActive = true
        uyari.textColor = .systemRed; uyari.isHidden = true
        liste.orientation = .vertical; liste.alignment = .leading; liste.spacing = 10

        for (kimlik, baslik, en) in [("saat", "Saat", 80.0), ("yazici", "Yazıcı", 130.0), ("dosya", "PDF", 260.0)] {
            let s = NSTableColumn(identifier: .init(kimlik)); s.title = baslik; s.width = en; fisler.addTableColumn(s)
        }
        fisler.dataSource = self; fisler.delegate = self; fisler.target = self; fisler.doubleAction = #selector(fisAc)
        fisler.usesAlternatingRowBackgroundColors = true
        let kaydir = NSScrollView(); kaydir.documentView = fisler; kaydir.hasVerticalScroller = true; kaydir.borderType = .lineBorder
        kaydir.heightAnchor.constraint(greaterThanOrEqualToConstant: 140).isActive = true
        kaydir.setContentHuggingPriority(.init(1), for: .vertical)
        let klasorAc = NSButton(title: "PDF klasörünü aç", target: self, action: #selector(klasoruAc(_:)))
        acsin.state = UserDefaults.standard.bool(forKey: "acsin") ? .on : .off
        acsin.target = self; acsin.action = #selector(acsinDegisti)
        let alt = NSStackView(views: [klasorAc, acsin]); alt.spacing = 16

        let sol = NSStackView(views: [aciklama, form, uyari, liste, kaydir, alt])
        sol.orientation = .vertical; sol.alignment = .leading; sol.spacing = 14
        kaydir.widthAnchor.constraint(equalTo: sol.widthAnchor).isActive = true
        onizleme.autoScales = true; onizleme.displayMode = .singlePageContinuous; onizleme.backgroundColor = .windowBackgroundColor
        onizleme.widthAnchor.constraint(equalToConstant: 360).isActive = true
        let hepsi = NSStackView(views: [sol, onizleme]); hepsi.spacing = 18; hepsi.alignment = .top
        hepsi.edgeInsets = NSEdgeInsets(top: 18, left: 18, bottom: 18, right: 18)
        hepsi.translatesAutoresizingMaskIntoConstraints = false
        let icerik = pencere.contentView!
        icerik.addSubview(hepsi)
        NSLayoutConstraint.activate([
            hepsi.topAnchor.constraint(equalTo: icerik.topAnchor), hepsi.bottomAnchor.constraint(equalTo: icerik.bottomAnchor),
            hepsi.leadingAnchor.constraint(equalTo: icerik.leadingAnchor), hepsi.trailingAnchor.constraint(equalTo: icerik.trailingAnchor),
            sol.heightAnchor.constraint(equalTo: hepsi.heightAnchor, constant: -36), onizleme.heightAnchor.constraint(equalTo: hepsi.heightAnchor, constant: -36),
        ])
    }

    /// Yazıcı satırları ve sıradaki boş kapı önerisi.
    private func yenile() {
        for v in liste.arrangedSubviews { v.removeFromSuperview() }
        for (i, y) in yazicilar.enumerated() {
            let baslik = NSTextField(labelWithString: y.ad); baslik.font = .boldSystemFont(ofSize: 14)
            baslik.lineBreakMode = .byTruncatingTail
            baslik.widthAnchor.constraint(equalToConstant: 120).isActive = true
            let adres = NSTextField(labelWithString: "127.0.0.1 : \(y.kapi)"); adres.isSelectable = true
            adres.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
            let hal = NSPopUpButton(); hal.addItems(withTitles: Hal.adlar); hal.selectItem(at: kapilar[y.id]?.hal.rawValue ?? 0)
            hal.tag = i; hal.target = self; hal.action = #selector(halDegisti(_:)); hal.setAccessibilityLabel("\(y.ad) durumu")
            let ac = NSButton(title: "Klasör", target: self, action: #selector(klasoruAc(_:))); ac.tag = i + 1
            let sil = NSButton(title: "Sil", target: self, action: #selector(yaziciSil(_:))); sil.tag = i
            let durum = NSTextField(labelWithString: sorunlar[y.id] ?? hareket[y.id] ?? "Bekliyor")
            durum.textColor = sorunlar[y.id] == nil ? .secondaryLabelColor : .systemRed
            durum.lineBreakMode = .byTruncatingTail
            durum.setContentCompressionResistancePriority(.init(1), for: .horizontal)
            let s = NSStackView(views: [baslik, adres, hal, ac, sil, durum]); s.spacing = 10
            liste.addArrangedSubview(s)
        }
        if kapi.stringValue.isEmpty || yazicilar.contains(where: { String($0.kapi) == kapi.stringValue }) {
            kapi.stringValue = String((UInt16(9100)...9199).first { k in !yazicilar.contains { $0.kapi == k } } ?? 9200)
        }
    }
    private func kaydet() { UserDefaults.standard.set(try? JSONEncoder().encode(yazicilar), forKey: "yazicilar") }

    private func baslat(_ y: Yazici) {
        let k = Kapi(y.kapi)
        k.durum = { [weak self] s in self?.sorunlar[y.id] = s; self?.yenile() }
        k.geldi = { [weak self] d in self?.bas(y, d) }
        kapilar[y.id] = k
        k.ac()
    }

    private func bas(_ y: Yazici, _ veri: Data) {
        let fis = coz(veri)
        var notlar: [String] = []
        if fis.cekmece { notlar.append("çekmece açıldı") }
        if fis.bip { notlar.append("zil çaldı") }
        if let d = pdf(fis, kagit: y.kagit) {
            let yer = yaziciKlasoru(y)
            let taban = dosyaSaati.string(from: Date())
            var dosya = yer.appendingPathComponent(taban + ".pdf"), n = 2
            while FileManager.default.fileExists(atPath: dosya.path) { dosya = yer.appendingPathComponent("\(taban) (\(n)).pdf"); n += 1 }
            do {
                try FileManager.default.createDirectory(at: yer, withIntermediateDirectories: true)
                try d.write(to: dosya, options: .atomic)
                kayitlar.insert(Kayit(yazici: y.ad, saat: Date(), dosya: dosya), at: 0)
                if kayitlar.count > 500 { kayitlar.removeLast() }
                fisler.reloadData(); fisler.selectRowIndexes([0], byExtendingSelection: false)
                goster(dosya)
                notlar.insert("PDF oluşturuldu", at: 0)
                if acsin.state == .on { NSWorkspace.shared.open(dosya) }
            } catch { notlar.insert("PDF yazılamadı: \(error.localizedDescription)", at: 0) }
        }
        if notlar.isEmpty { notlar = ["boş fiş geldi"] }
        hareket[y.id] = saat.string(from: Date()) + " " + notlar.joined(separator: ", ")
        yenile()
    }
    private func goster(_ dosya: URL) { onizleme.document = PDFDocument(url: dosya); onizleme.goToFirstPage(nil) }

    private func yaziciKlasoru(_ y: Yazici) -> URL {
        var a = y.ad.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        if a.hasPrefix(".") { a = "_" + a }
        return klasor.appendingPathComponent(a, isDirectory: true)
    }

    @objc private func yaziciEkle() {
        let a = ad.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        var sorun: String?
        let k = UInt16(kapi.stringValue.trimmingCharacters(in: .whitespaces)) ?? 0
        if a.isEmpty { sorun = "Yazıcıya bir ad verin." }
        else if a.count > 60 { sorun = "Ad en çok 60 harf olabilir." }
        else if yazicilar.contains(where: { $0.ad.compare(a, options: .caseInsensitive, locale: Locale(identifier: "tr_TR")) == .orderedSame }) { sorun = "Bu adda bir yazıcı var." }
        else if k < 1024 { sorun = "Kapı 1024 ile 65535 arasında olmalı." }
        else if yazicilar.contains(where: { $0.kapi == k }) { sorun = "\(k) numaralı kapı başka bir yazıcıda kullanılıyor." }
        uyari.stringValue = sorun ?? ""; uyari.isHidden = sorun == nil
        if sorun != nil { return }
        let y = Yazici(ad: a, kapi: k, kagit: kagit.indexOfSelectedItem == 1 ? 58 : 80)
        yazicilar.append(y); kaydet(); baslat(y)
        ad.stringValue = ""; yenile(); pencere.makeFirstResponder(ad)
    }
    @objc private func yaziciSil(_ b: NSButton) {
        let y = yazicilar[b.tag]
        let u = NSAlert(); u.messageText = "\"\(y.ad)\" yazıcısı silinsin mi?"; u.informativeText = "Oluşturduğu PDF dosyaları silinmez."
        u.addButton(withTitle: "Sil"); u.addButton(withTitle: "Vazgeç")
        guard u.runModal() == .alertFirstButtonReturn else { return }
        kapilar.removeValue(forKey: y.id)?.kapat()
        yazicilar.removeAll { $0.id == y.id }; kaydet(); yenile()
    }
    @objc private func halDegisti(_ p: NSPopUpButton) {
        guard let k = kapilar[yazicilar[p.tag].id], let h = Hal(rawValue: p.indexOfSelectedItem) else { return }
        let once = k.hal
        k.hal = h
        if h == .kapali { k.kapat() } else if once == .kapali { k.ac() }
    }
    @objc private func klasoruAc(_ b: NSButton) {
        let yer = b.tag > 0 ? yaziciKlasoru(yazicilar[b.tag - 1]) : klasor
        try? FileManager.default.createDirectory(at: yer, withIntermediateDirectories: true)
        NSWorkspace.shared.open(yer)
    }
    @objc private func acsinDegisti() { UserDefaults.standard.set(acsin.state == .on, forKey: "acsin") }
    @objc private func fisAc() { if kayitlar.indices.contains(fisler.clickedRow) { NSWorkspace.shared.open(kayitlar[fisler.clickedRow].dosya) } }

    func numberOfRows(in t: NSTableView) -> Int { kayitlar.count }
    func tableView(_ t: NSTableView, viewFor s: NSTableColumn?, row: Int) -> NSView? {
        let k = kayitlar[row]
        let v = NSTextField(labelWithString: s?.identifier.rawValue == "saat" ? saat.string(from: k.saat) : s?.identifier.rawValue == "yazici" ? k.yazici : k.dosya.lastPathComponent)
        v.lineBreakMode = .byTruncatingMiddle
        return v
    }
    func tableViewSelectionDidChange(_ n: Notification) { if kayitlar.indices.contains(fisler.selectedRow) { goster(kayitlar[fisler.selectedRow].dosya) } }
}

let arg = CommandLine.arguments
if arg.count >= 4, arg[1] == "--cevir" {
    guard let d = FileManager.default.contents(atPath: arg[2]), let p = pdf(coz(d), kagit: arg.count > 4 && arg[4] == "58" ? 58 : 80) else { exit(1) }
    try! p.write(to: URL(fileURLWithPath: arg[3]))
    exit(0)
}
let app = NSApplication.shared
let uygulama = Uygulama()
app.delegate = uygulama
app.setActivationPolicy(.regular)
app.run()
