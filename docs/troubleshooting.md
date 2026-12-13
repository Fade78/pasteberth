# Troubleshooting

[Documentation map](../GUIDE.md).

Use the same configuration and account as the failing process. Start with
`pasteberth --version`, the service command and logs, and
`pasteberth audit --config /absolute/path/config.toml` while the service is
stopped if you need to validate port binding. An audit does not repair files.

### `ModuleNotFoundError: No module named 'PasteBerth'`

This means an old or manually configured launcher is invoking the private
module with `python3 -m PasteBerth.runtime`. The v2 deployment must be started
through the executable inside the deployment directory, which loads its
runtime directly from that directory:

```sh
/home/atelier/PasteBerth/pasteberth --help
```

If `pasteberth` resolves to `~/.local/bin/pasteberth`, replace that symlink or
copy with the current `PasteBerth/pasteberth` executable. Do not run the module
directly from inside the `PasteBerth/` directory; `PYTHONPATH` would then need
to point to its parent. For systemd, `ExecStart` must end in
`/PasteBerth/pasteberth`, not `/usr/bin/python3 -m PasteBerth.runtime`.

### `pasteberth` starts without authentication

Check which configuration was discovered. No configuration means minimal
loopback mode. Use an explicit path consistently:

```sh
pasteberth audit --config /absolute/path/config.toml
pasteberth passwd --config /absolute/path/config.toml
pasteberth serve --config /absolute/path/config.toml
```

### The server refuses to start with authentication enabled

The selected `[auth]` configuration requires a readable valid scrypt hash.
Run `pasteberth passwd` against the same config and then `pasteberth audit`.

### `audit` returns status 1

The deployment is usable but has warnings. Review broad directory permissions,
wildcard host checks, proxy trust, listener policy, and TLS settings before
exposing it.

### A file is not visible in the history

Pasteberth only lists coherent data/sidecar pairs owned by Pasteberth. Check
that the file is regular, its sidecar is valid and readable, and no transaction
marker is active. Foreign files and malformed sidecars are deliberately left
alone.

For a file created by `register` in a shared POSIX zone, check both the writer
and the daemon process. A successful `register` only proves that the registering
account could read the data and write the sidecar; it does not prove that the daemon can
read them. Check the daemon's group list and its log:

```sh
systemctl --user show pasteberth --property=MainPID --value
grep '^Groups:' /proc/$(systemctl --user show pasteberth --property=MainPID --value)/status
journalctl --user -u pasteberth -n 50 --no-pager
```

The daemon must have the group that owns the shared files. After changing group
membership, restart the user session or user manager before restarting
Pasteberth. `sidecar unreadable` indicates an open or permission failure; a
valid `sha256` field is accepted, and older sidecars without that field remain
valid.

### A request returns `423 zone_busy`

Another operation is holding a conflicting zone lock. Wait for the
`Retry-After` delay, refresh the history, and retry. Do not remove the lock
file manually.

The overview can still return `200` with `busy: true`, `count: null`, and
an empty history for that zone. **Since `2.1.22`:** this is `items: []` with
`schema=items`, or `images: []` in the default legacy schema. It means history
is unavailable, not that files were deleted. Generic per-zone listing returns
`423` while a conflicting lock remains held; legacy listing can wait.

**Since `2.1.22`:** ZIP holds shared filesystem locks only during
acquisition, then streams retained handles without zone locks. It returns `423`
if an exclusive writer prevents nonblocking acquisition, not because another
ZIP is streaming. Generic content GET/HEAD also requests nonblocking acquisition;
legacy `/previews` remains blocking and can wait for that writer. Shared history
reads can coexist with download acquisition.

### A conditional download returns `400` or `412`

**Since `2.1.22`:** send the exact quoted `etag` from the item listing as
`If-Match`. A malformed condition returns `400 invalid_request`; weak tags are
valid grammar but cannot satisfy strong comparison. An unmet condition returns
`412 precondition_failed` without file bytes, commonly because another managed
publication replaced the listed version. Refresh the listing and decide whether
the new content is wanted; do not silently remove the condition and publish it
as the old version. Legacy null identity cannot pin the listed version.

Verify completed length and digest before publishing a local output. In the
[external-consumer example](recipes/external-consumer.md), exit 3 means the
output was already published but stdout reporting failed. It is not evidence
that publication failed or that the old output was restored.

### A ZIP returns `413` or `503`, or a download stops

**Since `2.1.22`:** `max_archive_files` defaults to 64 selected files; exceeding it
returns `413 too_large` before source opens. The existing source-byte limit is
256 MiB, separate from ZIP output size and batch body/name budgets. Reduce the
selection or ask the operator to review the relevant limit.

`max_active_archives` defaults to four ZIP acquisitions/transfers per process,
across all zones. Full capacity returns `503 server_busy` with `Retry-After: 1`,
distinct from writer-lock `423`. Wait before retrying; an active ZIP no longer
locks the zone for the duration of the transfer.

The request deadline still covers initial acquisition. While preview or ZIP
output is emitted, the request timeout measures inactivity, not total elapsed
download time. ZIP also has a 300-second default streaming-phase deadline.
Timeout, disconnect, or a source read failure closes the response and releases
handles and archive slots as the handler unwinds; a blocked filesystem call can
delay this cleanup. A failure after headers does not append a JSON error to the
file. Treat partial downloads as incomplete, and check logs and proxy timeouts.
See [HTTP downloads](reference/api.md#downloads).

### A filename replacement is refused

The name may be occupied by a foreign file, or the managed pair may require
replacement authorization. In the Web UI, the destination zone's `Confirm`
preference controls the prompt for managed replacements. CLI uploads and
copy/move require `--replace`; HTTP named uploads use `preserve_name=1` and
`replace=1`, while transfer requests use `replace_filenames`. Bearer tokens also
need `allow_replace` on the target grant. Foreign or incoherent files remain
protected in every mode.

### systemd cannot see a zone or temporary source

Check `WorkingDirectory`, `ExecStart`, and every configured absolute path. With
`PrivateTmp=true`, a service-private `/tmp` is different from the host's `/tmp`.
Check the unit's `ReadWritePaths` if hardening is enabled.

### The browser cannot use a returned path

That is expected. The reference is for the harness on the Pasteberth server
machine. Use the browser's download action when a workstation needs a copy.

### `drop FILE` is rejected or the daemon is unreachable

`drop` always needs the daemon. Use `drop ZONE_DIRECTORY FILE...` on a shared
filesystem or `drop --zone ID FILE...` when addressing a zone by ID. A lone
`drop FILE` does not mean registration; use `register FILE` only when you want
to create or refresh a local sidecar without changing the data bytes.

Check the actual `--server` URL, including any `/paste` mount prefix. Without
a discovered config, `drop` tries `http://127.0.0.1:8765`, not a remote service.
Staging locally does not remove the need to contact the daemon. A remote client
should normally use `--zone ID` rather than its workstation's directory path.

### TLS certificate verification fails

Check the certificate chain, expiration, and SAN against the exact hostname or
IP in the URL. For direct loopback HTTPS, a certificate for a public DNS name
does not automatically validate `127.0.0.1`. Prefer a trusted matching
certificate. `--insecure` is an explicit exception for a separately trusted
self-signed endpoint; it disables verification, not authentication, and should
not become an unconditional flag in scripts or MCP launchers.

### A proxy deployment returns `403` or the UI cannot load

`forbidden_host` means the request Host is invalid or not on an explicit
allowlist. `forbidden_origin` means the supplied browser origin does not match
the effective scheme and Host. Preserve `Host[:port]`, overwrite forwarded
headers, and trust only the actual proxy peer. Set `url_prefix` explicitly and
forward it unchanged; `/paste` belongs in routes, not in the Origin header.

Check the browser's failing URL: login, assets, API, and previews all need the
same prefix. Follow the [Caddy/nginx examples](deployment.md#caddy). Those
examples deliberately block direct-drop resolve and both `images/regularize`
and `items/regularize` at the public proxy; use ordinary uploads or remote
`drop --zone ID` instead. Blocking only the old regularize path leaves the new
alias exposed to the same loopback-peer exception.

### A collection zone does not appear or disappears

Run `audit` using the daemon's configuration and inspect discovery diagnostics.
Verify the base directory exists, the resolved relative path full-matches the
rule, its depth is within `max_depth`, its ID is valid and unique, and the
candidate has no subdirectories. Check daemon read/traversal permission and
write permission for actual operations. Overlapping collection settings must
agree. A group pattern selects IDs, not labels, and is not a discovery rule.

New candidates appear after a background scan observes them and a subsequent
visible-browser poll reads the completed registry; a hidden tab refreshes on
becoming visible. **Since `2.1.22`:** not every
overview starts a scan. Zone and group overviews share a cooldown of
`max(10 seconds, last full refresh duration)` from completion, including
startup, foreground, and failed refresh attempts. The duration includes
registry installation. The next eligible poll can start one background job;
polls during a refresh do not start another. A removed, inaccessible, or newly
nonmatching directory leaves the active registry when a later refresh publishes
its removal, without deleting its contents. Generic `/items` listings and
downloads neither trigger discovery nor wait for a scan, even for an unknown
ID; a new zone returns `404` until
published. Do not use repeated download requests to force discovery. See the
[collection contract](zone-collection-contract.md).

### Discovery or overview is slow

Measure before changing collection rules. `pasteberth audit` reports discovery
duration, but not the service's registry-installation or overview storage cost.
**Since `2.1.22`:** debug logs separate scan and installation timings and include
per-rule timing, matches, and newly cached paths. Filesystem observations are
shared across rules only within that pass; later scans read the filesystem
again. Narrow bases and appropriate `max_depth` values can reduce traversal;
the optimization does not change regex semantics.

**Since `2.1.22`:** mutations, directory resolution, and legacy `/images` history reads
bypass the background cooldown or wait for the in-flight refresh, with one
refresh or join per service action.
This avoids duplicate scans within an action, not waits on slow filesystem
calls. Generic `/items` listing uses published membership without discovery but
still reads the selected zone's history. Downloads use that registry without
any discovery wait or trigger, but still enumerate directory names, read
journals, and acquire selected
metadata and handles under shared filesystem locks. Zone-overview history and
free-space checks also remain synchronous and can block independently of
discovery. Neither the 10-second browser poll nor
the cooldown is a response deadline. A hard 100 ms scan timeout cannot be
enforced by checking elapsed time around blocking filesystem calls. A bounded
wait would require separate worker scheduling and a policy for incomplete
scans, not just a timer in the traversal loop. See
[discovery performance](discovery-performance.md) for the strategy comparison
and limitations.

### Registration succeeds but retention or server policy was not applied

This is expected. `register` checks its CLI-selected configuration, updates
only the sidecar, and never contacts the daemon or applies its per-zone
retention/free-space policy. It can register a file outside any configured
zone. Use [server-backed drop](reference/cli.md#filesystem-drop) when the
daemon must validate and publish the deposit.
**Since `2.1.39`:** `register` warns if the locally configured zone has reached its
retention target, or if the check cannot be made. This warning does not apply
retention and cannot confirm the daemon's live configuration.

### An upload returns `413`, `507`, or `503`

`413 too_large` can come from content, multipart framing, other request budgets,
or the proxy. **Since `2.1.32`:** an omitted or zero `max_multipart_body_size`
follows `max_upload_size` automatically; an explicitly configured multipart or
proxy limit remains independent. Version 2.1.31 instead uses a 24 MiB default
when omitted. `507 storage_low` indicates the zone filesystem's free-space
reserve would be crossed; retention is not a promise to make space before
accepting any upload.

**Since `2.1.32`:** the Web UI checks known file and multipart limits before
sending and shows the multipart request budget in the zone's upload details.
A proxy may enforce a smaller limit that Pasteberth cannot see. Some browser
or proxy connection failures do not expose an HTTP response; check both the
network and proxy body limits instead of assuming that either is the cause.

`503 retention_error` can occur after the item was published. Refresh history
and inspect logs before retrying or replacing it. `503 server_busy` means
request admission is full; honor `Retry-After`. For transfers or batch
operations, inspect per-file results: the batch is not all-or-nothing.

### Clipboard copy fails or HTML looks different

Browser clipboard APIs depend on permissions and secure-context support.
A successful deposit does not prove that automatic clipboard copying
succeeded; use the returned reference or visible copy action and inspect the
browser's feedback. Multi-format clipboard behavior can differ by receiving
application.

HTML preview is sanitized text, not rendered stored HTML. `Copy Text` sanitizes
the HTML flavor, but storage and downloads retain original bytes. The explicit
red `Copy raw HTML` button bypasses that sanitized-copy behavior; only use it
for trusted content and a trusted destination. A broken image preview can also
mean that a structurally valid image is not fully decodable by the browser.
