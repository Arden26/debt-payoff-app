import Foundation
import ImageIO
import Vision
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Apple's built-in model (the Foundation Models framework) and text reading (Vision), both on the
/// device. Nothing here uses the network. Prompts and answer shapes come from the page
/// (src/utils/appleAi.js), so they improve without a new build. scripts/apple-ai runs this same
/// file on a Mac to test them. No Capacitor in here for that reason.
enum AppleAIEngine {
    /// ready | notEnabled (Apple Intelligence is off) | notReady (still downloading) | deviceNotEligible
    /// | languageUnsupported | os (older than iOS 26) | unknown
    static func status() -> String {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            let model = SystemLanguageModel.default
            switch model.availability {
            case .available:
                return model.supportsLocale(Locale(identifier: "en_US")) ? "ready" : "languageUnsupported"
            case .unavailable(.appleIntelligenceNotEnabled): return "notEnabled"
            case .unavailable(.modelNotReady): return "notReady"
            case .unavailable(.deviceNotEligible): return "deviceNotEligible"
            case .unavailable: return "unknown"
            }
        }
        #endif
        return "os"
    }

    /// One answer in the shape of `schema`, as JSON text: { "json": … } or { "error": reason }.
    static func respond(instructions: String, prompt: String, schema: [String: Any], maxTokens: Int) async -> [String: String] {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            guard SystemLanguageModel.default.isAvailable else { return ["error": "unavailable"] }
            do {
                var count = 0
                let shape = try GenerationSchema(root: dynamic(schema, count: &count), dependencies: [])
                // A new session each time: nothing is remembered between questions.
                let session = LanguageModelSession(instructions: instructions)
                let out = try await session.respond(
                    to: prompt, schema: shape, includeSchemaInPrompt: true,
                    options: GenerationOptions(sampling: .greedy, maximumResponseTokens: maxTokens))
                return ["json": out.content.jsonString]
            } catch let error as LanguageModelSession.GenerationError {
                switch error {
                case .exceededContextWindowSize: return ["error": "context"]
                case .guardrailViolation, .refusal: return ["error": "refused"]
                case .assetsUnavailable: return ["error": "unavailable"]
                case .rateLimited, .concurrentRequests: return ["error": "busy"]
                case .unsupportedLanguageOrLocale: return ["error": "language"]
                default: return ["error": "failed", "detail": String(describing: error)]
                }
            } catch {
                return ["error": "failed", "detail": String(describing: error)]
            }
        }
        #endif
        return ["error": "unavailable"]
    }

    /// The printed words in a photo, top to bottom, words on the same line joined.
    static func readText(_ data: Data) throws -> String {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return "" }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false // it "corrects" shop names and amounts
        try VNImageRequestHandler(cgImage: image).perform([request])
        // Boxes measure from the bottom left. A price sits far right of its item, so put pieces at
        // about the same height on one line.
        let pieces = (request.results ?? []).compactMap { r in r.topCandidates(1).first.map { (text: $0.string, box: r.boundingBox) } }
            .sorted { $0.box.midY > $1.box.midY }
        var lines: [[(text: String, box: CGRect)]] = []
        for piece in pieces {
            if let first = lines.last?.first, abs(first.box.midY - piece.box.midY) < min(first.box.height, piece.box.height) * 0.6 {
                lines[lines.count - 1].append(piece)
            } else {
                lines.append([piece])
            }
        }
        return lines.map { $0.sorted { $0.box.minX < $1.box.minX }.map(\.text).joined(separator: "  ") }.joined(separator: "\n")
    }

    #if canImport(FoundationModels)
    /// The few parts of JSON Schema the page uses: object (in `order`), array, string (with enum), number, integer, boolean.
    @available(iOS 26.0, macOS 26.0, *)
    private static func dynamic(_ s: [String: Any], count: inout Int) -> DynamicGenerationSchema {
        count += 1
        switch s["type"] as? String {
        case "object":
            let name = "Part\(count)"
            let properties = s["properties"] as? [String: [String: Any]] ?? [:]
            let required = Set(s["required"] as? [String] ?? [])
            var out: [DynamicGenerationSchema.Property] = []
            for key in s["order"] as? [String] ?? properties.keys.sorted() {
                guard let p = properties[key] else { continue }
                out.append(.init(name: key, description: p["description"] as? String, schema: dynamic(p, count: &count), isOptional: !required.contains(key)))
            }
            return DynamicGenerationSchema(name: name, properties: out)
        case "array":
            return DynamicGenerationSchema(arrayOf: dynamic(s["items"] as? [String: Any] ?? [:], count: &count),
                                           minimumElements: s["minItems"] as? Int, maximumElements: s["maxItems"] as? Int)
        case "number": return DynamicGenerationSchema(type: Double.self)
        case "integer": return DynamicGenerationSchema(type: Int.self)
        case "boolean": return DynamicGenerationSchema(type: Bool.self)
        default:
            if let choices = s["enum"] as? [String], !choices.isEmpty { return DynamicGenerationSchema(name: "Choice\(count)", anyOf: choices) }
            return DynamicGenerationSchema(type: String.self)
        }
    }
    #endif
}
