import AppKit
import CoreGraphics
import Foundation

// key-poster: Ultra-fast keyboard shortcut simulation via CGEvent.
// Usage: key-poster <command>
//   paste   → Cmd+V
//   copy    → Cmd+C
//
// CGEvent posts directly to the system event stream (~5-15ms),
// replacing osascript/AppleScript (~180ms child process spawn).
// Requires Accessibility permission (same as globe-listener).

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: key-poster <paste|copy> [bundle-id] [pid]\n", stderr)
    exit(1)
}

let command = CommandLine.arguments[1].lowercased()
let targetBundleId = CommandLine.arguments.count >= 3 ? CommandLine.arguments[2] : nil
let targetPid = CommandLine.arguments.count >= 4 ? pid_t(CommandLine.arguments[3]) : nil

// Key codes (from Carbon/Events.h)
let kVK_Command: CGKeyCode = 55
let kVK_V: CGKeyCode = 9
let kVK_C: CGKeyCode = 8

let keyCode: CGKeyCode
switch command {
case "paste":
    keyCode = kVK_V
case "copy":
    keyCode = kVK_C
default:
    fputs("Unknown command: \(command). Use 'paste' or 'copy'.\n", stderr)
    exit(1)
}

func activateTargetApp() {
    var app: NSRunningApplication?

    if let targetPid {
        app = NSRunningApplication(processIdentifier: targetPid)
    }

    if app == nil, let targetBundleId {
        app = NSRunningApplication.runningApplications(withBundleIdentifier: targetBundleId).first
    }

    guard let app else { return }

    app.activate(options: [.activateIgnoringOtherApps])

    for _ in 0..<20 {
        if app.isActive { return }
        usleep(50_000)
    }
}

func postCommandShortcut(_ keyCode: CGKeyCode) -> Bool {
    let src = CGEventSource(stateID: .combinedSessionState)
    let tap: CGEventTapLocation = .cghidEventTap

    guard let commandDown = CGEvent(keyboardEventSource: src, virtualKey: kVK_Command, keyDown: true),
          let keyDown = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false),
          let commandUp = CGEvent(keyboardEventSource: src, virtualKey: kVK_Command, keyDown: false) else {
        return false
    }

    commandDown.flags = .maskCommand
    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    commandUp.flags = []

    commandDown.post(tap: tap)
    usleep(20_000)
    keyDown.post(tap: tap)
    usleep(20_000)
    keyUp.post(tap: tap)
    usleep(20_000)
    commandUp.post(tap: tap)
    return true
}

activateTargetApp()

if !postCommandShortcut(keyCode) {
    fputs("Failed to create CGEvent\n", stderr)
    exit(1)
}
