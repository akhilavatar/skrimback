// Creator games tests: builds small zips in memory (stored or deflated).
import { deflateRawSync } from "node:zlib";

export interface ZipSpec {
  name: string;
  data: Buffer | string;
  /** Default true. */
  deflate?: boolean;
  /** Override the size the central directory claims (for zip-bomb tests). */
  claimUncompressed?: number;
  /** Unix mode bits for the external attributes (e.g. 0o120777 for a link). */
  unixMode?: number;
}

export function buildZip(entries: ZipSpec[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8");
    const deflate = e.deflate !== false;
    const body = deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(e.name, "utf8");
    const uncomp = e.claimUncompressed ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(uncomp, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(0x031e, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(deflate ? 8 : 0, 10);
    cen.writeUInt32LE(0, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(uncomp, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(((e.unixMode ?? 0o100644) << 16) >>> 0, 38);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
