"""Static metadata extraction per package format.

Every external tool runs as a fixed-argument subprocess (no shell, no
interpolation of package content into the command line) under a per-call
timeout from the claim-time policy snapshot. Extraction failure that leaves
basic validation intact is a METADATA_FAILED (manual fill-in allowed); a
malformed package or a limit violation is BASIC_FAILED (blocks publication).
"""

from __future__ import annotations

import struct
import subprocess
import threading
from dataclasses import dataclass, field
from typing import Callable

from .bounded_archive import (
    BasicValidationError,
    validate_deb_ar,
    validate_archive,
    validate_pe_structure,
)

Runner = Callable[..., subprocess.CompletedProcess]


@dataclass
class InspectionVerdict:
    outcome: str  # SUCCEEDED | BASIC_FAILED | METADATA_FAILED
    error_code: str | None = None
    raw_version_fields: dict[str, str] | None = None
    parser_name: str | None = None
    parser_version: str | None = None


@dataclass
class ParseContext:
    path: str
    subprocess_timeout_seconds: int
    max_extracted_bytes: int
    max_extracted_entries: int
    runner: Runner = field(default_factory=lambda: subprocess.run)


def _run(context: ParseContext, argv: list[str]) -> str:
    try:
        if context.runner is subprocess.run:
            process = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            output = bytearray()
            exceeded = threading.Event()
            def drain():
                while True:
                    chunk = process.stdout.read(4096)
                    if not chunk:
                        break
                    if len(output) + len(chunk) > min(context.max_extracted_bytes, 1024 * 1024):
                        exceeded.set()
                        process.kill()
                        break
                    output.extend(chunk)
            reader = threading.Thread(target=drain, daemon=True)
            reader.start()
            try:
                process.wait(timeout=context.subprocess_timeout_seconds)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
                raise
            finally:
                reader.join(timeout=2)
                process.stdout.close()
            if exceeded.is_set():
                raise BasicValidationError("validation.metadataTooLarge")
            completed = subprocess.CompletedProcess(argv, process.returncode,
                                                    output.decode("utf-8", errors="replace"), "")
        else:
            completed = context.runner(
                argv, capture_output=True, text=True, timeout=context.subprocess_timeout_seconds)
    except subprocess.TimeoutExpired as ex:
        raise BasicValidationError("validation.subprocessTimeout") from ex
    if completed.returncode != 0:
        raise _ToolError(completed.stderr.strip()[:200] or completed.stdout.strip()[:200])
    output = completed.stdout
    if len(output) > context.max_extracted_bytes:
        raise BasicValidationError("validation.metadataTooLarge")
    return output


class _ToolError(Exception):
    pass


def _parse_key_blocks(output: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in output.splitlines():
        if ":" not in line:
            continue
        key, _, value = line.partition(":")
        key = key.strip()
        if key:
            fields[key] = value.strip()
    return fields


def _require(fields: dict[str, str], *names: str) -> dict[str, str]:
    extracted = {name: fields[name] for name in names if fields.get(name)}
    if not extracted:
        raise _ToolError("no required fields present")
    return extracted


def _validate_with_tool(context: ParseContext, magic: bytes, argv: list[str]) -> None:
    with open(context.path, "rb") as package:
        if package.read(len(magic)) != magic:
            raise BasicValidationError("validation.formatMismatch")
    try:
        _run(context, argv)
    except _ToolError as ex:
        raise BasicValidationError("validation.invalidContainer") from ex


def inspect_msi(context: ParseContext) -> InspectionVerdict:
    _validate_with_tool(context, bytes.fromhex("d0cf11e0a1b11ae1"),
                        ["msiinfo", "tables", context.path])
    output = _run(context, ["msiinfo", "export", context.path, "Property"])
    fields = dict(line.split("\t", 1) for line in output.splitlines()[3:] if "\t" in line)
    return InspectionVerdict(
        outcome="SUCCEEDED",
        raw_version_fields=_require(fields, "ProductVersion", "ProductName", "Manufacturer"),
        parser_name="msiinfo",
        parser_version=_tool_version(context, "msiinfo"),
    )


def inspect_deb(context: ParseContext) -> InspectionVerdict:
    validate_deb_ar(
        context.path,
        max_members=context.max_extracted_entries,
        max_total_bytes=context.max_extracted_bytes)
    try:
        _run(context, ["dpkg-deb", "--contents", context.path])
    except _ToolError as ex:
        raise BasicValidationError("validation.invalidContainer") from ex
    output = _run(context, ["dpkg-deb", "-f", context.path])
    fields = _parse_key_blocks(output)
    return InspectionVerdict(
        outcome="SUCCEEDED",
        raw_version_fields=_require(fields, "Package", "Version", "Architecture"),
        parser_name="dpkg-deb",
        parser_version=_tool_version(context, "dpkg-deb"),
    )


def inspect_rpm(context: ParseContext) -> InspectionVerdict:
    _validate_with_tool(context, bytes.fromhex("edabeedb"),
                        ["rpm", "--checksig", "--nosignature", context.path])
    query_format = "%{NAME}\\n%{VERSION}\\n%{RELEASE}\\n%{ARCH}\\n%{EPOCH}\\n"
    output = _run(context, ["rpm", "-qp", "--qf", query_format, context.path])
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    if len(lines) < 4 or lines[0] in ("(none)", "(not set)"):
        raise _ToolError("rpm query returned no package identity")
    fields = {"Name": lines[0], "Version": lines[1], "Release": lines[2], "Arch": lines[3]}
    if len(lines) > 4 and lines[4] not in ("(none)", ""):
        fields["Epoch"] = lines[4]
    return InspectionVerdict(
        outcome="SUCCEEDED",
        raw_version_fields=fields,
        parser_name="rpm",
        parser_version=_tool_version(context, "rpm"),
    )


def inspect_exe(context: ParseContext) -> InspectionVerdict:
    validate_pe_structure(context.path)
    try:
        fields = _parse_version_resource(context.path, context.max_extracted_bytes)
    except _ToolError:
        # structurally valid PE but no parsable version resource: administrators
        # fill the metadata in manually
        return InspectionVerdict(outcome="METADATA_FAILED", error_code="parser.noVersionResource")
    return InspectionVerdict(
        outcome="SUCCEEDED",
        raw_version_fields=fields,
        parser_name="pe-struct",
        parser_version="1",
    )


def _parse_version_resource(path: str, max_bytes: int) -> dict[str, str]:
    """Minimal walk to the VS_VERSIONINFO StringTable of a PE file."""
    wanted = {"ProductName", "ProductVersion", "FileVersion", "CompanyName"}
    found: dict[str, str] = {}
    with open(path, "rb") as exe:
        exe.seek(0x3C)
        (pe_offset,) = struct.unpack("<I", exe.read(4))
        exe.seek(pe_offset + 6)
        (section_count,) = struct.unpack("<H", exe.read(2))
        exe.seek(pe_offset + 20)
        (optional_size,) = struct.unpack("<H", exe.read(2))
        section_table = pe_offset + 24 + optional_size
        resource = b""
        for index in range(section_count):
            exe.seek(section_table + 40 * index)
            entry = exe.read(40)
            if entry[:8].rstrip(b"\x00") != b".rsrc":
                continue
            raw_size, raw_pointer = struct.unpack_from("<II", entry, 16)
            # The claim-time inspection policy is the resource-size boundary.
            # Keep this limit configurable so valid installers with larger
            # embedded resources are not rejected by an unrelated fixed cap.
            if raw_size > max_bytes:
                raise BasicValidationError("validation.metadataTooLarge")
            exe.seek(raw_pointer)
            resource = exe.read(raw_size)
            break
        # scan for UTF-16 key names of the version StringTable
        for key in wanted:
            needle = key.encode("utf-16-le")
            position = resource.find(needle)
            if position < 0:
                continue
            value_start = position + len(needle) + 2  # skip NUL + value type byte
            # value is a UTF-16 string after the key, terminated by NUL
            value_bytes = b""
            cursor = value_start
            while cursor + 1 < len(resource):
                pair = resource[cursor:cursor + 2]
                if pair == b"\x00\x00":
                    break
                value_bytes += pair
                cursor += 2
            value = value_bytes.decode("utf-16-le", errors="replace").strip("\x00 ").strip()
            if value:
                found[key] = value
    extracted = {k: v for k, v in found.items() if k in ("ProductName", "ProductVersion")}
    if not extracted:
        raise _ToolError("no version strings found")
    return found


def _tool_version(context: ParseContext, tool: str) -> str | None:
    try:
        first = _run(context, [tool, "--version"]).strip().splitlines()
        return first[0][:64] if first else None
    except Exception:
        return None


INSPECTORS = {
    "MSI": inspect_msi,
    "DEB": inspect_deb,
    "RPM": inspect_rpm,
    "EXE": inspect_exe,
}


def inspect(fmt: str, context: ParseContext) -> InspectionVerdict:
    if fmt in ("ZIP", "TAR_GZ", "TAR_XZ"):
        try:
            validate_archive(context.path, fmt, max_members=context.max_extracted_entries,
                             max_total_bytes=context.max_extracted_bytes)
            return InspectionVerdict(outcome="METADATA_FAILED", error_code="parser.manualMetadataRequired")
        except BasicValidationError as ex:
            return InspectionVerdict(outcome="BASIC_FAILED", error_code=ex.error_code)
    inspector = INSPECTORS.get(fmt)
    if inspector is None:
        return InspectionVerdict(
            outcome="BASIC_FAILED", error_code="validation.unsupportedFormat")
    try:
        return inspector(context)
    except BasicValidationError as ex:
        return InspectionVerdict(outcome="BASIC_FAILED", error_code=ex.error_code)
    except (struct.error, EOFError, ValueError):
        return InspectionVerdict(outcome="BASIC_FAILED", error_code="validation.malformedContainer")
    except _ToolError:
        return InspectionVerdict(outcome="METADATA_FAILED", error_code="parser.extractionFailed")
    except FileNotFoundError:
        # the static tool this format needs is not installed in the container
        return InspectionVerdict(outcome="INFRA_FAILED", error_code="parser.toolMissing")
