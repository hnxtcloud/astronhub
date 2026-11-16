"""Bounded basic validation for container formats the worker opens itself.

The caps and traversal checks here realize the spec's basic-validation rules:
hitting a limit is a BASIC_FAILED verdict (blocks publication), never a
metadata-missing case. Only structures are walked — nothing is extracted.
"""

from __future__ import annotations

import os
import struct


class BasicValidationError(Exception):
    """Basic validation failed: the package is malformed or violates limits."""

    def __init__(self, error_code: str) -> None:
        super().__init__(error_code)
        self.error_code = error_code


def _reject(error_code: str) -> None:
    raise BasicValidationError(error_code)


def _safe_member_name(name: str) -> bool:
    if not name:
        return False
    if name.startswith("/") or name.startswith("\\") or name.startswith("//"):
        return False
    if ":" in name[:3]:  # drive letters like C:
        return False
    parts = name.replace("\\", "/").split("/")
    return ".." not in parts


def validate_deb_ar(path: str, *, max_members: int, max_total_bytes: int) -> None:
    """Walks the `ar` container of a .deb without extracting members.

    Every member name must be safe, the member count and total declared sizes
    must stay within the policy caps.
    """
    total = 0
    members = 0
    with open(path, "rb") as deb:
        magic = deb.read(8)
        if magic != b"!<arch>\n":
            _reject("validation.debNotArArchive")
        while True:
            header = deb.read(60)
            if not header:
                break
            if len(header) < 60:
                _reject("validation.debTruncatedHeader")
            try:
                size = int(header[48:58].decode("ascii").strip())
            except ValueError:
                _reject("validation.debBadHeader")
            if size < 0 or header[58:60] != b"`\n" or deb.tell() + size + size % 2 > os.path.getsize(path):
                _reject("validation.debTruncatedMember")
            name = header[0:16].decode("ascii", errors="replace").rstrip()
            if name.endswith("/"):
                name = name[:-1]
            if not _safe_member_name(name):
                _reject("validation.pathTraversal")
            members += 1
            total += size
            if members > max_members:
                _reject("validation.tooManyMembers")
            if total > max_total_bytes:
                _reject("validation.packageTooLarge")
            # member data is padded to an even offset
            deb.seek(size + (size % 2), os.SEEK_CUR)


def validate_pe_structure(path: str) -> None:
    """Checks the DOS/PE headers and section table of a Windows executable.

    The section table must be inside the file and section raw ranges must not
    point outside the file.
    """
    with open(path, "rb") as exe:
        if exe.read(2) != b"MZ":
            _reject("validation.notPeBinary")
        exe.seek(0x3C)
        (pe_offset,) = struct.unpack("<I", exe.read(4))
        if pe_offset <= 0 or pe_offset > os.path.getsize(path) - 24:
            _reject("validation.notPeBinary")
        exe.seek(pe_offset)
        if exe.read(4) != b"PE\x00\x00":
            _reject("validation.notPeBinary")
        # COFF header: machine(2) + section count(2) + timestamp(4) +
        # symbol table(4) + symbols(4) + optional header size(2) + flags(2)
        exe.seek(2, os.SEEK_CUR)
        (section_count,) = struct.unpack("<H", exe.read(2))
        if section_count < 1 or section_count > 96:
            _reject("validation.tooManySections")
        exe.seek(12, os.SEEK_CUR)
        (optional_header_size,) = struct.unpack("<H", exe.read(2))
        exe.seek(pe_offset + 24)
        (optional_magic,) = struct.unpack("<H", exe.read(2))
        if optional_magic not in (0x10B, 0x20B) or optional_header_size < (96 if optional_magic == 0x10B else 112):
            _reject("validation.notPeBinary")
        section_table = pe_offset + 4 + 20 + optional_header_size
        file_size = os.path.getsize(path)
        if section_table + 40 * section_count > file_size:
            _reject("validation.truncatedSectionTable")
        for index in range(section_count):
            exe.seek(section_table + 40 * index + 8)
            virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack("<IIII", exe.read(16))
            if raw_size and raw_pointer + raw_size > file_size:
                _reject("validation.sectionOutOfRange")


def validate_archive(path: str, fmt: str, *, max_members: int, max_total_bytes: int) -> None:
    """Stream every member to verify checksums and truncation without extraction."""
    import tarfile
    import zipfile
    import stat
    import gzip
    import lzma
    total = 0
    count = 0
    def consume(stream):
        nonlocal total
        while True:
            chunk = stream.read(min(65536, max_total_bytes - total + 1))
            if not chunk:
                break
            total += len(chunk)
            if total > max_total_bytes:
                _reject('validation.packageTooLarge')
    try:
        if fmt == 'ZIP':
            with zipfile.ZipFile(path) as archive:
                for member in archive.infolist():
                    count += 1
                    if count > max_members:
                        _reject('validation.tooManyMembers')
                    if not _safe_member_name(member.filename) or stat.S_ISLNK(member.external_attr >> 16):
                        _reject('validation.pathTraversal')
                    with archive.open(member) as stream:
                        consume(stream)
        else:
            opener = gzip.open if fmt == 'TAR_GZ' else lzma.open
            with opener(path, 'rb') as compressed:
                class LimitedReader:
                    consumed = 0
                    limit = max_total_bytes + max_members * 1024 + 10240
                    def read(self, size=-1):
                        data = compressed.read(min(size if size >= 0 else 65536,
                                                   self.limit - self.consumed + 1))
                        self.consumed += len(data)
                        if self.consumed > self.limit:
                            _reject('validation.packageTooLarge')
                        return data
                stream = LimitedReader()
                with tarfile.open(fileobj=stream, mode='r|') as archive:
                    for member in archive:
                        count += 1
                        if count > max_members:
                            _reject('validation.tooManyMembers')
                        if not _safe_member_name(member.name) or not (member.isfile() or member.isdir()):
                            _reject('validation.pathTraversal')
                        if member.isfile():
                            with archive.extractfile(member) as content:
                                consume(content)
                # tar terminators occur before the compression footer. Drain
                # bounded remaining bytes to verify gzip CRC/ISIZE and xz checks.
                while stream.read(65536):
                    pass
    except (tarfile.TarError, zipfile.BadZipFile, EOFError, ValueError, RuntimeError, OSError, lzma.LZMAError) as ex:
        raise BasicValidationError('validation.malformedArchive') from ex
