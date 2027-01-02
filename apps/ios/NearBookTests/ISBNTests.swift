import Testing
@testable import NearBook

struct ISBNTests {
    @Test(arguments: [
        ("9791161571195", "9791161571195"), ("979-11-6157-119-5", "9791161571195"),
        ("8936434128", "9788936434120"), ("0-8044-2957-X", "9780804429573"),
    ])
    func accepts(_ raw: String, _ expected: String) {
        #expect(ISBN.normalize(raw) == expected)
    }

    @Test(arguments: [
        "", "9791161571196", "8801234567893", "979116157119", "X791161571195", "X234567890", "97911615711950", "９７９１１６１５７１１９５",
    ])
    func rejects(_ raw: String) {
        #expect(ISBN.normalize(raw) == nil)
    }
}
