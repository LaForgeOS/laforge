// Small ustar fixture shared by the checksum and browser installation tests.
export function tar(entries) {
  const parts = [];
  for (const [path, value, type = '0'] of entries) {
    const data = Buffer.from(value);
    const header = Buffer.alloc(512);
    header.write('package/' + path);
    header.write(data.length.toString(8).padStart(11, '0'), 124);
    header.fill(32, 148, 156);
    header.write(type, 156);
    header.write('ustar', 257);
    header.write(header.reduce((n, byte) => n + byte, 0).toString(8).padStart(6, '0') + '\0', 148);
    parts.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
