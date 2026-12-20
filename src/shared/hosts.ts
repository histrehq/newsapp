/**
 * Whether a host name is an address on the reader's own machine or network. Story links
 * and anything a story's page asks for are never fetched from such an address.
 */
export function isPrivateHost(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) {
    const [a, b] = name.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (name.includes(':')) {
    return name === '::1' || name === '::' || /^f[cd]/.test(name) || name.startsWith('fe80') || name.startsWith('::ffff:');
  }
  return false;
}
