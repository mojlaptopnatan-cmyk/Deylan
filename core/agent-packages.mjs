// Pinned official packages; no npm or Node installation is needed. Native agents
// are single executables; the Gemini CLI is a JavaScript bundle that runs on
// Deylan's own runtime (Electron as Node).
export const AGENT_PACKAGES = {
  "openai:win32:x64": {
    "version": "0.160.1",
    "url": "https://registry.npmjs.org/@openai/codex/-/codex-0.160.1-win32-x64.tgz",
    "integrity": "sha512-yyqykHtHNhm0ZViofGozz9a4ffUyXDsiyRu9Q2hPNg/cu4uzSsovNr5kDmzBXPFWAilmlZuNkwpw1W7uae2nlg==",
    "member": "package/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
  },
  "openai:linux:x64": {
    "version": "0.160.1",
    "url": "https://registry.npmjs.org/@openai/codex/-/codex-0.160.1-linux-x64.tgz",
    "integrity": "sha512-sIDhqV+bsZKKVaVFVY5iB+pAzyOz2XRm3H1KXCsSJwGj5p98qnrT0Fweo1Hfe7WnyTp8mfBNdbVzUeO+mHYugA==",
    "member": "package/vendor/x86_64-unknown-linux-musl/bin/codex"
  },
  "anthropic:win32:x64": {
    "version": "2.1.292",
    "url": "https://registry.npmjs.org/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.292.tgz",
    "integrity": "sha512-CXrrjj7Czs9o2YossKkN3z/K+/1GmIjjt3H8muHBDzxw/WM/J9I4kz6jBI4wLwt5miVMkXwwhrwT0hhyNPYAIw==",
    "member": "package/claude.exe"
  },
  "gemini:any": {
    "version": "0.63.0",
    "url": "https://registry.npmjs.org/@google/gemini-cli/-/gemini-cli-0.63.0.tgz",
    "integrity": "sha512-mmhqMmAdsoplCzrLQQC4yJBqr4uSKXghnrLspgUU6N9drmsaq7pi7oF09skRYzEq2dYK6eMT4UpFQP6rG2o/ew==",
    "tree": "package/bundle/",
    "entry": "gemini.js",
    "exclude": ["docs/", "examples/"],
    "runtime": "node"
  },
  "anthropic:linux:x64": {
    "version": "2.1.292",
    "url": "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/-/claude-code-linux-x64-2.1.292.tgz",
    "integrity": "sha512-DNQrJZomQAX23jkJXnfYtIyJdSf5CBnexXwO2hABCs7oiZpa3IbPWIo7K6SPk5tzRIERzbwpfK3tmija1C7+kQ==",
    "member": "package/claude"
  }
};
