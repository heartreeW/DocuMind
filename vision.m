#import <Vision/Vision.h>

// Keep language correction for prose and CJK. A second, verbatim reading
// is evidence only. The caller checks the actual ink before using it.
static NSString *identifierReading(VNImageRequestHandler *handler, NSString *text) {
    if (text.length > 64 ||
        [text rangeOfString:@"^[A-Za-z]{3,40} [A-Z]{0,4}[0-9]{2,12}$"
                    options:NSRegularExpressionSearch].location == NSNotFound) {
        return nil;
    }
    VNRecognizeTextRequest *raw = [VNRecognizeTextRequest new];
    raw.automaticallyDetectsLanguage = YES;
    raw.usesLanguageCorrection = NO;
    if (![handler performRequests:@[raw] error:nil] || raw.results.count != 1)
        return nil;
    return [raw.results.firstObject topCandidates:1].firstObject.string;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc < 2) return 1;
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        // Short cropped cells may lose kana present in neighboring headers.
        if (argc == 4 && [@(argv[3]) isEqualToString:@"ja-JP"]) {
            request.recognitionLanguages = @[@"ja-JP", @"en-US"];
            request.automaticallyDetectsLanguage = NO;
        } else {
            request.automaticallyDetectsLanguage = YES;
        }
        NSURL *url = [NSURL fileURLWithPath:@(argv[1])];
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithURL:url options:@{}];
        if (![handler performRequests:@[request] error:nil]) return 1;
        NSMutableArray *rows = [NSMutableArray array];
        for (VNRecognizedTextObservation *observation in request.results) {
            NSString *text = [observation topCandidates:1].firstObject.string;
            if (!text) continue;
            if (argc < 3) {
                puts(text.UTF8String);
                continue;
            }
            CGRect b = observation.boundingBox;
            NSMutableDictionary *row = [@{
                @"text": text,
                @"x": @(b.origin.x + b.size.width / 2),
                @"y": @(1 - b.origin.y - b.size.height / 2),
                @"bounds": @[@(b.origin.x), @(1 - b.origin.y - b.size.height),
                             @(b.origin.x + b.size.width), @(1 - b.origin.y)]
            } mutableCopy];
            if (request.results.count == 1) {
                NSString *raw = identifierReading(handler, text);
                if (raw) row[@"verbatim"] = raw;
            }
            [rows addObject:row];
        }
        if (argc >= 3) {
            NSData *json = [NSJSONSerialization dataWithJSONObject:rows options:0 error:nil];
            fwrite(json.bytes, 1, json.length, stdout);
        }
    }
    return 0;
}
