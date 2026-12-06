import AppKit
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

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let fullScreenPreference = "AgentShipFullScreen"
    private var window: NSWindow!
    private var web: WKWebView!
    private var escapeMonitor: Any?
    private var watcher: Process?
    private var parentPipe: Pipe?
    private var pending: Any?
    private var delivering = false
    private var closing = false
    private var readingStarted = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Agent Ship 종료", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(appMenuItem)
        menu.setSubmenu(appMenu, for: appMenuItem)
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
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 760),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.delegate = self
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.title = "Agent Ship"
        window.minSize = NSSize(width: 820, height: 540)
        window.contentView = web
        escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.window === self.window, event.keyCode == 53,
                  event.modifierFlags.intersection([.command, .control, .option, .shift]).isEmpty,
                  self.window.attachedSheet == nil else { return event }
            if !event.isARepeat {
                self.web.evaluateJavaScript("window.agentShipDismiss?.()", completionHandler: nil)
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
    }
}
let app = NSApplication.shared
let delegate = App()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
