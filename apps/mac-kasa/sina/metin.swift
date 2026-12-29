import PDFKit
for a in CommandLine.arguments.dropFirst() { print("== \(a)"); print(PDFDocument(url: URL(fileURLWithPath: a))?.string ?? "OKUNAMADI") }
