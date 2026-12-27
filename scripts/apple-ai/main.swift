import Foundation

// Test tool: one JSON request per line in, one JSON answer per line out. See docs/IOS_APP.md.
setbuf(stdout, nil) // the caller waits for each line
print("{\"status\":\"\(AppleAIEngine.status())\"}")
while let line = readLine() {
    guard let r = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
    let start = Date()
    var out: [String: Any]
    if let path = r["photo"] as? String {
        out = ["text": (try? AppleAIEngine.readText(Data(contentsOf: URL(fileURLWithPath: path)))) ?? ""]
    } else {
        out = await AppleAIEngine.respond(instructions: r["instructions"] as? String ?? "", prompt: r["prompt"] as? String ?? "",
                                          schema: r["schema"] as? [String: Any] ?? [:], maxTokens: r["maxTokens"] as? Int ?? 500)
    }
    out["seconds"] = Date().timeIntervalSince(start)
    print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
