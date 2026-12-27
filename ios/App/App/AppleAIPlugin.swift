import Foundation
import Capacitor

/// The page's way to Apple's on-device model: window.Capacitor.Plugins.AppleAI (src/lib/appleAi.js).
@objc(AppleAIPlugin)
public class AppleAIPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppleAIPlugin"
    public let jsName = "AppleAI"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "respond", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readText", returnType: CAPPluginReturnPromise)
    ]

    @objc func availability(_ call: CAPPluginCall) {
        call.resolve(["status": AppleAIEngine.status()])
    }

    @objc func respond(_ call: CAPPluginCall) {
        guard let instructions = call.getString("instructions"), let prompt = call.getString("prompt"), let schema = call.getObject("schema") else {
            call.reject("instructions, prompt and schema are required")
            return
        }
        let maxTokens = call.getInt("maxTokens") ?? 500
        Task { call.resolve(await AppleAIEngine.respond(instructions: instructions, prompt: prompt, schema: schema, maxTokens: maxTokens)) }
    }

    /// `data`: one photo, base64.
    @objc func readText(_ call: CAPPluginCall) {
        guard let data = call.getString("data").flatMap({ Data(base64Encoded: $0) }) else {
            call.reject("data is required")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            do { call.resolve(["text": try AppleAIEngine.readText(data)]) } catch { call.resolve(["error": "failed"]) }
        }
    }
}
