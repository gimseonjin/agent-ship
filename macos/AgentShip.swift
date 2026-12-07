import AppKit
import EventKit
import UniformTypeIdentifiers
import WebKit

private let home = URL(string: "ship://app/index.html")!

final class Assets: NSObject, WKURLSchemeHandler {
    let root: URL
    init(root: URL) { self.root = root }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.scheme == "ship", url.host == "app",
              let path = url.path.removingPercentEncoding else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let bytes = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let mime = file.pathExtension == "js" ? "text/javascript" :
            UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": mime, "Access-Control-Allow-Origin": "*"])!
        task.didReceive(response)
        task.didReceive(bytes)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

// EPUB files and the shelf index live in Application Support, because the
// web view's own storage is not kept between launches.
final class Library: NSObject, WKScriptMessageHandlerWithReply {
    let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Agent Ship/Library", isDirectory: true)
    private var indexFile: URL { folder.appendingPathComponent("library.json") }
    private func book(_ id: Any?) -> URL? {
        guard let id = id as? String, id.range(of: #"^[a-z0-9-]{1,64}$"#, options: .regularExpression) != nil else { return nil }
        return folder.appendingPathComponent(id + ".epub")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == home,
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "잘못된 서고 요청입니다.")
        }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            switch op {
            case "index":
                replyHandler((try? String(contentsOf: indexFile, encoding: .utf8)) ?? "", nil)
            case "saveIndex":
                guard let json = body["json"] as? String, json.utf8.count <= 4_000_000 else { return replyHandler(nil, "서가 목록이 너무 큽니다.") }
                try Data(json.utf8).write(to: indexFile, options: .atomic)
                replyHandler(true, nil)
            case "add":
                guard let file = book(body["id"]), let text = body["data"] as? String,
                      let data = Data(base64Encoded: text), data.count <= 200_000_000 else { return replyHandler(nil, "책 파일을 저장할 수 없습니다.") }
                try data.write(to: file, options: .atomic)
                replyHandler(true, nil)
            case "read":
                guard let file = book(body["id"]) else { return replyHandler(nil, "잘못된 책입니다.") }
                replyHandler(try Data(contentsOf: file).base64EncodedString(), nil)
            case "remove":
                guard let file = book(body["id"]) else { return replyHandler(nil, "잘못된 책입니다.") }
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
                replyHandler(true, nil)
            default:
                replyHandler(nil, "알 수 없는 서고 요청입니다.")
            }
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }
}

// The workbench terminal: a login shell on a real pty from /usr/bin/script, so
// full-screen programs work. Keystrokes come from the page, output goes back
// to it, and the window size reaches the shell through `stty -f <tty>`.
final class Shell: NSObject, WKScriptMessageHandlerWithReply {
    weak var web: WKWebView?
    var isOpen = false
    var openCode: ((String) -> Void)?
    private var process: Process?
    private var input: FileHandle?
    private var tty: String?
    private var header = Data()
    private var sawHeader = false

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == home,
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "잘못된 터미널 요청입니다.")
        }
        let cols = min(max((body["cols"] as? Int) ?? 80, 2), 1000)
        let rows = min(max((body["rows"] as? Int) ?? 24, 2), 1000)
        switch op {
        case "start":
            if process?.isRunning == true { return replyHandler(false, nil) }
            do { try start(cols: cols, rows: rows); replyHandler(true, nil) }
            catch { replyHandler(nil, "셸을 시작하지 못했습니다: \(error.localizedDescription)") }
        case "input":
            if let text = body["data"] as? String, text.utf8.count <= 1_000_000 { try? input?.write(contentsOf: Data(text.utf8)) }
            replyHandler(true, nil)
        case "resize":
            resize(cols: cols, rows: rows)
            replyHandler(true, nil)
        case "open":
            isOpen = (body["open"] as? Bool) ?? false
            replyHandler(true, nil)
        case "code":
            if let path = body["path"] as? String, path.utf8.count <= 4096 { openCode?(path) }
            replyHandler(true, nil)
        default:
            replyHandler(nil, "알 수 없는 터미널 요청입니다.")
        }
    }

    private func start(cols: Int, rows: Int) throws {
        let task = Process()
        let output = Pipe(), stdin = Pipe()
        let shell = ProcessInfo.processInfo.environment["SHELL"].flatMap { $0.hasPrefix("/") ? $0 : nil } ?? "/bin/zsh"
        task.executableURL = URL(fileURLWithPath: "/usr/bin/script")
        task.arguments = ["-q", "/dev/null", "/bin/sh", "-c",
                          "stty rows \(rows) cols \(cols) 2>/dev/null; echo \"__SHIPTTY__$(tty)\"; exec \"$0\" -l", shell]
        var environment = ProcessInfo.processInfo.environment
        environment["TERM"] = "xterm-256color"
        environment["COLORTERM"] = "truecolor"
        environment["LANG"] = environment["LANG"] ?? "ko_KR.UTF-8"
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")
        if (shell as NSString).lastPathComponent == "zsh", let dir = try? Shell.zshIntegration() {
            environment["SHIP_USER_ZDOTDIR"] = environment["ZDOTDIR"] ?? NSHomeDirectory()
            environment["ZDOTDIR"] = dir
        }
        task.environment = environment
        task.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
        task.standardInput = stdin
        task.standardOutput = output
        task.standardError = output
        header = Data(); sawHeader = false; tty = nil
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.received(data) }
        }
        task.terminationHandler = { [weak self] done in
            DispatchQueue.main.async {
                guard let self, self.process === done else { return }
                self.process = nil; self.input = nil; self.tty = nil
                self.web?.callAsyncJavaScript("window.shipTerminal?.exit(code)", arguments: ["code": Int(done.terminationStatus)],
                                              in: nil, in: .page, completionHandler: nil)
            }
        }
        try task.run()
        process = task
        input = stdin.fileHandleForWriting
    }

    // The first line names the pty; everything after it is the shell's own output.
    private func received(_ data: Data) {
        var data = data
        if !sawHeader {
            header.append(data)
            guard let end = header.firstIndex(of: 10) else { return }
            let line = String(decoding: header[..<end], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            if let range = line.range(of: "__SHIPTTY__") { tty = String(line[range.upperBound...]) }
            data = header.suffix(from: header.index(after: end))
            sawHeader = true
            header = Data()
        }
        guard !data.isEmpty else { return }
        web?.callAsyncJavaScript("window.shipTerminal?.output(data)", arguments: ["data": data.base64EncodedString()],
                                 in: nil, in: .page, completionHandler: nil)
    }

    private func resize(cols: Int, rows: Int) {
        guard let tty, tty.hasPrefix("/dev/tty"), process?.isRunning == true else { return }
        let stty = Process()
        stty.executableURL = URL(fileURLWithPath: "/bin/stty")
        stty.arguments = ["-f", tty, "rows", String(rows), "cols", String(cols)]
        try? stty.run()
    }

    // zsh reads our startup files, which load the user's own and then give
    // `code [folder]` to the app (an OSC 7717 sequence) instead of a new window.
    static func zshIntegration() throws -> String {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Agent Ship/zsh", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let load: (String) -> String = { name in
            """
            SHIP_ZDOTDIR="$ZDOTDIR"; ZDOTDIR="${SHIP_USER_ZDOTDIR:-$HOME}"
            [ -f "$ZDOTDIR/\(name)" ] && . "$ZDOTDIR/\(name)"
            SHIP_USER_ZDOTDIR="$ZDOTDIR"; ZDOTDIR="$SHIP_ZDOTDIR"

            """
        }
        let code = #"""
        code() {
          if (( $# <= 1 )) && [[ "${1:-.}" != -* ]] && [[ -e "${1:-.}" ]]; then
            local target="${${1:-.}:A}"
            printf '\033]7717;%s\007' "$(printf '%s' "$target" | base64 | tr -d '\n')"
          else
            command code "$@"
          fi
        }

        """#
        let files = [
            ".zshenv": load(".zshenv"),
            ".zprofile": load(".zprofile"),
            ".zshrc": load(".zshrc") + code,
            ".zlogin": load(".zlogin") + "ZDOTDIR=\"$SHIP_USER_ZDOTDIR\"\n",
        ]
        for (name, text) in files { try Data(text.utf8).write(to: dir.appendingPathComponent(name), options: .atomic) }
        return dir.path
    }

    func stop() {
        try? input?.close()
        if process?.isRunning == true { process?.terminate() }
    }
}

// VS Code from `code serve-web`, shown big over the deck like a modal. The
// workshop shell's `code` command asks for it, so the window never switches.
final class CodePane: NSObject, WKNavigationDelegate, WKUIDelegate {
    let backdrop = NSView()
    private let panel = NSView()
    private let web: WKWebView
    private let title = NSTextField(labelWithString: "VS Code")
    private let note = NSTextField(labelWithString: "")
    private var server: Process?
    private var base: URL?
    private var pending: String?
    private let token = UUID().uuidString.lowercased()
    private var log = ""
    var isVisible: Bool { !backdrop.isHidden }

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        backdrop.wantsLayer = true
        backdrop.layer?.backgroundColor = NSColor(calibratedRed: 0.03, green: 0.07, blue: 0.09, alpha: 0.72).cgColor
        backdrop.isHidden = true
        panel.wantsLayer = true
        panel.layer?.backgroundColor = NSColor(calibratedRed: 0.24, green: 0.17, blue: 0.13, alpha: 1).cgColor
        panel.layer?.cornerRadius = 10
        panel.layer?.masksToBounds = true
        panel.layer?.borderWidth = 4
        panel.layer?.borderColor = NSColor(calibratedRed: 0.42, green: 0.29, blue: 0.21, alpha: 1).cgColor
        title.font = .boldSystemFont(ofSize: 13)
        title.textColor = NSColor(calibratedRed: 0.95, green: 0.87, blue: 0.71, alpha: 1)
        note.font = .systemFont(ofSize: 11)
        note.textColor = NSColor(calibratedRed: 0.84, green: 0.75, blue: 0.57, alpha: 1)
        note.lineBreakMode = .byTruncatingTail
        let close = NSButton(title: "✕ 공방으로", target: self, action: #selector(hide))
        close.bezelStyle = .inline
        for v in [title, note, close, web] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; panel.addSubview(v) }
        panel.translatesAutoresizingMaskIntoConstraints = false
        backdrop.addSubview(panel)
        NSLayoutConstraint.activate([
            panel.leadingAnchor.constraint(equalTo: backdrop.leadingAnchor, constant: 18),
            panel.trailingAnchor.constraint(equalTo: backdrop.trailingAnchor, constant: -18),
            panel.topAnchor.constraint(equalTo: backdrop.topAnchor, constant: 14),
            panel.bottomAnchor.constraint(equalTo: backdrop.bottomAnchor, constant: -18),
            title.leadingAnchor.constraint(equalTo: panel.leadingAnchor, constant: 14),
            title.centerYAnchor.constraint(equalTo: panel.topAnchor, constant: 17),
            note.leadingAnchor.constraint(equalTo: title.trailingAnchor, constant: 12),
            note.centerYAnchor.constraint(equalTo: title.centerYAnchor),
            note.trailingAnchor.constraint(lessThanOrEqualTo: close.leadingAnchor, constant: -12),
            close.trailingAnchor.constraint(equalTo: panel.trailingAnchor, constant: -10),
            close.centerYAnchor.constraint(equalTo: title.centerYAnchor),
            web.leadingAnchor.constraint(equalTo: panel.leadingAnchor, constant: 4),
            web.trailingAnchor.constraint(equalTo: panel.trailingAnchor, constant: -4),
            web.topAnchor.constraint(equalTo: panel.topAnchor, constant: 34),
            web.bottomAnchor.constraint(equalTo: panel.bottomAnchor, constant: -4),
        ])
    }

    private static func cli() -> String? {
        ["/opt/homebrew/bin/code", "/usr/local/bin/code",
         "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"]
            .first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    func open(_ raw: String) {
        var isDirectory: ObjCBool = false
        guard raw.hasPrefix("/"), FileManager.default.fileExists(atPath: raw, isDirectory: &isDirectory) else { return }
        let folder = isDirectory.boolValue ? raw : (raw as NSString).deletingLastPathComponent
        title.stringValue = "VS Code · " + (folder as NSString).lastPathComponent
        backdrop.isHidden = false
        backdrop.window?.makeFirstResponder(web)
        pending = folder
        if base != nil { load() } else { startServer() }
    }

    var onHide: (() -> Void)?

    @objc func hide() {
        guard isVisible else { return }
        backdrop.isHidden = true
        onHide?()
    }

    private func load() {
        guard let base, let folder = pending,
              let url = URL(string: "\(base.absoluteString)/?tkn=\(token)&folder=\(folder.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? folder)") else { return }
        pending = nil
        note.stringValue = folder.replacingOccurrences(of: NSHomeDirectory(), with: "~")
        web.load(URLRequest(url: url))
    }

    private func startServer() {
        guard server?.isRunning != true else { return }
        guard let code = CodePane.cli() else {
            note.stringValue = "VS Code의 code 명령을 찾지 못했습니다. VS Code에서 Shell Command를 설치해 주세요."
            return
        }
        note.stringValue = "VS Code 서버 여는 중… (처음 한 번은 서버를 내려받습니다) · 사용 시 VS Code Server 라이선스(aka.ms/vscode-server-license)에 동의하는 것으로 간주됩니다"
        let task = Process(), output = Pipe()
        task.executableURL = URL(fileURLWithPath: code)
        task.arguments = ["serve-web", "--host", "127.0.0.1", "--port", "0", "--connection-token", token,
                          "--default-folder", NSHomeDirectory()]
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (environment["PATH"] ?? "/usr/bin:/bin")
        task.environment = environment
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = output
        task.standardError = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.serverSaid(String(decoding: data, as: UTF8.self)) }
        }
        task.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                self?.base = nil
                self?.note.stringValue = "VS Code 서버가 멈췄습니다. code . 를 다시 입력하면 새로 엽니다."
            }
        }
        do { try task.run(); server = task } catch { note.stringValue = "VS Code 서버를 시작하지 못했습니다." }
    }

    private func serverSaid(_ text: String) {
        guard base == nil else { return }
        log += text
        guard let range = log.range(of: #"http://127\.0\.0\.1:\d+"#, options: .regularExpression) else { return }
        base = URL(string: String(log[range]))
        log = ""
        load()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if let base, url.host == base.host, url.port == base.port { return decisionHandler(.allow) }
        if ["about", "blob", "data"].contains(url.scheme ?? "") { return decisionHandler(.allow) }
        // Markdown preview and other webviews run in frames served from VS Code's CDN.
        if action.targetFrame?.isMainFrame == false, url.scheme == "https",
           url.host?.hasSuffix(".vscode-cdn.net") == true { return decisionHandler(.allow) }
        if url.scheme == "https", action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil
    }

    func stop() {
        if server?.isRunning == true { server?.terminate() }
    }
}

// The Mac's own calendars (Calendar.app, with whatever Google or iCloud
// accounts it holds), read-only. macOS asks the captain once for access.
final class ShipCalendar: NSObject, WKScriptMessageHandlerWithReply {
    private let store = EKEventStore()
    weak var web: WKWebView?
    private var watching = false

    private var allowed: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == home,
              let body = message.body as? [String: Any], body["op"] as? String == "events",
              let from = body["from"] as? Double, let to = body["to"] as? Double,
              to > from, to - from <= 120 * 86_400_000 else {
            return replyHandler(nil, "잘못된 달력 요청입니다.")
        }
        let start = Date(timeIntervalSince1970: from / 1000), end = Date(timeIntervalSince1970: to / 1000)
        switch EKEventStore.authorizationStatus(for: .event) {
        case .fullAccess:
            replyHandler(events(start, end), nil)
        case .notDetermined:
            store.requestFullAccessToEvents { [weak self] granted, _ in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if granted { replyHandler(self.events(start, end), nil) }
                    else { replyHandler(nil, "denied") }
                }
            }
        default:
            replyHandler(nil, "denied")
        }
    }

    private func events(_ start: Date, _ end: Date) -> String {
        watch()
        let found = store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: nil))
        let list: [[String: Any]] = found.map { e in
            var item: [String: Any] = [
                "title": e.title ?? "",
                "start": e.startDate.timeIntervalSince1970 * 1000,
                "end": e.endDate.timeIntervalSince1970 * 1000,
                "allDay": e.isAllDay,
                "calendar": e.calendar?.title ?? "",
            ]
            if let color = e.calendar?.color?.usingColorSpace(.sRGB) {
                item["color"] = String(format: "#%02x%02x%02x", Int(color.redComponent * 255), Int(color.greenComponent * 255), Int(color.blueComponent * 255))
            }
            if let location = e.location, !location.isEmpty { item["location"] = location }
            return item
        }
        let data = (try? JSONSerialization.data(withJSONObject: list)) ?? Data("[]".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    // Edits made in Calendar.app show up on the deck without reopening.
    private func watch() {
        guard !watching, allowed else { return }
        watching = true
        NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in
            self?.web?.evaluateJavaScript("window.shipCalendar?.changed()", completionHandler: nil)
        }
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let fullScreenPreference = "AgentShipFullScreen"
    private let shipCalendar = ShipCalendar()
    private var window: NSWindow!
    private var web: WKWebView!
    private var escapeMonitor: Any?
    private var watcher: Process?
    private var parentPipe: Pipe?
    private var pending: Any?
    private var delivering = false
    private var closing = false
    private var readingStarted = false
    private let shell = Shell()
    private let codePane = CodePane()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Agent Ship 종료", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(appMenuItem)
        menu.setSubmenu(appMenu, for: appMenuItem)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "편집")
        editMenu.addItem(withTitle: "복사", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "붙여넣기", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "전체 선택", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        menu.addItem(editItem)
        menu.setSubmenu(editMenu, for: editItem)
        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "보기")
        let fullScreen = viewMenu.addItem(withTitle: "전체 화면 전환", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.control, .command]
        menu.addItem(viewItem)
        menu.setSubmenu(viewMenu, for: viewItem)
        NSApp.mainMenu = menu

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "shipAudio")
        if let prefs = UserDefaults.standard.string(forKey: "shipAudio"),
           let data = try? JSONEncoder().encode(prefs), let value = String(data: data, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: "window.shipAudioSettings = " + value,
                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(Assets(root: Bundle.main.resourceURL!.appendingPathComponent("client")), forURLScheme: "ship")
        config.userContentController.add(self, name: "shipReady")
        config.userContentController.add(self, name: "refreshLogbook")
        config.userContentController.add(self, name: "configureLogbook")
        config.userContentController.addScriptMessageHandler(Library(), contentWorld: .page, name: "shipLibrary")
        config.userContentController.addScriptMessageHandler(shell, contentWorld: .page, name: "shipTerminal")
        config.userContentController.addScriptMessageHandler(shipCalendar, contentWorld: .page, name: "shipCalendar")
        web = WKWebView(frame: .zero, configuration: config)
        shipCalendar.web = web
        web.navigationDelegate = self
        shell.web = web
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 760),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.delegate = self
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.title = "Agent Ship"
        window.minSize = NSSize(width: 820, height: 540)
        let content = NSView()
        web.frame = content.bounds
        web.autoresizingMask = [.width, .height]
        codePane.backdrop.frame = content.bounds
        codePane.backdrop.autoresizingMask = [.width, .height]
        content.addSubview(web)
        content.addSubview(codePane.backdrop)
        window.contentView = content
        shell.openCode = { [weak self] path in self?.codePane.open(path) }
        codePane.onHide = { [weak self] in
            guard let self else { return }
            self.window.makeFirstResponder(self.web)
            self.web.evaluateJavaScript("window.shipTerminal?.focus()", completionHandler: nil)
        }
        // Escape steps back one layer: VS Code to the workshop, the workshop to
        // the deck, then the deck's own dismiss. It never reaches the window,
        // where it would leave full screen.
        escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.window === self.window, event.keyCode == 53,
                  event.modifierFlags.intersection([.command, .control, .option, .shift]).isEmpty,
                  self.window.attachedSheet == nil else { return event }
            if !event.isARepeat {
                if self.codePane.isVisible { self.codePane.hide() }
                else if self.shell.isOpen { self.web.evaluateJavaScript("window.shipTerminal?.close()", completionHandler: nil) }
                else { self.web.evaluateJavaScript("window.agentShipDismiss?.()", completionHandler: nil) }
            }
            return nil
        }
        window.center()
        window.setFrameAutosaveName("AgentShipWindow")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        web.load(URLRequest(url: home))
        if UserDefaults.standard.bool(forKey: fullScreenPreference) && !window.styleMask.contains(.fullScreen) {
            window.toggleFullScreen(nil)
        }
    }

    func windowDidEnterFullScreen(_ notification: Notification) {
        UserDefaults.standard.set(true, forKey: fullScreenPreference)
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        if !closing { UserDefaults.standard.set(false, forKey: fullScreenPreference) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           let url = action.request.url, url.scheme == "https",
           url.user == nil, url.password == nil, url.port == nil,
           ((url.host == "github.com" && url.path.range(of: #"^/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+$"#, options: .regularExpression) != nil)
            || (url.host == "app.notion.com" && url.path.range(of: #"^/p/[a-fA-F0-9]{32}$"#, options: .regularExpression) != nil)) {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(action.request.url == home && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [UTType(filenameExtension: "epub") ?? .data]
        panel.message = "항해 서고에 실을 EPUB 책을 고르세요."
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == home else { return }
        if message.name == "shipAudio", let prefs = message.body as? String, prefs.utf8.count <= 128 {
            UserDefaults.standard.set(prefs, forKey: "shipAudio")
            return
        }
        if message.name == "configureLogbook", let board = message.body as? String, board.utf8.count <= 4096,
           var data = try? JSONEncoder().encode(["board": board]) {
            data.append(10)
            try? parentPipe?.fileHandleForWriting.write(contentsOf: data)
            return
        }
        if message.name == "refreshLogbook" {
            try? parentPipe?.fileHandleForWriting.write(contentsOf: Data("refreshLogbook\n".utf8))
            return
        }
        guard message.name == "shipReady", !readingStarted else { return }
        readingStarted = true
        startWatcher()
    }

    private func startWatcher() {
        let task = Process()
        let output = Pipe()
        let input = Pipe()
        let resources = Bundle.main.resourceURL!
        task.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("node")
        task.arguments = [resources.appendingPathComponent("server/ship-watch.js").path]
        var environment = ["HOME": NSHomeDirectory(), "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"]
        for key in ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "LANG"] {
            environment[key] = ProcessInfo.processInfo.environment[key]
        }
        task.environment = environment
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        task.standardInput = input
        task.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, !self.closing else { return }
                self.error("로그 감지기가 종료됐습니다. 앱을 다시 열어 주세요.")
            }
        }
        do { try task.run() } catch {
            self.error("번들에 포함된 로그 감지기를 실행할 수 없습니다.")
            return
        }
        watcher = task
        parentPipe = input
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var data = Data()
            let reader = output.fileHandleForReading
            while true {
                let part = reader.availableData
                if part.isEmpty { return }
                data.append(part)
                while let end = data.firstIndex(of: 10) {
                    let line = data[..<end]
                    if let value = try? JSONSerialization.jsonObject(with: line) {
                        DispatchQueue.main.async { self?.deliver(value) }
                    }
                    data.removeSubrange(...end)
                }
            }
        }
    }

    private func deliver(_ value: Any) {
        pending = value
        flush()
    }
    private func flush() {
        guard !closing, !delivering, let value = pending else { return }
        pending = nil
        delivering = true
        web.callAsyncJavaScript("window.agentShipApply(snapshot)", arguments: ["snapshot": value],
                                in: nil, in: .page) { [weak self] result in
            guard let self else { return }
            self.delivering = false
            if case .failure = result, !self.closing {
                self.error("활동을 화면에 표시할 수 없습니다. 앱을 다시 열어 주세요.")
                return
            }
            self.flush()
        }
    }

    private func error(_ text: String) {
        let alert = NSAlert()
        alert.messageText = "Agent Ship"
        alert.informativeText = text
        alert.beginSheetModal(for: window)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        closing = true
        if let escapeMonitor { NSEvent.removeMonitor(escapeMonitor) }
        try? parentPipe?.fileHandleForWriting.close()
        if watcher?.isRunning == true { watcher?.terminate() }
        shell.stop()
        codePane.stop()
    }
}
let app = NSApplication.shared
let delegate = App()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
