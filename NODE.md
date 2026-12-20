# Node.js use

Needs Node >= 22.3 (tested on 22.23.5). No npm dependencies. Run from the web repo root.

    node node/cli.mjs                      # interactive shell, Ctrl-] to quit
    node node/cli.mjs -c 'uname -a'        # one command, exit code is passed through
    node node/cli.mjs --net -c 'curl -sS https://pypi.org/simple/six/'
    flags: --cpus=N  --kernel (kernel log on stderr)

Library (`npm install /path/to/this/folder`):

    import { boot } from 'systemd-wasm';
    const vm = await boot({ net: 'host' });        // or 'none'; allowLocal: true opens host/LAN
    await vm.exec('nohup httpd -f -p 8080 -h /etc >/dev/null 2>&1 &');
    await vm.forward(8080, 8080);                  // 127.0.0.1:8080 -> guest :8080
    await vm.close();

# Browser use

    import { boot } from './lowland.js';  // see example-web.html
    const vm = await boot({ net: 'none' });        // or 'fetch', 'tor'

The page needs the import map shown in example-web.html and must be cross-origin isolated (COOP/COEP headers, or coi-serviceworker.js).
A service worker only covers its own folder and below, so for a page outside this folder copy it next to the page.

# Limits
- exec() keeps shell state. `exit` ends the shell; use `(exit 3)`. After a timeout, boot again.
- net 'host' is not Tor. IPv4 TCP plus DNS lookups only: no ping, no outside UDP, no IPv6.
- It is a user-space NAT, not your host's network interface.


# Global command
    npm install -g .                                   # from the web repo (links the folder)
    npm pack && npm install -g ./systemd-wasm-0.1.0.tgz   # copy; keep the ./ or npm reads it as a GitHub name
    systemd-wasm -c 'uname -a'

# Disks (library)
    const disk = new Uint8Array(await readFile('disk.img'));   // e.g. mke2fs -t ext4 disk.img
    const vm = await boot({ disks: [disk] });                  // appears as /dev/vda
    await vm.exec('mkdir -p /mnt && mount -t ext4 /dev/vda /mnt');
    // writes stay in the array: umount, then save it yourself

# Extensions after boot
    sysext-load NAME FILE_OR_URL [SHA256]              # newc .cpio or .tar, optionally compressed
    sysext-unload NAME;  sysext-list

usr/ and opt/ are merged by systemd-sysext, etc/ by systemd-confext; other top-level directories are skipped. The shipped
extra-*.cpio overlays load this way. The base image is refused. Both layers are writable (tmpfs, lost on reboot), and your
edits stay after an unload. Units are not started and sysusers is not run for you; the command prints what to run.

# File transfer (shared folder, virtio-fs)
    const share = memoryShare();            // Node: from 'systemd-wasm'; browser: from './share.js'
    const vm = await boot({ share });
    await vm.exec('mkdir -p /mnt/host && mount -t virtiofs host /mnt/host');
    share.writeFile('in/a.bin', bytes);     // JS -> guest
    const out = share.readFile('out/b.bin'); // guest -> JS (after the guest command has finished)
Browser demo: example-files.html. Files live in memory and are lost on reload.

## Second network card: eth1 (TCP, UDP, ping)

eth0 stays as it was (Tor in the browser, TCP through Node). eth1 goes through [passt](https://passt.top) if it is
installed (Linux, `apt install passt`), else through the built-in Node NAT (`node/nat.mjs`, no packages or root, IPv4 only).
Choose with `--nic-backend=passt|js` (cli), `--backend=` (serve.mjs) or `hostNet: { backend }`. eth1 is NOT anonymous.
passt can reach your LAN; the Node NAT refuses LAN and loopback addresses unless `allowLocal`.

    node node/cli.mjs --net --host-nic                         # Node
    node node/serve.mjs --tcp=2222:22                          # browser: then open the printed URL (?hostnet=1)

In the library: `boot({ hostNet: { tcp: ['2222:22'], udp: [] } })`. Forwarded ports listen on 127.0.0.1 only.
`allowLocal` / `--allow-local` lets the guest reach the host's loopback at 10.0.2.2 (the library's `allowLocal` for Node,
the serve.mjs flag for the browser). `networkctl` shows eth1 (DHCP, 10.0.2.15). eth0 keeps the default route and DNS, so use
`--interface eth1`, or add a route. `?hostnet=dns` also uses eth1's DNS (lookups then leave Tor).
Ping: passt needs the host sysctl `net.ipv4.ping_group_range` to allow its group and does not answer on the gateway; the Node
NAT runs the host's `ping` command for each echo, so its round-trip times are not meaningful.

SSH into the guest: install dropbear (`sysext-apk ssh dropbear`), add your key to /root/.ssh/authorized_keys, then, because
this dropbear only has inetd mode:

    dropbearkey -t ed25519 -f /etc/dropbear/k
    printf '[Socket]\nListenStream=22\nAccept=yes\n' > /run/systemd/system/sshi.socket
    printf '[Service]\nExecStart=-/usr/sbin/dropbear -i -r /etc/dropbear/k -s\nStandardInput=socket\n' > /run/systemd/system/sshi@.service
    systemctl daemon-reload && systemctl start sshi.socket

## Extra overlays and test fixtures
`boot({ overlays: ['extra-testfixtures.cpio.xz'] })` appends initramfs files that sit next to `lowland.js` (after the built-in overlays). This is what
`systemd-wasm/source/tests/run_tests.py` uses for the `t7` group. There is no `net: 'tor'` in Node; the Tor transport is browser-only.
