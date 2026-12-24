import Cocoa
import WebKit

private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let webRoot: URL
    private let ioQueue = DispatchQueue(label: "rudolf.bundle.io", qos: .userInitiated, attributes: .concurrent)
    private let lock = NSLock()
    private var stoppedTasks = Set<ObjectIdentifier>()

    init(webRoot: URL) {
        self.webRoot = webRoot.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorBadURL))
            return
        }

        let taskId = ObjectIdentifier(urlSchemeTask)
        var relPath = url.path
        while relPath.hasPrefix("/") { relPath.removeFirst() }
        if relPath.isEmpty { relPath = "index.html" }

        let fileURL = webRoot.appendingPathComponent(relPath).standardizedFileURL
        let rootPath = webRoot.path

        ioQueue.async { [weak self] in
            guard let self else { return }
            let isStopped = { () -> Bool in
                self.lock.lock()
                defer { self.lock.unlock() }
                return self.stoppedTasks.contains(taskId)
            }
            if isStopped() { return }

            guard fileURL.path.hasPrefix(rootPath),
                  let data = try? Data(contentsOf: fileURL) else {
                DispatchQueue.main.async {
                    if isStopped() { return }
                    let notFound = HTTPURLResponse(
                        url: url,
                        statusCode: 404,
                        httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "text/plain; charset=utf-8"]
                    )!
                    urlSchemeTask.didReceive(notFound)
                    urlSchemeTask.didReceive(Data("Not Found".utf8))
                    urlSchemeTask.didFinish()
                }
                return
            }

            let mime = Self.mimeType(for: fileURL.pathExtension.lowercased())
            let response = HTTPURLResponse(
                url: url,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mime,
                    "Content-Length": "\(data.count)",
                    "Access-Control-Allow-Origin": "*",
                    "Cache-Control": "public, max-age=3600"
                ]
            )!
            DispatchQueue.main.async {
                if isStopped() { return }
                urlSchemeTask.didReceive(response)
                urlSchemeTask.didReceive(data)
                urlSchemeTask.didFinish()
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let taskId = ObjectIdentifier(urlSchemeTask)
        lock.lock()
        stoppedTasks.insert(taskId)
        lock.unlock()
    }

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "mp3": return "audio/mpeg"
        case "ogg": return "audio/ogg"
        case "wav": return "audio/wav"
        case "glb": return "model/gltf-binary"
        case "gltf": return "model/gltf+json"
        case "wasm": return "application/wasm"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenuBar()

        guard let resourceURL = Bundle.main.resourceURL else {
            NSApp.terminate(nil)
            return
        }
        let webRoot = resourceURL.appendingPathComponent("web", isDirectory: true)

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.setURLSchemeHandler(BundleSchemeHandler(webRoot: webRoot), forURLScheme: "rudolf")

        let bridgeJS = """
        window.__RUDOLF_DESKTOP__ = true;
        window.__TAURI_INTERNALS__ = {
          invoke: function(cmd) {
            return new Promise(function(resolve) {
              try {
                window.webkit.messageHandlers.rudolfDesktop.postMessage(String(cmd));
              } catch (_) {}
              resolve(true);
            });
          }
        };
        """
        let userScript = WKUserScript(source: bridgeJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(userScript)
        config.userContentController.add(self, name: "rudolfDesktop")

        let frame = NSRect(x: 0, y: 0, width: 1280, height: 720)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Альпы Рудольфа"
        window.minSize = NSSize(width: 960, height: 540)
        window.collectionBehavior = [.fullScreenPrimary]
        window.backgroundColor = NSColor(red: 9.0 / 255.0, green: 25.0 / 255.0, blue: 43.0 / 255.0, alpha: 1.0)
        window.center()
        window.delegate = self

        webView = WKWebView(frame: frame, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")
        webView.allowsBackForwardNavigationGestures = false
        window.contentView = webView

        if let startURL = URL(string: "rudolf://app/index.html") {
            webView.load(URLRequest(url: startURL))
        }

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let cmd = message.body as? String else { return }
        DispatchQueue.main.async { [weak self] in
            switch cmd {
            case "toggle_fullscreen":
                self?.window.toggleFullScreen(nil)
            case "quit_app":
                NSApp.terminate(nil)
            default:
                break
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func setupMenuBar() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "Альпы Рудольфа")
        appMenu.addItem(
            withTitle: "Полноэкранный режим",
            action: #selector(NSWindow.toggleFullScreen(_:)),
            keyEquivalent: "f"
        )
        appMenu.addItem(.separator())
        appMenu.addItem(
            withTitle: "Завершить Альпы Рудольфа",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        NSApp.mainMenu = mainMenu
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
