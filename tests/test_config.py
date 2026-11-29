"""Tests de configuration : parsing, validation, politique de sécurité."""
import tempfile
import unittest
import json
import os
import stat
from dataclasses import replace
from pathlib import Path

from PasteBerth.runtime.config import (
    ConfigError,
    DEFAULT_MULTIPART_OVERHEAD_BYTES,
    build_default_config,
    check_startup_policy,
    default_config_path,
    default_storage_path,
    is_loopback_address,
    load_config,
    map_reference_path,
    prepare_directories,
    parse_size,
    public_path,
    resolve_config_path,
    resolve_group_zone_ids,
)
from PasteBerth.runtime.platformfs import platform_fs
from PasteBerth.runtime.server import address_family_for
from tests.helpers import write_config


def make_cfg(tmp: Path, **kwargs):
    return load_config(write_config(tmp, **kwargs))


class TestTailles(unittest.TestCase):
    def test_variantes(self):
        self.assertEqual(parse_size(4096), 4096)
        self.assertEqual(parse_size("20MB"), 20 * 1024 * 1024)
        self.assertEqual(parse_size("512KiB"), 512 * 1024)
        self.assertEqual(parse_size("1GB"), 1024**3)

    def test_invalides(self):
        for bad in [
            "", "abc", "12ZB", "-5MB", "0", "1.2.3MB", True, None,
            float("nan"), float("inf"),
        ]:
            with self.assertRaises(ConfigError):
                parse_size(bad)


class TestLoopback(unittest.TestCase):
    def test_adresses(self):
        self.assertTrue(is_loopback_address("127.0.0.1"))
        self.assertTrue(is_loopback_address("127.8.8.8"))
        self.assertTrue(is_loopback_address("::1"))
        self.assertTrue(is_loopback_address("localhost"))
        self.assertFalse(is_loopback_address("0.0.0.0"))
        self.assertFalse(is_loopback_address("::"))
        self.assertFalse(is_loopback_address("192.168.1.10"))

    def test_famille_ipv6_du_serveur(self):
        import socket

        self.assertEqual(address_family_for("::1"), socket.AF_INET6)
        self.assertEqual(address_family_for("127.0.0.1"), socket.AF_INET)


class TestParsing(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def _zones(self, tmp=None, count=2):
        base = Path(tmp or self.tmp)
        return [
            {"id": f"z{i}", "directory": str(base / f"dir{i}")} for i in range(count)
        ]

    def test_valeurs_defaut(self):
        cfg = make_cfg(self.tmp)
        self.assertEqual(cfg.listen_address, "127.0.0.1")
        self.assertEqual(cfg.port, 8765)
        self.assertEqual(cfg.max_upload_bytes, 20 * 1024 * 1024)
        self.assertFalse(cfg.auth.enabled)
        self.assertEqual(cfg.auth.max_sessions, 4096)
        self.assertEqual(cfg.allowed_hosts, ("localhost", "127.0.0.1", "::1"))
        self.assertEqual(cfg.url_prefix, "")
        self.assertTrue(cfg.show_full_path)
        self.assertEqual(set(cfg.zones), {"default", "secondary"})
        self.assertEqual(cfg.groups, ())
        self.assertEqual(cfg.zones["default"].reference_prefix, "@")
        self.assertEqual(cfg.zones["default"].reference_suffix, "")
        self.assertEqual(cfg.zones["default"].reference_list_prefix, "")
        self.assertEqual(cfg.zones["default"].reference_list_suffix, "")
        self.assertEqual(cfg.zones["default"].reference_separator, ",")
        self.assertTrue(cfg.zones["default"].allow_zip_download)
        self.assertTrue(cfg.zones["default"].create_directory)
        self.assertEqual(cfg.zones["default"].min_free_percent, 2.0)

    def test_zone_ids_accept_internal_dots_but_not_dot_segments(self):
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[{
                    "id": "fadeshed.github.io",
                    "directory": str(self.tmp / "fadeshed"),
                }],
            )
        )
        self.assertIn("fadeshed.github.io", cfg.zones)

        for zone_id in (".", "..", ".hidden"):
            with self.subTest(zone_id=zone_id), self.assertRaisesRegex(
                ConfigError, "invalid zone ID"
            ):
                load_config(
                    write_config(
                        self.tmp,
                        zones=[{
                            "id": zone_id,
                            "directory": str(self.tmp / "invalid"),
                        }],
                    )
                )

    def test_show_full_path_est_configurable(self):
        cfg = make_cfg(self.tmp, show_full_path=False)
        self.assertFalse(cfg.show_full_path)

    def test_format_reference_configurable(self):
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[{
                    "id": "quoted",
                    "directory": str(self.tmp / "quoted"),
                    "reference_prefix": "`",
                    "reference_suffix": "`",
                }],
            )
        )
        zone = cfg.zones["quoted"]
        self.assertEqual(zone.reference_prefix, "`")
        self.assertEqual(zone.reference_suffix, "`")

    def test_format_reference_prefix_vide(self):
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[{
                    "id": "plain",
                    "directory": str(self.tmp / "plain"),
                    "reference_prefix": "",
                }],
            )
        )
        self.assertEqual(cfg.zones["plain"].reference_prefix, "")

    def test_reference_path_mapping_is_optional_and_segment_aware(self):
        source = self.tmp / "host" / "data"
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[{
                    "id": "mapped",
                    "directory": str(source / "exchange"),
                    "reference_path_map_from": str(source),
                    "reference_path_map_to": "/opt",
                }],
            )
        )
        zone = cfg.zones["mapped"]
        self.assertEqual(zone.reference_path_map_from, str(source))
        self.assertEqual(zone.reference_path_map_to, "/opt")
        self.assertEqual(
            map_reference_path(
                str(source / "exchange" / "file.txt"),
                zone.reference_path_map_from,
                zone.reference_path_map_to,
            ),
            "/opt/exchange/file.txt",
        )
        self.assertIsNone(
            map_reference_path(
                str(source.parent / "database" / "file.txt"),
                zone.reference_path_map_from,
                zone.reference_path_map_to,
            )
        )
        self.assertIsNone(map_reference_path("/unmapped/file.txt", None, None))

    def test_reference_path_mapping_requires_valid_absolute_prefixes(self):
        valid_source = str(self.tmp / "host")
        invalid_mappings = (
            ({"reference_path_map_from": valid_source}, "must be set together"),
            (
                {"reference_path_map_from": "relative", "reference_path_map_to": "/opt"},
                "must be an absolute host path",
            ),
            (
                {"reference_path_map_from": valid_source, "reference_path_map_to": "opt"},
                "must be an absolute POSIX path",
            ),
            (
                {"reference_path_map_from": valid_source, "reference_path_map_to": "/opt/../root"},
                "without '..'",
            ),
        )
        for mapping, error in invalid_mappings:
            with self.subTest(mapping=mapping), self.assertRaisesRegex(ConfigError, error):
                load_config(
                    write_config(
                        self.tmp,
                        zones=[{
                            "id": "mapped",
                            "directory": str(self.tmp / "mapped"),
                            **mapping,
                        }],
                    )
                )

    def test_format_liste_et_zip_configurables(self):
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[{
                    "id": "custom",
                    "directory": str(self.tmp / "custom"),
                    "reference_list_prefix": "[",
                    "reference_list_suffix": "]",
                    "reference_separator": "; ",
                    "allow_zip_download": False,
                }],
            )
        )
        zone = cfg.zones["custom"]
        self.assertEqual(zone.reference_list_prefix, "[")
        self.assertEqual(zone.reference_list_suffix, "]")
        self.assertEqual(zone.reference_separator, "; ")
        self.assertFalse(zone.allow_zip_download)

    def test_allowed_hosts(self):
        cfg = make_cfg(
            self.tmp,
            allowed_hosts='["pasteberth.example", "[::1]", "2001:0db8::1"]',
        )
        self.assertEqual(cfg.allowed_hosts, ("pasteberth.example", "::1", "2001:db8::1"))

        with self.assertRaises(ConfigError):
            make_cfg(self.tmp, allowed_hosts='["https://pasteberth.example"]')

    def test_allowed_hosts_vide_active_le_wildcard(self):
        cfg = make_cfg(self.tmp, auth_enabled=True, allowed_hosts="[]")
        self.assertEqual(cfg.allowed_hosts, ())

    def test_allowed_hosts_vide_refuse_sans_auth(self):
        with self.assertRaisesRegex(ConfigError, "allowed_hosts"):
            make_cfg(
                self.tmp,
                auth_enabled=False,
                allowed_hosts="[]",
                allow_unauthenticated_local=True,
            )

    def test_url_prefix_valide_et_invalide(self):
        for value in ("/paste", "/tools/paste"):
            with self.subTest(value=value):
                cfg = make_cfg(self.tmp, url_prefix=value)
                self.assertEqual(cfg.url_prefix, value)
        for value in ("/", "/paste/", "paste", "/paste//x", "/paste/../x",
                      "/paste?x=1", "/paste#fragment", "/paste%2Fx"):
            with self.subTest(value=value):
                with self.assertRaises(ConfigError):
                    make_cfg(self.tmp, url_prefix=value)

    def test_public_path_ne_double_pas_le_prefixe(self):
        self.assertEqual(public_path("", "/api/health"), "/api/health")
        self.assertEqual(public_path("/paste", "/"), "/paste/")
        self.assertEqual(public_path("/paste", "/api/health"), "/paste/api/health")
        self.assertEqual(public_path("/paste", "/paste/api/health"), "/paste/api/health")
        with self.assertRaises(ValueError):
            public_path("/paste", "api/health")

    def test_defauts_reels_auth_et_proxy(self):
        path = self.tmp / "minimal.toml"
        path.write_text(
            f'listen_address = "127.0.0.1"\n'
            f'[[zones]]\n'
            f'id = "one"\n'
            f'directory = {json.dumps(str(self.tmp / "one"))}\n',
            encoding="utf-8",
        )
        cfg = load_config(path)
        self.assertTrue(cfg.auth.enabled)
        self.assertEqual(cfg.trusted_proxies, ())

    def test_fichier_passwd_configurable(self):
        password_file = self.tmp / "secrets" / "passwd"
        cfg = make_cfg(
            self.tmp,
            auth_enabled=True,
            password_file=str(password_file),
        )
        self.assertEqual(cfg.auth.password_file, password_file)
        self.assertEqual(cfg.password_file(), password_file)

    def test_fichiers_auth_par_defaut_suivent_la_cible_d_une_config_symlinkee(self):
        external = self.tmp / "external"
        external.mkdir()
        real_config = write_config(
            external,
            auth_enabled=True,
            password="config-link-password",
        )
        scratch_root = Path(__file__).resolve().parents[1] / "work" / "tmp"
        with tempfile.TemporaryDirectory(dir=scratch_root) as raw:
            linked_config = Path(raw) / "config.toml"
            try:
                linked_config.symlink_to(real_config)
            except (OSError, NotImplementedError):
                self.skipTest("symlinks unavailable")
            cfg = load_config(linked_config)
            self.assertEqual(cfg.password_file(), external / "passwd")
            self.assertEqual(cfg.token_file(), external / "tokens.sqlite3")

    def test_max_sessions_configurable_ou_sans_limite(self):
        cfg = make_cfg(self.tmp, max_sessions=12)
        self.assertEqual(cfg.auth.max_sessions, 12)
        large = make_cfg(self.tmp, max_sessions=1_000_001)
        self.assertEqual(large.auth.max_sessions, 1_000_001)
        unlimited = make_cfg(self.tmp, max_sessions="unlimited")
        self.assertIsNone(unlimited.auth.max_sessions)
        for value in (0, -1, True):
            with self.subTest(value=value):
                with self.assertRaises(ConfigError):
                    make_cfg(self.tmp, max_sessions=value)

    def test_budgets_operationnels_configurables(self):
        cfg = make_cfg(
            self.tmp,
            limits={
                "max_filename_length": 17,
                "max_filename_size": "1KiB",
                "max_multipart_body_size": "3MiB",
                "max_archive_size": "4MiB",
                "max_archive_duration_seconds": 12.5,
                "max_login_delay_seconds": 0.5,
                "max_login_concurrent_checks": "unlimited",
                "max_login_tracked_ips": 12,
                "login_forget_after_seconds": "unlimited",
                "max_scrypt_memory_size": "unlimited",
                "request_queue_size": 64,
                "max_active_requests": "unlimited",
                "max_pending_requests": 3,
                "http_header_timeout_seconds": 0.25,
                "http_request_timeout_seconds": "unlimited",
            },
        )
        self.assertEqual(cfg.limits.max_filename_length, 17)
        self.assertEqual(cfg.limits.max_filename_bytes, 1024)
        self.assertEqual(cfg.limits.max_multipart_body_bytes, 3 * 1024**2)
        self.assertEqual(cfg.limits.max_archive_bytes, 4 * 1024**2)
        self.assertEqual(cfg.limits.max_archive_duration_seconds, 12.5)
        self.assertEqual(cfg.limits.max_login_delay_seconds, 0.5)
        self.assertIsNone(cfg.limits.max_login_concurrent_checks)
        self.assertEqual(cfg.limits.max_login_tracked_ips, 12)
        self.assertIsNone(cfg.limits.login_forget_after_seconds)
        self.assertIsNone(cfg.limits.max_scrypt_memory_bytes)
        self.assertEqual(cfg.limits.request_queue_size, 64)
        self.assertIsNone(cfg.limits.max_active_requests)
        self.assertEqual(cfg.limits.max_pending_requests, 3)
        self.assertEqual(cfg.limits.http_header_timeout_seconds, 0.25)
        self.assertIsNone(cfg.limits.http_request_timeout_seconds)

    def test_multipart_body_budget_is_automatic_when_absent_or_zero(self):
        expected = 120 * 1024**2 + DEFAULT_MULTIPART_OVERHEAD_BYTES
        for limits in (
            None,
            {"max_multipart_parts": 32},
            {"max_multipart_body_size": 0},
            {"max_multipart_body_size": "0"},
            {"max_multipart_body_size": "0MiB"},
        ):
            with self.subTest(limits=limits):
                cfg = make_cfg(self.tmp, max_upload_size="120MiB", limits=limits)
                self.assertEqual(cfg.limits.max_multipart_body_bytes, 0)
                self.assertEqual(cfg.effective_multipart_body_bytes, expected)
                self.assertEqual(
                    replace(cfg, max_upload_bytes=10).effective_multipart_body_bytes,
                    10 + DEFAULT_MULTIPART_OVERHEAD_BYTES,
                )

    def test_multipart_body_budget_explicit_and_unlimited(self):
        explicit = make_cfg(
            self.tmp,
            max_upload_size="120MiB",
            limits={"max_multipart_body_size": "24MiB"},
        )
        self.assertEqual(explicit.effective_multipart_body_bytes, 24 * 1024**2)
        unlimited_request = make_cfg(
            self.tmp,
            max_upload_size="120MiB",
            limits={"max_multipart_body_size": "unlimited"},
        )
        self.assertIsNone(unlimited_request.effective_multipart_body_bytes)
        unlimited_file = make_cfg(self.tmp, max_upload_size="unlimited")
        self.assertEqual(unlimited_file.limits.max_multipart_body_bytes, 0)
        self.assertIsNone(unlimited_file.effective_multipart_body_bytes)
        default = build_default_config()
        self.assertEqual(default.effective_multipart_body_bytes, 24 * 1024**2)
        for invalid in (-1, True, "0GiBs", "invalid"):
            with self.subTest(value=invalid), self.assertRaises(ConfigError):
                make_cfg(self.tmp, limits={"max_multipart_body_size": invalid})

    def test_archive_handle_budgets(self):
        defaults = make_cfg(self.tmp)
        self.assertEqual(defaults.limits.max_archive_files, 64)
        self.assertEqual(defaults.limits.max_active_archives, 4)
        for key in ("max_archive_files", "max_active_archives"):
            with self.subTest(key=key):
                configured = make_cfg(self.tmp, limits={key: 8})
                self.assertEqual(getattr(configured.limits, key), 8)
                unlimited = make_cfg(self.tmp, limits={key: "unlimited"})
                self.assertIsNone(getattr(unlimited.limits, key))
                for invalid in (0, -1, True, 1.5, "eight"):
                    with self.subTest(value=invalid), self.assertRaises(ConfigError):
                        make_cfg(self.tmp, limits={key: invalid})

    def test_file_attente_ne_peut_pas_etre_sans_limite(self):
        with self.assertRaisesRegex(ConfigError, "request_queue_size"):
            make_cfg(self.tmp, limits={"request_queue_size": "unlimited"})

    def test_fichier_passwd_doit_etre_absolu(self):
        with self.assertRaisesRegex(ConfigError, "password_file"):
            make_cfg(self.tmp, password_file="secrets/passwd")

    def test_fichier_passwd_nul_refuse(self):
        with self.assertRaisesRegex(ConfigError, "NUL"):
            make_cfg(self.tmp, password_file=str(self.tmp / "passwd\x00bad"))

    def test_chemin_config_nul_retourne_une_erreur(self):
        with self.assertRaises(ConfigError):
            load_config(Path(str(self.tmp / "config.toml") + "\x00bad"))

    def test_zones_chargees(self):
        zones = [
            {"id": "default", "label": "Default", "retain": 7, "confirm_retention": False, "color": "#304237",
             "directory": str(self.tmp / "p")},
            {"id": "secondary", "directory": str(self.tmp / "l")},
        ]
        cfg = make_cfg(self.tmp, zones=zones)
        self.assertEqual(set(cfg.zones), {"default", "secondary"})
        self.assertEqual(cfg.zones["default"].retain, 7)
        self.assertFalse(cfg.zones["default"].confirm_retention)
        self.assertEqual(cfg.zones["default"].color, "#304237")
        self.assertEqual(cfg.zones["secondary"].label, "secondary")
        self.assertTrue(cfg.zones["secondary"].confirm_retention)

    def test_confirmation_retention_des_collections(self):
        cfg = make_cfg(
            self.tmp,
            zones=[],
            extra=(
                "\n[[zone_collection]]\n"
                "id = \"@projects\"\n"
                f"base_directory = {json.dumps(str(self.tmp))}\n"
                "pattern = \".*\"\n"
                "confirm_retention = false\n"
            ),
        )
        self.assertFalse(cfg.zone_collections[0].confirm_retention)

    def test_groupe_systeme_des_fichiers_charge(self):
        cfg = make_cfg(
            self.tmp,
            zones=[
                {
                    "id": "default",
                    "directory": str(self.tmp / "p"),
                    "file_group": "pasteberth",
                },
            ],
        )
        self.assertEqual(cfg.zones["default"].file_group, "pasteberth")

    def test_groupes_charges_et_valides(self):
        cfg = make_cfg(
            self.tmp,
            groups=[
                {"name": "All", "pattern": [".*"]},
                {"name": "Ops", "pattern": ["^default$", "^api-.*"]},
            ],
        )
        self.assertEqual([group.name for group in cfg.groups], ["All", "Ops"])
        self.assertEqual(cfg.groups[0].selection, "pattern")
        self.assertEqual(cfg.groups[1].pattern, ("^default$", "^api-.*"))
        self.assertEqual(cfg.groups[1].layout, "area")
        self.assertFalse(cfg.groups[0].hide_empty)
        self.assertTrue(cfg.groups[0].show_count)

    def test_selections_all_pattern_other_et_layout(self):
        zones = [
            {"id": "lightwebpres-api", "directory": str(self.tmp / "lwp")},
            {"id": "api", "directory": str(self.tmp / "api")},
            {"id": "misc", "directory": str(self.tmp / "misc")},
        ]
        cfg = make_cfg(
            self.tmp,
            zones=zones,
            groups=[
                {"name": "All", "selection": "all", "pattern": ["^ignored-.*$"], "layout": "tab"},
                {"name": "LWP", "selection": "pattern", "pattern": ["^lightwebpres.*$"]},
                {"name": "Other", "selection": "other"},
            ],
        )
        self.assertEqual(cfg.groups[0].layout, "tab")
        self.assertTrue(cfg.groups[0].pattern_defined)
        memberships = resolve_group_zone_ids(cfg.groups, cfg.zones)
        self.assertEqual(memberships["All"], tuple(cfg.zones))
        self.assertEqual(memberships["LWP"], ("lightwebpres-api",))
        self.assertEqual(memberships["Other"], ("api", "misc"))

    def test_selection_et_layout_invalides(self):
        with self.assertRaisesRegex(ConfigError, "selection"):
            make_cfg(self.tmp, groups=[{"name": "Bad", "selection": "never"}])
        with self.assertRaisesRegex(ConfigError, "layout"):
            make_cfg(self.tmp, groups=[{"name": "Bad", "pattern": [".*"], "layout": "stack"}])
        with self.assertRaisesRegex(ConfigError, "pattern"):
            make_cfg(self.tmp, groups=[{"name": "Bad", "selection": "pattern"}])
        with self.assertRaisesRegex(ConfigError, "invalid regular expression"):
            make_cfg(self.tmp, groups=[{"name": "Bad", "pattern": ["["]}])

    def test_groupes_refusent_les_noms_dupliques_et_patterns_vides(self):
        with self.assertRaisesRegex(ConfigError, "duplicate group name"):
            make_cfg(
                self.tmp,
                groups=[
                    {"name": "Ops", "pattern": ["default"]},
                    {"name": "Ops", "pattern": ["secondary"]},
                ],
            )
        with self.assertRaisesRegex(ConfigError, "cannot be empty"):
            make_cfg(self.tmp, groups=[{"name": "Empty", "pattern": []}])

    def test_cle_inconnue_avertissement(self):
        cfg = load_config(
            write_config(self.tmp, extra='mauvaise_cle = "valeur"\n')
        )
        self.assertTrue(any("mauvaise_cle" in w for w in cfg.warnings))

    def test_faute_groupes_suggere_la_cle_anglaise(self):
        path = write_config(self.tmp)
        path.write_text(
            path.read_text().replace("\n[auth]\n", "\ngroupes = []\n\n[auth]\n", 1),
            encoding="utf-8",
        )
        cfg = load_config(path)
        self.assertTrue(any("groupes" in w and "groups" in w for w in cfg.warnings))

    def test_auth_hash_dans_config_averti_et_ignore(self):
        path = write_config(self.tmp, auth_enabled=True)
        text = path.read_text()
        # Injecte password_hash dans la section [auth] (juste avant [[zones]]).
        path.write_text(
            text.replace(
                "\n[[zones]]",
                '\npassword_hash = "scrypt$16384$8$1$c2FsdA==$aGFzaA=="\n\n[[zones]]',
                1,
            )
        )
        cfg = load_config(path)
        self.assertTrue(any("password_hash" in w for w in cfg.warnings))

    def test_erreurs_zone(self):
        cases = [
            {"id": "Mauvais", "directory": "/tmp/x"},          # id invalide
            {"id": "ok", "directory": "relatif/path"},         # chemin relatif
            {"id": "ok2", "directory": "/tmp/x", "color": "red"},
            {"id": "ok5", "directory": "/tmp/x", "color": "#777777"},
            {"id": "ok3", "directory": "/tmp/x", "retain": 0},
            {"id": "ok4", "directory": "/tmp/x", "type": "ssh"},
        ]
        for zone in cases:
            with self.subTest(zone=zone):
                with self.assertRaises(ConfigError):
                    make_cfg(self.tmp, zones=[zone, self._zones()[0]])

    def test_id_duplique(self):
        z = {"id": "dup", "directory": str(self.tmp / "a")}
        with self.assertRaises(ConfigError) as ctx:
            make_cfg(self.tmp, zones=[z, dict(z)])
        self.assertIn("duplicate zone ID", str(ctx.exception))

    def test_port_invalide(self):
        with self.assertRaises(ConfigError):
            make_cfg(self.tmp, port=99999)

    def test_upload_grand_est_controle_par_la_configuration(self):
        cfg = make_cfg(self.tmp, max_upload_size="50GiB")
        self.assertEqual(cfg.max_upload_bytes, 50 * 1024**3)
        unlimited = make_cfg(self.tmp, max_upload_size="unlimited")
        self.assertIsNone(unlimited.max_upload_bytes)

    def test_budget_pixels_est_controle_par_la_configuration(self):
        cfg = make_cfg(self.tmp, max_image_pixels=500_000_001)
        self.assertEqual(cfg.max_image_pixels, 500_000_001)
        unlimited = make_cfg(self.tmp, max_image_pixels="unlimited")
        self.assertIsNone(unlimited.max_image_pixels)

    def test_seuil_espace_invalide(self):
        with self.assertRaises(ConfigError):
            make_cfg(
                self.tmp,
                zones=[{"id": "x", "directory": str(self.tmp / "x"),
                        "min_free_percent": 100}],
            )


class TestPolitiqueSecurite(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def test_refus_non_loopback_sans_auth(self):
        with self.assertRaises(ConfigError) as ctx:
            make_cfg(self.tmp, listen_address="0.0.0.0", auth_enabled=False)
        self.assertIn("refusing to start", str(ctx.exception))

    def test_accepte_loopback_sans_auth(self):
        cfg = make_cfg(self.tmp, listen_address="127.0.0.1", auth_enabled=False)
        check_startup_policy(cfg)

    def test_refuse_loopback_sans_optin(self):
        with self.assertRaises(ConfigError):
            make_cfg(
                self.tmp,
                auth_enabled=False,
                allow_unauthenticated_local=None,
            )

    def test_accepte_remote_avec_auth(self):
        cfg = make_cfg(
            self.tmp,
            listen_address="0.0.0.0",
            auth_enabled=True,
            allow_insecure_http_remote=True,
        )
        check_startup_policy(cfg)

    def test_refuse_remote_http_sans_optin(self):
        with self.assertRaisesRegex(ConfigError, "HTTP"):
            make_cfg(self.tmp, listen_address="0.0.0.0", auth_enabled=True)

    def test_accepte_remote_avec_tls(self):
        cfg = make_cfg(
            self.tmp,
            listen_address="0.0.0.0",
            auth_enabled=True,
            tls_enabled=True,
            tls_certificate=str(self.tmp / "pasteberth-cert.pem"),
            tls_private_key=str(self.tmp / "pasteberth-key.pem"),
        )
        self.assertTrue(cfg.tls.enabled)
        check_startup_policy(cfg)

    def test_tls_active_exige_certificat_et_cle(self):
        with self.assertRaisesRegex(ConfigError, "certificate"):
            make_cfg(self.tmp, tls_enabled=True)

    def test_override_explicite(self):
        cfg = make_cfg(
            self.tmp,
            listen_address="0.0.0.0",
            auth_enabled=False,
            allow_unauthenticated_remote=True,
            allow_insecure_http_remote=True,
        )
        check_startup_policy(cfg)


class TestChemins(unittest.TestCase):
    def test_xdg_par_defaut(self):
        self.assertIn("pasteberth", str(default_config_path()))
        self.assertIn(".config", str(default_config_path()))

    def test_resolution_priorite_env(self):
        import os

        old = os.environ.get("PASTEBERTH_CONFIG")
        try:
            configured = str(Path.cwd() / "autre.toml")
            explicit = str(Path.cwd() / "explicit.toml")
            os.environ["PASTEBERTH_CONFIG"] = configured
            self.assertEqual(str(resolve_config_path()), configured)
            self.assertEqual(str(resolve_config_path(explicit)), explicit)
        finally:
            if old is None:
                del os.environ["PASTEBERTH_CONFIG"]
            else:
                os.environ["PASTEBERTH_CONFIG"] = old

    def test_configuration_integree_du_depot(self):
        cfg = build_default_config()
        self.assertTrue(cfg.using_default_config)
        self.assertFalse(cfg.auth.enabled)
        self.assertTrue(cfg.allow_unauthenticated_local)
        self.assertEqual(cfg.allowed_hosts, ("localhost", "127.0.0.1", "::1"))
        self.assertEqual(cfg.url_prefix, "")
        self.assertEqual(set(cfg.zones), {"default"})
        self.assertEqual(cfg.zones["default"].directory, default_storage_path())


class TestRepertoires(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def test_zones_meme_repertoire_refusees(self):
        shared = self.tmp / "shared"
        cfg = load_config(
            write_config(
                self.tmp,
                zones=[
                    {"id": "a", "directory": str(shared)},
                    {"id": "b", "directory": str(shared)},
                ],
            )
        )
        with self.assertRaises(ConfigError):
            prepare_directories(cfg)

    def test_zone_dans_le_bundle_refusee(self):
        bundle_runtime = Path(__file__).resolve().parent.parent / "PasteBerth" / "runtime"
        with self.assertRaisesRegex(ConfigError, "outside the PasteBerth deployment"):
            load_config(
                write_config(
                    self.tmp,
                    zones=[{"id": "x", "directory": str(bundle_runtime)}],
                )
            )

    def test_repertoire_permissions_non_privees_avertissent(self):
        target = self.tmp / "open"
        target.mkdir(mode=0o755)
        os.chmod(target, 0o755)
        before_audit = (
            platform_fs().audit_permissions(target, directory=True)
            if platform_fs().backend_name == "windows"
            else None
        )
        cfg = load_config(
            write_config(self.tmp, zones=[{"id": "x", "directory": str(target)}])
        )
        prepare_directories(cfg)
        if platform_fs().backend_name == "windows":
            self.assertEqual(before_audit, platform_fs().audit_permissions(target, directory=True))
        else:
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o755)

    def test_repertoire_permissions_ecriture_non_privees_avertissent(self):
        target = self.tmp / "group-writable"
        target.mkdir(mode=0o775)
        os.chmod(target, 0o775)
        before_audit = (
            platform_fs().audit_permissions(target, directory=True)
            if platform_fs().backend_name == "windows"
            else None
        )
        cfg = load_config(
            write_config(self.tmp, zones=[{"id": "x", "directory": str(target)}])
        )
        prepare_directories(cfg)
        if platform_fs().backend_name == "windows":
            self.assertEqual(before_audit, platform_fs().audit_permissions(target, directory=True))
        else:
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o775)

    def test_lien_symbolique_parent_est_suivi(self):
        target = self.tmp / "outside"
        target.mkdir(mode=0o700)
        link = self.tmp / "link"
        link.symlink_to(target, target_is_directory=True)
        cfg = load_config(
            write_config(self.tmp, zones=[{"id": "x", "directory": str(link / "images")}])
        )
        prepare_directories(cfg)
        self.assertTrue((target / "images").is_dir())

    def test_chemin_nul_retourne_une_erreur_de_configuration(self):
        cfg = make_cfg(self.tmp)
        zone = replace(cfg.zones["default"], directory=Path(str(self.tmp / "bad") + "\x00zone"))
        cfg = replace(cfg, zones={"default": zone})
        with self.assertRaises(ConfigError):
            prepare_directories(cfg)


if __name__ == "__main__":
    unittest.main()
