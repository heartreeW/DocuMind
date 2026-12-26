#import <Vision/Vision.h>
int main(int argc,char **argv){
 @autoreleasepool {
 VNRecognizeTextRequest *r=[VNRecognizeTextRequest new];
 r.automaticallyDetectsLanguage=YES;
 NSURL *url=[NSURL fileURLWithPath:@(argv[1])];
 VNImageRequestHandler *h=[[VNImageRequestHandler alloc] initWithURL:url options:@{}];
 if(![h performRequests:@[r] error:nil]) return 1;
 NSMutableArray *rows=[NSMutableArray array];
 for(VNRecognizedTextObservation *o in r.results){
    NSString *text=[o topCandidates:1].firstObject.string;
    if(!text)continue;
    if(argc<3){puts(text.UTF8String);continue;}
    CGRect b=o.boundingBox;
    [rows addObject:@{@"text":text,@"x":@(b.origin.x+b.size.width/2),@"y":@(1-b.origin.y-b.size.height/2)}];
 }
 if(argc>=3){
    NSData *json=[NSJSONSerialization dataWithJSONObject:rows options:0 error:nil];
    fwrite(json.bytes,1,json.length,stdout);
 }
 }
 return 0;
}
