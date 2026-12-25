#import <Vision/Vision.h>
int main(int argc,char **argv){
 @autoreleasepool {
 VNRecognizeTextRequest *r=[VNRecognizeTextRequest new];
 r.automaticallyDetectsLanguage=YES;
 NSURL *url=[NSURL fileURLWithPath:@(argv[1])];
 VNImageRequestHandler *h=[[VNImageRequestHandler alloc] initWithURL:url options:@{}];
 if(![h performRequests:@[r] error:nil]) return 1;
 for(VNRecognizedTextObservation *o in r.results) puts([o topCandidates:1].firstObject.string.UTF8String);
 }
 return 0;
}
