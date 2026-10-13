"""Create a redistributable ZIP fixture of an exact byte size, including ZIP64 overhead.

The sole payload is generated zero bytes, never a vendor installer or executable.
Uses an 8 MiB buffer; default archive is exactly 5 GiB and needs that much disk.
"""
import argparse
from pathlib import Path
import zipfile


def generate(destination: Path, byte_size: int):
    # Seekable ZIP_STORED with a forced ZIP64 local header:
    # local header 30 + 11 name + 20 ZIP64 extra;
    # central header 46 + 11 name (+ 20 ZIP64 sizes for a large payload);
    # EOCD 22 (+ ZIP64 EOCD 56 + locator 20 for a large payload).
    large = byte_size - 236 > zipfile.ZIP64_LIMIT
    overhead = 236 if large else 140
    payload_size = byte_size - overhead
    if payload_size < 0:
        raise ValueError('Archive size must be at least 140 bytes')
    info = zipfile.ZipInfo('payload.bin', (2026, 1, 1, 0, 0, 0))
    info.file_size = payload_size
    info.compress_type = zipfile.ZIP_STORED
    buffer = bytes(8 * 1024 * 1024)
    # Exclusive creation prevents accidentally replacing a provided installer.
    with destination.open('xb') as target:
        with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
            with archive.open(info, 'w', force_zip64=True) as entry:
                remaining = payload_size
                while remaining:
                    count = min(remaining, len(buffer))
                    entry.write(buffer[:count])
                    remaining -= count
    actual = destination.stat().st_size
    if actual != byte_size:
        raise AssertionError(f'ZIP overhead changed: wanted {byte_size}, got {actual}')
    print(f'Created {destination}: exactly {actual} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--bytes', type=int, default=5 * 1024 ** 3)
    args = parser.parse_args()
    generate(args.destination, args.bytes)
