/** platform.js: small differences between operating systems. Pure. */
const binaryName = (name, platform = process.platform) => (platform === 'win32' ? `${name}.exe` : name);

module.exports = { binaryName };
