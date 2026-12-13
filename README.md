# systemd-wasm web
Static site, relative paths only (works under a GitHub Pages project path; coi-serviceworker.js supplies isolation).

    index.html -> terminal.html      web terminal
    lowland.js, example-web.html     browser library
    node/, package.json              Node CLI and library (NODE.md)
    ?with=testfixtures               load the test units and users
    sysext-load NAME FILE_OR_URL     add an extension after boot, including extra-*.cpio (NODE.md)

Users: terminals are root; `su - user` is in wheel. doas = OpenDoas 6.8.2, sudo = doas-sudo-shim v0.2.0 (no -E).
