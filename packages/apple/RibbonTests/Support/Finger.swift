import UIKit
import XCTest

/// A finger on the simulator's screen, for what only a real touch can show:
/// how a scroll view, its momentum and its hit testing behave under a thumb.
/// Its touches are handed to UIKit as the system hands it real ones, the way
/// WebKit's own tests make theirs. The calls that do it are private to the
/// system, so they're looked up as the test runs, and only the tests have them.
@MainActor
final class Finger {
    /// A finger put down, moved in a straight line and lifted: a flick, or, going nowhere, a tap or a hold.
    struct Stroke {
        let from: CGPoint
        let to: CGPoint
        /// When it comes down, in milliseconds from the start, and how long it stays down.
        let at: Double
        let lasting: Double
    }

    private enum Phase { case down, moved, up }

    private typealias Event = UnsafeMutableRawPointer
    private typealias MakeHand = @convention(c) (UnsafeRawPointer?, UInt64, UInt32, UInt32, UInt32, UInt32, UInt32, Double, Double, Double, Double, Double, Bool, Bool, UInt32) -> Event?
    private typealias MakeFinger = @convention(c) (UnsafeRawPointer?, UInt64, UInt32, UInt32, UInt32, Double, Double, Double, Double, Double, Bool, Bool, UInt32) -> Event?
    private typealias Append = @convention(c) (Event, Event, UInt32) -> Void
    private typealias SetInteger = @convention(c) (Event, UInt32, Int) -> Void
    private typealias SetFloat = @convention(c) (Event, UInt32, Double) -> Void
    private typealias SetSender = @convention(c) (Event, UInt64) -> Void
    private typealias SetWindow = @convention(c) (Event, UInt32, UInt8, UInt8, UnsafeRawPointer?, Double, Float) -> Void
    private typealias ContextId = @convention(c) (AnyObject, Selector) -> UInt32
    private typealias Enqueue = @convention(c) (AnyObject, Selector, Event) -> Void

    private let window: UIWindow
    private let makeHand: MakeHand
    private let makeFinger: MakeFinger
    private let append: Append
    private let setInteger: SetInteger
    private let setFloat: SetFloat
    private let setSender: SetSender
    private let setWindow: SetWindow

    init(on window: UIWindow) throws {
        self.window = window
        let iokit = try XCTUnwrap(dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", RTLD_NOW), "no IOKit")
        let backboard = try XCTUnwrap(dlopen("/System/Library/PrivateFrameworks/BackBoardServices.framework/BackBoardServices", RTLD_NOW), "no BackBoardServices")
        func find<T>(_ name: String, in library: UnsafeMutableRawPointer, as type: T.Type) throws -> T {
            unsafeBitCast(try XCTUnwrap(dlsym(library, name), "no \(name)"), to: type)
        }
        makeHand = try find("IOHIDEventCreateDigitizerEvent", in: iokit, as: MakeHand.self)
        makeFinger = try find("IOHIDEventCreateDigitizerFingerEvent", in: iokit, as: MakeFinger.self)
        append = try find("IOHIDEventAppendEvent", in: iokit, as: Append.self)
        setInteger = try find("IOHIDEventSetIntegerValue", in: iokit, as: SetInteger.self)
        setFloat = try find("IOHIDEventSetFloatValue", in: iokit, as: SetFloat.self)
        setSender = try find("IOHIDEventSetSenderID", in: iokit, as: SetSender.self)
        setWindow = try find("BKSHIDEventSetDigitizerInfo", in: backboard, as: SetWindow.self)
    }

    /// Make some strokes, one after another, on a clock of their own as a thumb is: an app too busy to look hears of
    /// each touch late, stamped with when it was made. Done once the last finger has lifted.
    func make(_ strokes: [Stroke]) async {
        var base = mach_timebase_info()
        mach_timebase_info(&base)
        let ticks = { (ms: Double) in UInt64(ms * 1_000_000 * Double(base.denom) / Double(base.numer)) }
        let start = mach_absolute_time() + ticks(20)
        var touches: [(phase: Phase, point: CGPoint, time: UInt64)] = []
        for stroke in strokes {
            // Moved every 8 ms, as often as a screen looks for a finger.
            let steps = stroke.from == stroke.to ? 0 : Int(stroke.lasting / 8)
            touches.append((.down, stroke.from, start + ticks(stroke.at)))
            for step in 0..<steps {
                let part = Double(step + 1) / Double(steps)
                let point = CGPoint(x: stroke.from.x + (stroke.to.x - stroke.from.x) * part, y: stroke.from.y + (stroke.to.y - stroke.from.y) * part)
                touches.append((.moved, point, start + ticks(stroke.at + (stroke.lasting - 4) * part)))
            }
            touches.append((.up, stroke.to, start + ticks(stroke.at + stroke.lasting)))
        }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            Thread.detachNewThread {
                for touch in touches {
                    mach_wait_until(touch.time)
                    DispatchQueue.main.async {
                        MainActor.assumeIsolated { self.send(touch.phase, at: touch.point, time: touch.time) }
                    }
                }
                DispatchQueue.main.async { done.resume() }
            }
        }
    }

    /// The finger comes down, moves or lifts at a point of the window.
    private func send(_ phase: Phase, at point: CGPoint, time: UInt64) {
        let touching = phase != .up
        // What of it changed: where it is, as it moves; whether it touches, and which finger it is, as it comes and goes.
        let changed: UInt32 = phase == .moved ? (1 << 2 | 1 << 6) : (1 << 1 | 1 << 5)
        let hand: UInt32 = 3
        guard let event = makeHand(nil, time, hand, 0, 0, changed, 0, 0, 0, 0, 0, 0, false, touching, 0),
              let finger = makeFinger(nil, time, 2, 2, changed, point.x, point.y, 0, 0, 0, touching, touching, 0) else { return XCTFail("no touch could be made") }
        setInteger(event, 0xB0019, 1) // on the screen itself, not a trackpad
        setFloat(finger, 0xB0014, 5) // as wide as a fingertip
        append(event, finger, 0)
        setSender(event, 0x1_0000_027F)
        let contextId = NSSelectorFromString("_contextId")
        setWindow(event, unsafeBitCast(window.method(for: contextId), to: ContextId.self)(window, contextId), 0, 0, nil, 0, 0)
        let enqueue = NSSelectorFromString("_enqueueHIDEvent:")
        unsafeBitCast(UIApplication.shared.method(for: enqueue), to: Enqueue.self)(UIApplication.shared, enqueue, event)
    }
}
