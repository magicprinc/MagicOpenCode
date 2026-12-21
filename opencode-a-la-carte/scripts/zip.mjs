/**
 * Minimal deterministic ZIP writer for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * A dependency-free replacement for a ZIP library. It takes a list of `{ name, data }`
 * entries and returns a Node Buffer containing a valid ZIP archive.
 *
 * WHY IT EXISTS
 * The build needs one small ZIP per release, and adding an archiver dependency would pull
 * in a large tree of packages (and their security surface) for very little code. Writing
 * the format directly also makes the archive reproducible: timestamps are fixed, so the
 * same inputs always produce byte-for-byte the same ZIP.
 *
 * HOW A ZIP IS LAID OUT (simplified)
 * 1. For each file, a local header + its UTF-8 name + deflate-compressed bytes.
 * 2. A central directory with one record per file, repeating its metadata and recording
 *    where its local header starts.
 * 3. An end-of-central-directory record telling readers where the central directory is
 *    and how many entries there are.
 * All multi-byte integers are little-endian, as the ZIP specification requires.
 */
import { deflateRawSync } from "node:zlib";

// Four-byte signatures that identify each kind of ZIP structure ("PK..." markers).
const SIGNATURE_LOCAL = 0x04034b50;
const SIGNATURE_CENTRAL = 0x02014b50;
const SIGNATURE_END = 0x06054b50;
// DOS date/time fields are left fixed so archives do not depend on the build clock:
// 1980-01-01 is the earliest representable DOS date.
const DOS_DATE = (1 << 5) | 1; // 1980-01-01, fixed for reproducible archives
const DOS_TIME = 0;

// Standard CRC-32 checksum used by ZIP readers to detect corrupted compressed data.
// The algorithm keeps a running 32-bit value, processes each byte bit by bit with the
// reversed IEEE polynomial 0xEDB88320, and flips all bits at the end.
function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/** Build a deterministic ZIP archive from `{ name, data }` entries using deflate. */
export function createZip(entries) {
    // ZIP stores local file records first, then one central-directory record per file.
    const localParts = [];
    const centralParts = [];
    // Byte offset of the next local header, needed by each central-directory record.
    let offset = 0;
    for (const { name, data } of entries) {
        // Names are UTF-8 (flag 0x0800 below marks that); data may be a Buffer or string.
        const nameBytes = Buffer.from(name, "utf8");
        const source = Buffer.isBuffer(data) ? data : Buffer.from(data);
        // Deflate each file separately so ZIP readers can inflate entries independently.
        const compressed = deflateRawSync(source);
        const checksum = crc32(source);

        // --- Local file header (30 bytes) + name + compressed bytes ---
        // Fields: signature, version needed, flags (bit 11 = UTF-8 names), method (8 =
        // deflate), time, date, CRC-32, compressed size, original size, name length,
        // extra-field length (none here).
        const local = Buffer.alloc(30);
        local.writeUInt32LE(SIGNATURE_LOCAL, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(source.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, nameBytes, compressed);

        // --- Central directory record (46 bytes) + name ---
        // Repeats the file metadata for readers that open the archive at the end, and adds
        // the offset of this file's local header. Fields: signature, version made by,
        // version needed, flags, method, time, date, CRC-32, sizes, name/extra/comment
        // lengths, disk number, internal/external attributes, local-header offset.
        const central = Buffer.alloc(46);
        central.writeUInt32LE(SIGNATURE_CENTRAL, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(source.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centralParts.push(central, nameBytes);

        // Advance past this file's local header, name and compressed payload.
        offset += local.length + nameBytes.length + compressed.length;
    }

    // --- End of central directory record (22 bytes) ---
    // Tells the reader how many entries exist, how large the central directory is, and
    // where it begins. This format has no comment, disk splits or ZIP64 extensions.
    const centralDirectory = Buffer.concat(centralParts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(SIGNATURE_END, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDirectory.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat([...localParts, centralDirectory, end]);
}
