#import <Cocoa/Cocoa.h>
@interface Launcher : NSObject <NSApplicationDelegate>
@property(strong) NSTask *task;
@property(strong) NSStatusItem *status;
@end
@implementation Launcher
- (void)show:(id)sender {
    [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:@"http://127.0.0.1:8765/"]];
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.status=[[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
    self.status.button.title=@"DocuMind";
    NSMenu *menu=[NSMenu new];
    NSMenuItem *open=[menu addItemWithTitle:@"Open DocuMind" action:@selector(show:) keyEquivalent:@"o"];
    open.target=self;
    [menu addItemWithTitle:@"Quit DocuMind" action:@selector(terminate:) keyEquivalent:@"q"];
    self.status.menu=menu;
    self.task=[NSTask new];
    NSString *runtime=[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"DocuMindServer"];
    self.task.launchPath=[runtime stringByAppendingPathComponent:@"DocuMindServer"];
    self.task.currentDirectoryPath=runtime;
    [self.task launch];
    dispatch_async(dispatch_get_global_queue(0,0), ^{
        BOOL ready=NO;
        for(int n=0;n<120 && self.task.running;n++){
            [NSThread sleepForTimeInterval:.25];
            NSData *data=[NSData dataWithContentsOfURL:[NSURL URLWithString:@"http://127.0.0.1:8765/api/health"]];
            if(data && [[[NSJSONSerialization JSONObjectWithData:data options:0 error:nil] objectForKey:@"online"] boolValue]){ready=YES;break;}
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if(ready) [self show:nil];
            else {
                NSAlert *a=[NSAlert new];a.messageText=@"DocuMind could not start. Check port 8765.";[a runModal];
            }
            if(!ready || !self.task.running)[NSApp terminate:nil];
        });
    });
}
- (void)applicationWillTerminate:(NSNotification *)n {
    if(self.task.running){[self.task terminate];[self.task waitUntilExit];}
}
@end
int main(void){
    @autoreleasepool{
        NSApplication *app=[NSApplication sharedApplication];
        Launcher *delegate=[Launcher new];
        app.delegate=delegate;[app run];
    }
    return 0;
}
