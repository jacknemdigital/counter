# Browser-signed devnet tests

`node e2e/make-test-wallet.js` writes `.playwright-mcp/inject.js` (gitignored). The script registers a minimal
**Wallet Standard** test wallet in the page and signs in Node through `page.exposeFunction`, using the throwaway devnet keys in
`keys/devnet/` (gitignored). Run it with Playwright (`browser_run_code_unsafe` with `filename`, or `page` in a Playwright script)
**before** navigating. Then choose "Counter Test Wallet" in the app. Switch identities with
`localStorage.__testWallet = "a" | "b" | "c" | "dev"` and reload.

This is test tooling only. It never ships in the app, and it must never be used with keys that hold real value.
