#import <AppKit/AppKit.h>
// Explicitly supply the artwork to About as LaunchServices can cache an earlier
// development icon when the bundle path, identifier and version stay unchanged.
@interface WdbAboutController : NSObject
@property(nonatomic, retain) NSImage *icon;
- (void)showAbout:(id)sender;
@end
@implementation WdbAboutController
- (void)showAbout:(id)sender {
    (void)sender;
    [NSApp orderFrontStandardAboutPanelWithOptions:@{ NSAboutPanelOptionApplicationIcon: self.icon }];
}
@end
static WdbAboutController *aboutController;
void wdb_apply_app_icon(void) {
    @autoreleasepool {
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        if (@available(macOS 14.0, *)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
        for (NSWindow *window in NSApp.windows) {
            if (window.canBecomeKeyWindow && window.contentView.frame.size.height > 100) {
                window.collectionBehavior = (window.collectionBehavior & ~NSWindowCollectionBehaviorCanJoinAllSpaces) | NSWindowCollectionBehaviorMoveToActiveSpace;
                [window makeKeyAndOrderFront:nil];
                [window orderFrontRegardless];
            }
        }
        NSString *path = [[NSBundle mainBundle] pathForResource:@"app" ofType:@"icns"];
        NSImage *icon = [[NSImage alloc] initWithContentsOfFile:path];
        if (!icon) return;
        [[NSApplication sharedApplication] setApplicationIconImage:icon];
        aboutController = [[WdbAboutController alloc] init];
        aboutController.icon = icon;
        for (NSMenuItem *root in NSApp.mainMenu.itemArray) {
            for (NSMenuItem *item in root.submenu.itemArray) {
                if (item.action == @selector(orderFrontStandardAboutPanel:)) {
                    item.target = aboutController;
                    item.action = @selector(showAbout:);
                }
            }
        }
        [icon release];
    }
}
