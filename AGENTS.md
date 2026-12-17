# wdb-scrcpy

The product must follow scrcpy's interaction model: a CLI launches one independent native SDL/FFmpeg desktop window. Do not substitute a browser, HTML viewer, Electron/WebView wrapper, or local web server for the desktop client. Verify the CLI-to-native-window path on a real target before marking that feature complete. A successful browser video prototype is transport evidence only. Keep an automated entry-point check that prevents browser/server startup from returning as the default client.

Develop only in this directory. The sibling wdb checkout is a reference, never a runtime dependency. Do not reset it until the replacement has passed actual Windows acceptance and the ownership of its changes has been checked.

Use the pinned `robin8yeung/wdb` fork CLI through its documented public commands. Client/server installation guidance must reference this fork and verified artifacts. Do not import wdb internals, add stream kinds to wdb, depend on `wdb screen`, or bypass pairing/certificate verification. Run the desktop agent as the logged-in user, never SYSTEM. Desktop locks and UAC are explicit limitations.

Keep the full scrcpy feature matrix in docs/PARITY.md current. Pending features must fail explicitly, not silently degrade. Distinguish unit, simulated transport, Windows build, and real desktop acceptance. Never describe this project as full parity until the entire matrix has evidence.

Run `npm test` and `npm run check` for protocol or lifecycle changes. Every session owns its forward process, socket, encoder, pressed inputs, timers and temporary deployment directory. Disconnect releases held inputs and terminates the encoder; no automatic input replay.

Commit messages use [feature]/[bug]/[improve]/[other], with nonempty [why], [how], [influence], and [jira] (none allowed). Do not push or publish without explicit authorization.
