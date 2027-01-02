import Foundation

enum ISBN {
    /// 바코드나 손으로 적은 값에서 책 ISBN-13을 얻는다. 책이 아니거나 검증 숫자가 틀리면 `nil`.
    static func normalize(_ raw: String) -> String? {
        let value = raw.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        guard value.allSatisfy({ $0.isASCII && ($0.isNumber || $0 == "X") }) else { return nil }
        switch value.count {
        case 13: return isValid13(value) ? value : nil
        case 10: return from10(value)
        default: return nil
        }
    }

    private static func isValid13(_ value: String) -> Bool {
        guard value.hasPrefix("978") || value.hasPrefix("979"), !value.contains("X") else { return false }
        return checkDigit(value.prefix(12)) == value.last
    }

    private static func from10(_ value: String) -> String? {
        let digits = value.enumerated().map { index, character in
            character == "X" ? (index == 9 ? 10 : nil) : character.wholeNumberValue
        }
        guard !digits.contains(nil) else { return nil }
        let sum = digits.compactMap(\.self).enumerated().reduce(0) { $0 + $1.element * (10 - $1.offset) }
        guard sum % 11 == 0 else { return nil }
        let body = "978" + value.prefix(9)
        return body + String(checkDigit(body[...]))
    }

    private static func checkDigit(_ body: Substring) -> Character {
        let sum = body.enumerated().reduce(0) { $0 + ($1.element.wholeNumberValue ?? 0) * ($1.offset.isMultiple(of: 2) ? 1 : 3) }
        return Character(String((10 - sum % 10) % 10))
    }
}
