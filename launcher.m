#import <Cocoa/Cocoa.h>

@interface Launcher : NSObject <NSApplicationDelegate>
@property(strong) NSTask *task;
@property(strong) NSStatusItem *status;
@property(strong) NSMenuItem *open;
@property BOOL closing;
@end

@implementation Launcher
- (void)show:(id)sender {
    if (self.open.enabled && self.task.running)
        [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:@"http://127.0.0.1:8765/"]];
}
- (void)failed {
    if (self.closing) return;
    self.closing = YES;
    NSAlert *alert = [NSAlert new];
    alert.messageText = self.open.enabled ? @"DocuMind stopped unexpectedly." : @"DocuMind could not start.";
    alert.informativeText = @"Check that port 8765 is free, then reopen DocuMind.";
    [alert runModal];
    [NSApp terminate:nil];
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.status = [[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
    self.status.button.title = @"DocuMind";
    NSMenu *menu = [NSMenu new];
    menu.autoenablesItems = NO;
    self.open = [menu addItemWithTitle:@"Open DocuMind" action:@selector(show:) keyEquivalent:@"o"];
    self.open.target = self;
    self.open.enabled = NO;
    [menu addItemWithTitle:@"Quit DocuMind" action:@selector(terminate:) keyEquivalent:@"q"];
    self.status.menu = menu;

    self.task = [NSTask new];
    NSString *runtime = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"DocuMindServer"];
    self.task.executableURL = [NSURL fileURLWithPath:[runtime stringByAppendingPathComponent:@"DocuMindServer"]];
    self.task.currentDirectoryURL = [NSURL fileURLWithPath:runtime];
    self.task.arguments = @[@"--launcher-pipe"];
    NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
    env[@"DOCUMIND_PORT"] = @"8765";
    self.task.environment = env;
    // Only this child can signal readiness. Never open a service that
    // already occupied the port while the packaged server was loading.
    NSPipe *pipe = [NSPipe pipe];
    self.task.standardOutput = pipe;
    __weak Launcher *owner = self;
    self.task.terminationHandler = ^(NSTask *task) {
        dispatch_async(dispatch_get_main_queue(), ^{ [owner failed]; });
    };
    if (![self.task launchAndReturnError:NULL]) {
        [self failed];
        return;
    }
    dispatch_async(dispatch_get_global_queue(0, 0), ^{
        NSFileHandle *stream = pipe.fileHandleForReading;
        NSMutableData *pending = [NSMutableData data];
        NSData *marker = [@"DOCUMIND_READY\n" dataUsingEncoding:NSUTF8StringEncoding];
        BOOL opened = NO;
        while (YES) {
            @autoreleasepool {
                NSData *chunk = stream.availableData;
                if (!chunk.length) break;
                if (opened) continue;
                [pending appendData:chunk];
                if ([pending rangeOfData:marker options:0 range:NSMakeRange(0, pending.length)].location != NSNotFound) {
                    opened = YES;
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (self.closing || !self.task.running) return;
                        self.open.enabled = YES;
                        [self show:nil];
                    });
                } else if (pending.length > marker.length) {
                    [pending replaceBytesInRange:NSMakeRange(0, pending.length - marker.length) withBytes:NULL length:0];
                }
            }
        }
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (!self.open.enabled) [self failed];
    });
}
- (void)applicationWillTerminate:(NSNotification *)n {
    self.closing = YES;
    if (self.task.running) {
        [self.task terminate];
        [self.task waitUntilExit];
    }
}
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        __attribute__((objc_precise_lifetime)) Launcher *delegate = [Launcher new];
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
