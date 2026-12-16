# Changelog

This file records user-visible changes to Pasteberth.

## [Unreleased]

## [2.1.40] - 2026-12-16

### Interface

- show a note icon on index items that have a comment;
- preserve the content index scroll position when selecting items, including in
  tab layouts.

## [2.1.39] - 2026-12-13

### Retention Cleanup

- add server-backed `prune --zone ID` and `prune --all`, with `--dry-run`, and
  a confirmation-protected Prune button in each zone.

### Local Registration

- warn when a registered file leaves its locally configured zone at or above
  its retention target, or when the zone's retention cannot be checked.

## [2.1.38] - 2026-12-13

### Tab Group Selection

- remember the open zones separately for each group during the browser-tab
  session, including page reloads, while filtering zones no longer in the group.

## [2.1.37] - 2026-12-13

### Zone Search

- search zone names with `S` or the Search zones button, prioritizing the
  current group and supporting `*` wildcards and bounded typo tolerance.

## [2.1.36] - 2026-12-13

### Marks and Selection

- prevent refreshes captured during a mark batch from restoring stale marks;
- keep the active item within the remaining selection after deselection;
- style mark controls consistently and identify unconfirmed mark updates;
- support local `mark` and `unmark` paths without contacting the daemon, while
  retaining authenticated server mode for `--zone`.

## [2.1.35] - 2026-12-13

### Marks and Content Index

- mark or unmark managed items from the Web UI or the `mark` and `unmark`
  commands; marks are shared, persist in sidecars, and do not protect items
  from retention;
- list marked items across accessible zones and unmark a selection;
- place the content index above the item controls and keep its height fixed;
- avoid restoring a stale comment after a deferred refresh.

## [2.1.34] - 2026-12-13

### Interface Refresh

- refresh the `NEW` badge in the tab-zone list as new files arrive and when they
  are selected, without rebuilding the whole interface;

## [2.1.33] - 2026-12-12

### Interface Refresh

- update only zones whose data changed, and defer updates while menus or form
  controls are in use so polling does not interrupt the current interaction.

## [2.1.32] - 2026-11-29

### Upload Limits

- derive the multipart request budget from `max_upload_size` plus 4 MiB when
  `max_multipart_body_size` is absent or zero; explicit sizes remain authoritative;
- show the request budget and reject known oversized browser uploads before
  sending, including form overhead;
- warn about restrictive explicit multipart budgets and unlimited automatic
  requests, and document the automatic setting in generated configurations.

## [2.1.31] - 2026-10-29

### Zone Identifiers

- accept periods inside zone and collection IDs, including IDs generated from
  project directories such as `fadeshed.github.io`;
- allow dots in the presentation site's configuration generator while escaping
  literal dots in generated collection patterns.

## [2.1.30] - 2026-10-17

### Container References

- optionally map a zone's host path prefix to a container path; the Web UI copies
  the mapped reference while the API retains the canonical host reference.

### Image Preview Sizing

- let wide-screen previews use the available viewport width instead of a fixed
  1100-pixel dialog cap.

## [2.1.29] - 2026-10-10

### Managed Transfers

- replace same-named managed targets during Web `copy` and `move` after
  confirmation, or silently when the destination's `Confirm` preference is off;
- add explicit `--replace` to CLI `copy` and `move`, while protecting foreign
  and incoherent target files.

### Image Preview Sizing

- use the image preview dialog's available height while preserving the image
  aspect ratio and limiting upscaling to four times native dimensions.

## [2.1.28] - 2026-09-26

### Browser-Native Image Previews

- preview browser-renderable GIF, BMP, ICO, AVIF, and SVG files alongside
  PNG, JPEG, and WebP;
- validate the new image containers structurally and keep stored documents
  and arbitrary binaries as downloads.

## [2.1.27] - 2026-09-25

### Retention Confirmation

- configure the default cleanup confirmation per static or discovered zone;
- toggle confirmation per zone and override it for the active group from the
  Web UI without prompting repeatedly for full zones.

## [2.1.26] - 2026-09-15

### Registration Visibility

- warn after filesystem registration when the data file or sidecar lacks group
  or other read permission, without changing permissions on the existing file;

### Tab Layout Reflow

- keep open zones in independent masonry columns while preserving DOM order,
  sidebar scrolling, focus, and unsaved comment drafts during responsive reflow.
- preserve an unsaved comment draft when a duplicate upload reuses the existing
  item, while discarding it after replacement or deletion.

## [2.1.25] - 2026-09-13

### Compact Zone Layout

- cap the zone thumbnail index and scroll it internally, while preventing the
  grid from stretching shorter zones to the height of their neighbors;
- version the browser stylesheet URL so layout changes cannot remain hidden by
  a stale cached asset;

## [2.1.24] - 2026-09-11

### Frontend Asset Cache Busting

- version the browser application's JavaScript URL so a new release cannot
  reuse a stale cached asset with an incompatible runtime;

## [2.1.23] - 2026-09-11

### Token Registry Permissions

- allow token-registry parent directories to be readable by others while
  rejecting parents writable by other users or groups; the registry file
  remains private;

## [2.1.22] - 2026-09-11

### Scoped Bearer Tokens

- add a persistent SQLite bearer-token registry with hashed secrets, rotation,
  revocation, expiration, suspensions, and zone, group, path, and global grants;
- enforce `L`, `R`, and `W` permissions across the HTTP API while keeping token
  lifecycle operations restricted to authenticated administrators;
- add bearer-token support to the CLI, MCP client, configuration, and HTTP
  client, including strict credential precedence and write-only response
  redaction;
- protect the token registry file and every ancestor directory against unsafe
  permissions, symlinks, and non-regular paths.

### Generic Items And Content Identity

- add canonical `/api/zones/{id}/items` routes for listing, upload, comments,
  deletion, batch deletion, archive, and regularization, plus GET/HEAD
  `/api/zones/{id}/items/{filename}/content`; generic responses use `content_url`
  and `unknown_item` without `preview_url`;
- keep legacy routes on shared handlers and support them throughout 2.x;
  removal will be no earlier than 3.0 and announced in advance, with no date set;
  default `/api/zones` and `/api/transfers` to legacy responses, with explicit
  `schema=images` or generic `schema=items` and no duplicate history arrays;
- migrate the bundled Web UI and HTTP upload/regularization client to the
  generic contract; accept either `file` or `image` on both upload routes,
  rejecting ambiguous or repeated payload fields without changing image validation;
- expose stored lowercase SHA-256 and the exact quoted `"sha256-HEX"` ETag, or
  null for legacy unknown identity; legacy payloads add these and `content_url`
  while keeping `preview_url`. Comments do not change payload identity,
  A-to-B-to-A restores A's ETag, and `changed_at` remains null;
- evaluate strong `If-Match` tags/lists, combined repeated headers, and an
  existence wildcard against the same acquired item used for GET/HEAD headers
  and bytes on both content routes; malformed conditions return 400 and unmet
  conditions return 412 before file streaming, releasing the acquired handle;
- use published membership and nonblocking locks for generic listing and
  content acquisition; preserve fresh legacy listing and blocking legacy
  previews. Listing still reads selected-zone history, and filesystem I/O can block;
- name Python entities `StoredItem` and `UnknownItemError`, retaining old aliases
  for 2.x consumers without sidecar, journal, or zone migration;
- add a standalone authenticated external-consumer example and recipe with
  length/digest verification before local replacement, explicit legacy unknown
  identity, and a distinct exit 3 when publication succeeds but stdout reporting
  fails; no post-publication rollback is implied;
- update public Caddy/nginx blocking examples for both `items/regularize` and
  `images/regularize`, preserving the direct-drop loopback trust boundary.

Identity is stored metadata for cooperating managed bytes, not a read-time hash
or protection against arbitrary external in-place writers. No whole-zone
snapshot, SFTP deployment, or server-side build is added.

### Dates And Discovery

- show the stored `created_at` date and time for selected items older than 24
  elapsed hours, using the browser's local timezone and unchanged `en` locale;
  tooltips and multiple-selection rows already show full dates, transfers keep
  `created_at`, and no arrival timestamp is added;
- reuse full-path resolution, stat, directory/error, and leaf-check observations
  across collection rules within one scan only, while preserving per-rule
  identity tracking and regex semantics;
- throttle background discovery after completion by the greater of 10 seconds
  or the last full refresh duration, including registry installation, startup,
  foreground, and failed attempts; the next eligible overview poll can launch
  one job, while mutations, directory resolution, and legacy history reads
  bypass cooldown or join a running refresh without rescanning within that action;
- add per-rule scan and registry-installation debug timings; overview history
  and free-space reads remain synchronous, with no hard response deadline.

### Downloads And Archive Budgets

- use the published registry for preview/download GET and HEAD and ZIP requests,
  without starting discovery or waiting for a scan; new zones return `404` until
  published, and membership changes take effect through later registry publication;
- capture selected metadata and payload handles under shared stable/directory
  filesystem locks, bypassing the Python zone lock so shared history reads can
  coexist; preserve transaction visibility through names enumeration and journal
  reads without reading unrelated payloads or ordinary sidecars;
- release zone locks before headers, compression, or body output, reading at most
  64 KiB up to each captured size; managed replacement/deletion can proceed while
  open versions stream, without new per-file lock files or a sidecar migration;
- route preview HEAD through the same acquisition and representation headers as
  GET without a response body; preview acquisition still defaults to blocking on
  a writer, while HTTP ZIP acquisition is nonblocking and can return `423 zone_busy`;
- add `[limits].max_archive_files = 64` and `max_active_archives = 4`, accepting
  positive integers or `"unlimited"`; a full per-process archive slot pool returns
  `503 server_busy` with `Retry-After: 1`, distinct from writer contention;
- retain the 256 MiB source-byte and 300-second ZIP streaming defaults, release
  handles and slots on completion or failure, timeout, and disconnect, and apply
  the preview request timeout as inactivity during emission while retaining the
  initial acquisition deadline.

Acquisition still enumerates names and reads journals, and filesystem calls can
block. These changes promise neither O(1) reads nor a hard 100 ms response, do
not protect against arbitrary external in-place writes, and add no thread pool
or native Windows support guarantee. Existing cooperating CLI writers remain
compatible. These changes are included in the `2.1.22` release.

## [2.1.21] - 2026-09-09

### Documentation And Examples

- reorganize documentation around everyday use, multiple projects, tool
  integration, provisioning, deployment, and operations, while preserving the
  original guide anchors;
- add recipes for personal staging, document exchange, registration, script and
  agent output, current results, selections, and optional free-form zone workflows;
- verify and clarify registration policy, retention ordering, partial transfers,
  busy overviews, password rotation, HTML copying, and deployment trust boundaries;
- integrate the English/French presentation site with the current runtime
  frontend, a memory-only demo, a checked TOML generator, and explicitly labelled
  historical screenshots;
- add reproducible site checks, documentation example/link tests, and an
  allowlisted static-site export procedure;
- disambiguate zone selectors in browser transfer tests, including Firefox.

This release changes documentation, examples, site tooling, and tests, not the
server's application behavior or supported-platform guarantees.

## [2.1.20] - 2026-09-08

### Compatibility And Correctness

- use the plain HTTP loopback URL when `drop` has no configuration or explicit
  server URL;
- complete modern MCP result metadata and report unsupported protocol versions
  with the specified error data;
- apply configured POSIX groups to direct-drop staging files;
- resolve CLI zone-management commands through the service's live registry.

## [2.1.19] - 2026-09-08

### Internal Transfers

- copy or move one or more managed data/sidecar pairs between configured zones;
- expose the same operations as the filesystem CLI's `copy` and `move` commands;
- expose accessible Web UI buttons and internal drag-and-drop, while preserving
  the existing external file-drop upload path;
- reject target conflicts before a batch starts and report explicit per-file
  transfer outcomes;
- keep Web UI zone polls responsive while dynamic collection discovery runs in a
  background thread, report discovery duration from `audit`, and support
  first-directory labels for collection zones.

## [2.1.18] - 2026-09-07

### Zone Collections

- replace the former dynamic-zone vocabulary with repeatable
  `[[zone_collection]]` tables carrying `@`-prefixed IDs;
- let `pattern` groups select either zone IDs or collection IDs and expand the
  latter to their current zones;
- remove implicit groups generated by collection rules;
- reject overlapping collections with incompatible zone behavior instead of
  silently choosing one rule's settings.

### Browser Selection Actions

- normalize the widths of the buttons shown for a multiple-item selection;
- keep the action column's existing footprint instead of adding horizontal space.

## [2.1.17] - 2026-09-07

### Release Verification

- fail closed when Git checkout status cannot be determined;
- validate deployment content against tagged Git blobs, file modes, and
  destination bundle tampering;
- reject symlinked and non-regular deployment entries;
- exercise copy feedback after the originating card is temporarily absent.

## [2.1.16] - 2026-09-07

### Copy And Deployment Checks

- preserve copy-attempt invalidation for keyboard and preview actions even when
  their originating card is temporarily absent;
- distinguish bundle integrity from unrelated checkout changes in deployment
  manifests;
- cover delayed clipboard rejection through the visible, keyboard, and preview
  copy paths.

## [2.1.15] - 2026-09-07

### Release Integrity

- reject deployment manifests from modified or untracked source bundles;
- keep keyboard and preview link-copy actions on the same attempt-tracking path;
- clear stale copy feedback while a newer clipboard attempt is pending.

## [2.1.14] - 2026-09-07

### Release Corrections

- distinguish failed manual link copies from failed automatic copies;
- ignore stale asynchronous copy results after a newer copy attempt;
- require matching runtime, packaging, and Git tag versions when writing the
  deployment manifest.

## [2.1.13] - 2026-09-07

### Browser Feedback and Testing

- keep automatic link-copy feedback beside the uploaded item instead of at the
  bottom of the page;
- highlight the local `Copy link` action briefly when automatic copying fails;
- run the browser suite in Chromium and Firefox and include a native file-picker
  smoke test;
- document `creation_method` as descriptive client metadata, not a security
  assertion.

## [2.1.12] - 2026-09-07

### Clipboard and Drop

- accept arbitrary clipboard files, including ZIP archives and checksum files;
- accept filesystem drops exposed through `DataTransfer.items` when the browser
  does not populate `DataTransfer.files`;
- report an explicit error when a drop contains no file.

### Sidecar Provenance

- record the creation method as `web_mouse_drop`, `web_paste`,
  `filesystem_drop`, or `filesystem_register`;
- record whether a named managed file was replaced with the boolean `replaced`;
- keep `duplicate` separate from `replaced` for anonymous content deduplication.

## [2.1.11] - 2026-09-06

### Clipboard Feedback

- do not report that an automatically copied reference succeeded when the
  browser rejects the asynchronous Clipboard API call after a file drop;
- keep the manual `Copy link` action available with its user-gesture fallback.

## [2.1.10] - 2026-09-06

### Autozone Discovery

- document that visible browser polling refreshes autozone discovery, so a new
  matching project directory appears without a daemon restart or configuration
  edit;
- assign deterministic, distinct default colors to generated zones within an autozone
  group while preserving an explicit rule-level `color` override.

### Shared POSIX Documentation

- document the group-membership requirement for every process that reads or
  writes a shared POSIX zone, including `systemd --user` daemons.

## [2.1.9] - 2026-09-06

### Shared Zone Locks

- make operation locks group-shareable in POSIX `setgid` zones so users such as
  `atelier` can register files in a zone already used by the daemon;
- keep private-zone locks owner-only while preserving regular-file and symlink
  safety checks.

## [2.1.8] - 2026-09-06

### MCP Adapter

- add an optional standard-library MCP stdio command with a vocabulary-preserving
  `drop` tool for local paths and in-memory content;
- route MCP drops through the existing authenticated HTTP upload path instead of
  creating a second storage or service boundary.

### UI and Autozone Corrections

- keep hover-only movement from changing the active paste target and ignore
  repeated `Ctrl-V`/`Command-V` key events while the key is held;
- display text file extensions such as `HTML` and `MD` in content tiles;
- assign omitted autozone colors deterministically from the resolved path and
  generated group name while preserving explicit colors.

### Deployment Launcher

- load the private runtime directly from the deployment directory so a
  cross-user symbolic link does not require listing the deployment owner's
  home directory.

### Cross-User Filesystem Drop

- resolve target directories in the daemon's static zones and autozones so a
  client without a configuration can drop through the loopback daemon;
- canonicalize configured and supplied paths through symbolic links and use
  `https://127.0.0.1:8765` as the no-configuration drop default.
- keep `drop` server-backed and add `register FILE` for the explicit local
  sidecar operation; registration creates or refreshes metadata through the
  filesystem permissions without rewriting or moving the existing regular file.

### Upload Deduplication

- prevent repeated anonymous uploads of identical content from creating extra
  items or consuming zone retention;
- persist each new item's SHA-256 content digest in its JSON sidecar while
  keeping older sidecar schemas readable.
- show the effective per-zone upload limit from the count control without
  exposing raw filesystem capacity.

### Resource and Platform Hardening

- keep Windows directory-handle operations bound to the original directory
  after a zone rename, and add a native Windows command launcher;
- bound multipart request framing independently from extracted upload content;
- bound the total uncompressed size and duration of streamed ZIP downloads;
- reject Windows-reserved, alternate-stream, and ambiguous trailing-dot/space
  names for new files while preserving existing managed pairs;
- use exclusive listener binding on Windows and add opt-in native platform CI
  jobs.

### Web UI and API Read Model

- prevent a hidden TAB sidebar from leaving a non-visible paste target active;
- include the zone history in the same `/api/zones` snapshot used for counts,
  avoiding a duplicate browser refresh scan;
- keep ordinary service uploads from reaching the explicit storage-registration
  path.

## [2.1.7] - 2026-09-05

### Web UI Session Restoration

- persist open TAB-layout zones across browser reloads and service restarts;
- migrate existing sessions from the persisted active zone when open-zone state
  is not yet available.

## [2.1.6] - 2026-09-05

### TLS Diagnostics

- explain in `drop --help` that direct staging still calls the daemon URL;
- point out the explicit `--insecure` option for trusted self-signed HTTPS
  certificates without weakening TLS verification by default;
- make certificate-verification errors tell the operator how to retry.

## [2.1.5] - 2026-09-05

### CLI Help

- explain both `drop` invocation forms, with and without `--zone`;
- show copyable local, loopback, and remote examples in `drop --help`;
- document direct staging, HTTP fallback, foreign-file protection, and
  non-interactive authentication in the built-in help.

## [2.1.4] - 2026-09-05

### Direct Drop Regularization

- let a local agent stage a drop directly in a writable configured zone when it
  uses a loopback daemon, then have the daemon create the managed data/sidecar
  pair without a password prompt;
- keep HTTP authentication as the fallback when direct filesystem staging is
  unavailable;
- preserve foreign-file protection while adding the local regularization path.

## [2.1.3] - 2026-09-05

### Sidecar Storage and Server Drop

- keep static and dynamically discovered zones on the managed data/sidecar
  contract, with legacy directory settings normalized at configuration load;
- add filesystem group ownership support for files created by Pasteberth and
  report unreadable or unusable group settings during audit;
- upload CLI `drop` sources through the Pasteberth HTTP API, including remote
  zone selection, authentication, and TLS verification controls;
- remove the obsolete sidecar-free directory storage, incoming publication, and
  blocked-zone API/UI paths.

## [2.1.2] - 2026-09-05

### Web UI Synchronization

- prevent the 10-second background poll from cancelling a refresh that is still
  reading directory-backed zones;
- allow slow initial refreshes to finish so newly discovered zones and their
  existing files reach the browser.

## [2.1.1] - 2026-09-04

### Storage and Web UI Corrections

- publish incoming directory files without exceeding the configured `max_items`
  limit;
- keep direct filesystem copies and progressive incoming copies consistent with
  the directory storage contract;
- preserve the dialog invoker focus when a background refresh rebuilds the UI.

## [2.1.0] - 2026-09-04

### Dynamic Zones and Directory Storage

- discover existing repository directories through repeatable `[[autozone]]`
  rules without editing configuration or creating candidates;
- expose discovered zones through the service, HTTP API, CLI, groups, and Web UI;
- treat regular root files as managed directory-zone items with optional comment
  annotations, non-destructive `max_items` limits, and `incoming/` publication;
- report changed timestamps, blocked zones, capacity reasons, and `storage_limit`
  HTTP 507 errors.

## [2.0.1] - 2026-09-03

### Uploads and Retention

- warn and ask for confirmation before an upload would evict retained items;
- report retained filenames removed by a successful upload through the
  `retention_deleted` API field;
- keep retention enforcement authoritative on the server under the zone lock.

### Mobile Web UI

- make zone and action controls comfortable for touch input;
- keep the per-zone multiple-file picker usable on compact screens.

## [2.0.0] - 2026-09-02

### Deployment Layout

- make `PasteBerth/` the code-only deployment directory;
- expose `PasteBerth/pasteberth` as the sole executable entry point;
- resolve the deployment from an external symbolic link and support an explicit
  `PASTEBERTH_HOME` for a separately copied executable;
- move configuration and default storage to external XDG locations;
- remove the repository-root `bin/pasteberth` and compatibility `run.sh` paths.
- move upload, parser, image, authentication, and HTTP resource budgets into
  configuration, with explicit `"unlimited"` support where applicable;
- accept external symbolic-link paths after validating their resolved targets;
- add `pasteberth completion` for Bash.

This release changes the private Python module path to `PasteBerth.runtime`.
The public `pasteberth` command, HTTP API, zone data format, and existing
absolute zone paths remain unchanged.

## [1.8.1] - 2026-09-01

### Web UI and API

- allow line breaks in comments;
- keep the comment editor open for `Enter` and save with `Ctrl`+`Enter` (or
  `Command`+`Enter`).

## [1.8.0] - 2026-09-01

### Web UI and API

- add editable Unicode comments to managed items through the Web UI and the
  comment endpoint;
- add `show_full_path`, enabled by default for compatibility, to hide absolute
  filesystem references in the Web UI without changing API references;
- reject duplicate JSON object keys in comment requests instead of accepting
  ambiguous input.

### English Interface

- translate user-visible CLI, audit, configuration, HTTP, storage, filesystem,
  and browser messages to English;
- align operator documentation, generated configuration text, regression
  assertions, and platform error messages with the English interface.

## [1.7.0] - 2026-09-01

### CLI

- rename the filesystem subcommands to concise `drop`, `rename`, and `delete`
  names; the previous spellings are no longer accepted;
- update the command help, Bash completion, documentation, and regression
  coverage for the renamed interface.

## [1.6.5] - 2026-09-01

### Web UI and Synchronization

- poll visible browser tabs every 10 seconds for files published by `drop` or
  another client;
- mark newly discovered items and zones with a local `NEW` badge until the
  item is selected, without adding a backend push channel;
- add frontend contract and end-to-end coverage for the synchronization flow.

## [1.6.4] - 2026-09-01

### Bug Fixes and Compatibility

- avoid invoking Linux `renameat2(RENAME_NOREPLACE)` on shared filesystems
  exposed as 9p, DrvFS, virtiofs, or FUSE, using the guarded no-replace
  fallback instead;
- retry the guarded fallback when the underlying filesystem reports that
  `renameat2` is unavailable;
- add regression coverage for shared mounts and unsupported syscall errors.

## [1.6.3] - 2026-09-01

### Bug Fixes and Reliability

- allow bounded multipart framing and auxiliary fields around an upload while
  continuing to enforce `max_upload_size` on the extracted content;
- report an occupied listen port as a clean startup error instead of masking
  `EADDRINUSE` with an initialization `AttributeError`;
- add regression coverage for exact-limit uploads and occupied-port startup.

## [1.6.2] - 2026-09-01

### Documentation and CLI

- aligned the operator guide, README, configuration example, and Bash
  completion reference with the current CLI and platform support matrix;
- clarified the `serve --log-level` help text and documented CLI exit codes;
- documented the HTTP method and preview-capacity error responses.

## [1.6.1] - 2026-09-01

### Security and reliability

- bounded live authenticated sessions to 4096 by default, with configurable
  FIFO eviction;
- separated pending HTTP connections from active requests and hardened request
  timeout, logging, TLS configuration, and reverse-proxy path handling;
- bound storage operations to stable directory identities and reserved internal
  filename namespaces during recovery;
- sanitized HTML clipboard copies by default while retaining an explicit raw
  HTML action and preserving the stored source unchanged.

### Compatibility

- repository wrappers now use Python safe-path mode and do not inherit an
  ambient `PYTHONPATH`;
- mounted deployments can use a configured `url_prefix` without changing the
  browser's Origin semantics.

## [1.6.0] - 2026-08-31

### Added

- a semantic `platformfs` boundary with the existing Linux behavior preserved;
- a native Win32 filesystem backend for safe handles, identities, locking,
  transactions, recovery, and capability reporting;
- cross-platform configuration, audit, CLI, storage, and concurrency coverage.

### Security and compatibility

- the v1.5 sidecar and transaction-marker compatibility contract remains in
  place;
- foreign files, ownership checks, no-replace operations, and crash recovery
  remain guarded by platform capabilities;
- Windows behavior is covered under Wine, but native Windows/NTFS and macOS
  validation are not complete, so those platforms are not official targets yet.

## [1.5.0] - 2026-08-30

### Added

- project zones and group layouts for shared browser workspaces;
- image, text, and binary content handling with exact filesystem references;
- sequential multiple-file upload and multiple selection in the Web UI;
- copied reference lists, streamed ZIP downloads, and group deletion;
- `drop`, `rename`, and `delete` operations;
- configurable reference prefixes, suffixes, separators, and ZIP availability;
- a unified bidirectional clipboard-and-zones logo in the Web UI and
  documentation;
- password authentication, sessions, CSRF protection, proxy handling, and TLS
  termination options;
- transactional local storage with ownership sidecars, retention, crash
  reconciliation, and inter-process zone locking;
- Bash completion for the operator CLI;
- operator documentation and deployment examples.

### Security and compatibility

- foreign files and incoherent sidecars remain protected from managed
  replacement, rename, and deletion;
- generated configuration and password storage use private-file safeguards;
- image validation is bounded and structural, with upload and pixel limits;
- existing valid sidecars and transaction markers remain part of the v1
  compatibility contract.

The next major platform goal is native Windows and macOS support without
weakening these storage and security guarantees.
